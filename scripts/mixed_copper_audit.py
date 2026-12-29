"""Review-only two-layer Gerber geometry parity against the mixed model preview.

The expected geometry is computed from model coordinates, not parsed from the
KiCad board that produced the plots. Round THT and rectangular/circular top
SMD pads, straight tracks and round through vias only. Explicit dual-side paste
mode also admits bottom SMD model pads. No zone/net/DRC approval.
"""
from collections import Counter
from decimal import Decimal, ROUND_HALF_UP
import json
import math
from pathlib import Path
import sys

from .inner_copper_audit import edge, parse_inner
from .rounded_smd_aperture import model_rounded_rect_aperture
from .probe_copper_plot import audit_plot_files, audit_fabrication_plot_files, audit_four_layer_review_plots
from .outline_audit import audit_outline_bounds
from .solder_mask_audit import parse_mask_openings
from .zone_gerber_audit import expected_regions
from .zone_fill import parse_board, children, one, net_table

LAYERS = {"top": "F.Cu", "bottom": "B.Cu"}
FOUR_LAYERS = {"top": "F.Cu", "inner1": "In1.Cu", "inner2": "In2.Cu", "bottom": "B.Cu"}
GRID = Decimal("0.000001")
_NO_BOARD = object()


def mm(value):
    if type(value) not in (int, float) or not math.isfinite(value) or abs(value) > 100:
        raise ValueError("Invalid model copper dimension or coordinate")
    n = Decimal(str(value))
    rounded = n.quantize(GRID, rounding=ROUND_HALF_UP)
    # Cardinal rotation can introduce floating-point residue, not extra precision.
    if abs(n - rounded) > Decimal("0.000000001"):
        raise ValueError("Unsupported sub-nanometre model copper geometry")
    return rounded


def positive(value):
    n = mm(value)
    if n <= 0:
        raise ValueError("Invalid model copper size")
    return n


def point(row):
    return (Decimal(100) + mm(row["x"]), Decimal(-100) + mm(row["y"]))


def expected_geometry(preview, *, common_mount_review=False, filled_zone_nets=frozenset(), four_layer=False,
                      allow_bottom_smd=False, allow_shaped_plated=False, allow_rounded_smd=False):
    if type(allow_rounded_smd) is not bool or (allow_rounded_smd and allow_shaped_plated is not True):
        raise ValueError("Explicit shaped rounded SMD review required")
    if type(allow_shaped_plated) is not bool or (allow_shaped_plated and common_mount_review is not True):
        raise ValueError("Explicit shaped plated review required")
    if type(allow_bottom_smd) is not bool or (allow_bottom_smd and common_mount_review is not True):
        raise ValueError("Explicit common bottom SMD review required")
    if type(four_layer) is not bool:
        raise ValueError("Invalid four-layer option")
    layer_map = FOUR_LAYERS if four_layer else LAYERS
    if not isinstance(preview, dict) or set(preview) not in (
            {"pads", "segments", "ratlines"}, {"pads", "segments", "ratlines", "vias"}):
        raise ValueError("Invalid mixed preview")
    pads, segments, vias = (preview["pads"], preview["segments"], preview.get("vias", []))
    if any(not isinstance(rows, list) or len(rows) > limit
           for rows, limit in ((pads, 16384), (segments, 33024), (vias, 32768))):
        raise ValueError("Invalid mixed copper inventory")
    # Geometry only; the caller must independently check filled-board DRC.
    if (not isinstance(preview["ratlines"], list) or
            any(not isinstance(link, dict) or not isinstance(link.get("net"), str)
                or link["net"] not in filled_zone_nets for link in preview["ratlines"])):
        raise ValueError("Unrouted mixed preview")
    tracks = {layer: Counter() for layer in layer_map}
    flashes = {layer: Counter() for layer in layer_map}
    through = Counter()
    via_flashes = Counter()
    identities = set()
    shaped_count = 0
    base = {"ref", "pin", "x", "y", "rotation", "layer", "shape"}
    for p in pads:
        if (not isinstance(p, dict) or not base.issubset(p) or
                p["layer"] not in (("top", "bottom") if allow_bottom_smd else ("top",))):
            raise ValueError("Unsupported mixed pad")
        if not all(isinstance(p[k], str) and p[k] for k in ("ref", "pin")):
            raise ValueError("Invalid pad identity")
        key = (p["ref"], p["pin"])
        if key in identities:
            raise ValueError("Duplicate pad identity")
        identities.add(key)
        if p["rotation"] not in (0, 90, 180, 270) or type(p["rotation"]) not in (int, float):
            raise ValueError("Unsupported pad rotation")
        if p["shape"] == "circle" and set(p) in (base | {"radius"}, base | {"radius", "drill"}):
            # A serialized circular SMD diameter can be an odd integer nm.
            # Its radius then lies on the half-nm grid; only the diameter
            # enters the Gerber aperture. Keep legacy and plated checks strict.
            if allow_bottom_smd and "drill" not in p:
                if type(p["radius"]) not in (int, float):
                    raise ValueError("Invalid model copper size")
                size = positive(p["radius"] * 2)
            else:
                size = positive(p["radius"]) * 2
            if "drill" in p:
                if p["layer"] != "top" or positive(p["drill"]) >= size:
                    raise ValueError("Invalid plated pad")
                through[(point(p), size)] += 1
                continue
        elif allow_shaped_plated and p["shape"] in ("rect", "pill") and "drill" in p:
            fields = base | {"width", "height", "drill"}
            if p["shape"] == "pill":
                fields |= {"radius"}
            if set(p) != fields or p["layer"] != "top":
                raise ValueError("Invalid shaped plated pad fields")
            w, h = positive(p["width"]), positive(p["height"])
            if positive(p["drill"]) >= min(w, h):
                raise ValueError("Invalid shaped plated drill")
            if p["shape"] == "pill":
                if w == h or type(p["radius"]) not in (int, float) or positive(p["radius"] * 2) != min(w, h):
                    raise ValueError("Invalid obround plated radius")
            if p["rotation"] in (90, 270):
                w, h = h, w
            size = ("oval", w, h) if p["shape"] == "pill" else (w, h)
            through[(point(p), size)] += 1
            shaped_count += 1
            continue
        elif allow_rounded_smd and p["shape"] == "pill" and set(p) == base | {"width", "height", "radius"}:
            w, h = positive(p["width"]), positive(p["height"])
            if p["rotation"] in (90, 270):
                w, h = h, w
            size = model_rounded_rect_aperture(w, h, positive(p["radius"]))
        elif p["shape"] in ("rect", "rotated_rect") and set(p) == base | {"width", "height"}:
            size = (positive(p["width"]), positive(p["height"]))
            if p["rotation"] in (90, 270):
                size = size[::-1]
        else:
            raise ValueError("Unsupported mixed pad geometry")
        flashes[p["layer"]][(point(p), size)] += 1
    if allow_shaped_plated and not shaped_count:
        raise ValueError("Expected shaped plated pad")
    if not through and common_mount_review is not True:
        raise ValueError("Expected at least one round plated pad")
    if common_mount_review is True and not through and not any(flashes.values()):
        raise ValueError("Expected nonempty common pad inventory")
    centers = set()
    for v in vias:
        if not isinstance(v, dict) or set(v) != {"x", "y", "diameter", "drill", "net"}:
            raise ValueError("Invalid mixed via")
        if not isinstance(v["net"], str) or not v["net"] or positive(v["drill"]) >= positive(v["diameter"]):
            raise ValueError("Invalid mixed via size or net")
        center = point(v)
        if center in centers:
            raise ValueError("Duplicate via center")
        centers.add(center)
        via_flashes[(center, positive(v["diameter"]))] += 1
    for s in segments:
        if not isinstance(s, dict) or set(s) != {"from", "to", "layer", "width"} or s["layer"] not in layer_map:
            raise ValueError("Invalid mixed segment")
        if any(not isinstance(s[k], dict) or set(s[k]) != {"x", "y"} for k in ("from", "to")):
            raise ValueError("Invalid mixed segment endpoint")
        tracks[s["layer"]][edge(point(s["from"]), point(s["to"]), positive(s["width"]))] += 1
    return tracks, flashes, through, via_flashes


def audit_mixed_outline(board, gerber):
    """Derive the closed rectangular profile from model dimensions, not KiCad."""
    if not isinstance(board, dict) or set(board) != {"width", "height"}:
        raise ValueError("Invalid mixed board dimensions")
    width, height = (mm(board[k]) for k in ("width", "height"))
    if min(width, height) < 5:
        raise ValueError("Invalid mixed board dimensions")
    # Reject dimensions that would require rounding a half-nanometre corner
    # in the current serializer. Do not accept a shifted rectangle.
    dx, dy = width / 2, height / 2
    if dx % GRID or dy % GRID:
        raise ValueError("Mixed board corners require sub-nanometre rounding")
    return audit_outline_bounds(100-dx, 100-dy, 100+dx, 100+dy,
                                Decimal("0.05"), gerber)


def audit_mixed_paste(pads, gerber, *, common_mount_review=False, allow_rounded_smd=False):
    """Zero-margin top stencil geometry from model SMD pads only."""
    if not pads and common_mount_review is not True:
        raise ValueError("No supported mixed SMD pads for paste audit")
    if type(allow_rounded_smd) is not bool or (allow_rounded_smd and common_mount_review is not True):
        raise ValueError("Explicit common rounded SMD paste review required")
    strokes, flashes = parse_inner(gerber, allow_rect=True, allow_roundrect=allow_rounded_smd)
    if strokes or flashes != pads:
        raise ValueError("Mixed front paste geometry mismatch")
    return {"padFlashes": sum(pads.values()), "pasteExpansionMm": 0,
            "stencilQualified": False, "orderReady": False}


def audit_explicit_side_paste(pads, gerber, *, side):
    """Check positive X2 side identity and nominal flash geometry, including empty sides."""
    if side not in ("Top", "Bot"):
        raise ValueError("Unsupported paste side")
    lines = [line.strip() for line in gerber.splitlines()]
    for attr, value in (("FileFunction", "Paste," + side), ("FilePolarity", "Positive")):
        matches = [i for i, line in enumerate(lines) if "TF." + attr + "," in line]
        accepted = {"%TF." + attr + "," + value + "*%",
                    "G04 #@! TF." + attr + "," + value + "*"}
        if len(matches) != 1 or lines[matches[0]] not in accepted:
            raise ValueError("Unexpected paste " + attr)
        if matches[0] >= next((i for i, line in enumerate(lines)
                               if line.startswith(("%ADD", "%AM", "D", "X"))), len(lines)):
            raise ValueError("Late paste metadata")
    return {"side": side, **audit_mixed_paste(pads, gerber, common_mount_review=True)}


def audit_mixed_mask(pads, through, gerber, *, side):
    """Nominal zero-margin apertures with tented through vias on both sides."""
    strokes, flashes = parse_mask_openings(gerber, side=side)
    if strokes or flashes != pads + through:
        raise ValueError("Mixed solder mask opening geometry mismatch: " + side)
    return {"side": side, "smdPadOpenings": sum(pads.values()),
            "platedPadOpenings": sum(through.values()), "viaOpenings": 0,
            "viaPolicy": "tented", "maskExpansionMm": 0,
            "maskQualified": False, "orderReady": False}


def audit_mixed_copper(preview, paths, *, board=_NO_BOARD, verify_paste=False, verify_mask=False,
                       common_mount_review=False, filled_board=None, four_layer=False,
                       verify_back_paste=False, allow_shaped_plated=False, allow_shaped_filled=False,
                        allow_shaped_zone_connectivity=False):
    # Explicit geometry-only extension. A matching actual filled net is not
    # a proof of continuity; the exporting caller must separately pass DRC.
    if type(allow_shaped_zone_connectivity) is not bool or (allow_shaped_zone_connectivity and
            allow_shaped_filled is not True):
        raise ValueError("Explicit shaped zone connectivity geometry review required")
    if type(allow_shaped_filled) is not bool or (allow_shaped_filled and (
            allow_shaped_plated is not True or not isinstance(filled_board, str)
            or (not allow_shaped_zone_connectivity and preview.get("ratlines") != []))):
        raise ValueError("Explicit fully routed shaped filled geometry review required")
    if type(allow_shaped_plated) is not bool or (allow_shaped_plated and (
            common_mount_review is not True or verify_paste is not True or verify_mask is not True
            or (filled_board is not None and not allow_shaped_filled) or verify_back_paste is not False)):
        raise ValueError("Explicit unfilled shaped plated geometry review required")
    if type(verify_back_paste) is not bool or (verify_back_paste and (
            common_mount_review is not True or verify_paste is not True or verify_mask is not True)):
        raise ValueError("Explicit common dual-side paste and mask review required")
    if type(four_layer) is not bool or (four_layer and (common_mount_review is not True or (filled_board is None and not allow_shaped_plated))):
        raise ValueError("Explicit common four-layer filled review required")
    layer_map = FOUR_LAYERS if four_layer else LAYERS
    if filled_board is not None and (common_mount_review is not True or not isinstance(filled_board, str)):
        raise ValueError("Explicit common filled board review required")
    if type(common_mount_review) is not bool or (common_mount_review and
            (verify_paste is not True or verify_mask is not True or board is _NO_BOARD)):
        raise ValueError("Common mount review requires explicit outline, paste and mask verification")
    if type(verify_mask) is not bool or (verify_mask and verify_paste is not True):
        raise ValueError("Mixed mask verification requires explicit paste verification")
    if type(verify_paste) is not bool or (verify_paste and board is _NO_BOARD):
        raise ValueError("Mixed paste verification requires explicit board dimensions")
    if any(not p.is_file() or p.is_symlink() or not 0 < p.stat().st_size <= 32*1024*1024 for p in paths):
        raise ValueError("Invalid mixed plot file")
    if verify_paste:
        profile = ["F.Cu", "B.Cu", "Edge.Cuts", "F.Paste"]
        if verify_mask:
            profile += ["F.Mask", "B.Mask"]
        if verify_back_paste:
            profile += ["B.Paste"]
        inventory = (audit_four_layer_review_plots(paths, front_paste=True, back_paste=verify_back_paste, solder_mask=True)
                     if four_layer else audit_fabrication_plot_files(paths, profile))
        layers = {side: inventory[layer] for side, layer in layer_map.items()}
        layers.update({"outline": inventory["Edge.Cuts"], "topPaste": inventory["F.Paste"]})
    else:
        layers = audit_plot_files(paths)
    by_name = {p.name: p for p in paths}
    filled_zone_nets = set()
    if filled_board is not None:
        root = parse_board(filled_board)
        table = net_table(root)
        for zone in children(root, "zone"):
            if children(zone, "filled_polygon"):
                net = one(zone, "net")[1]
                filled_zone_nets.add(table.get(net, net))
    # Filled scope is admitted only through the existing explicit shaped-filled gate.
    allow_rounded_smd = allow_shaped_plated and (filled_board is None or allow_shaped_filled)
    tracks, pads, through, vias = expected_geometry(
        preview, common_mount_review=common_mount_review, filled_zone_nets=filled_zone_nets,
        four_layer=four_layer, allow_bottom_smd=verify_back_paste, allow_shaped_plated=allow_shaped_plated,
        allow_rounded_smd=allow_rounded_smd)
    result = {}
    for side, layer in layer_map.items():
        regions = Counter() if filled_board is not None else None
        actual_tracks, actual_flashes = parse_inner(
            by_name[layers[side]["file"]].read_text(encoding="ascii"), allow_rect=True, allow_oval=allow_shaped_plated, allow_roundrect=allow_rounded_smd, regions=regions)
        if regions is not None and regions != expected_regions(filled_board, layer):
            raise ValueError("Common filled polygon mismatch: " + layer)
        if actual_tracks != tracks[side] or actual_flashes != pads[side] + through + vias:
            raise ValueError("Mixed copper geometry mismatch: " + layer)
        result[layer] = {"tracks": sum(actual_tracks.values()), "smdPadFlashes": sum(pads[side].values()),
                         "platedPadFlashes": sum(through.values()), "viaFlashes": sum(vias.values()),
                         **layers[side]}
        if regions is not None:
            result[layer]["regions"] = sum(regions.values())
    outline = None if board is _NO_BOARD else audit_mixed_outline(
        board, by_name[layers["outline"]["file"]].read_text(encoding="ascii"))
    report = {"layers": result, "outlineIdentity": layers["outline"],
              "outlineGeometryVerified": outline is not None,
              "scope": ("mixed model nominal copper and rectangular outline geometry only"
                        if outline is not None else "mixed model nominal copper geometry only"),
              "orderReady": False}
    if outline is not None:
        report["outlineGeometry"] = outline
    if verify_paste and not verify_back_paste:
        paste = layers["topPaste"]
        report["frontPasteGeometry"] = {
            **paste, **audit_mixed_paste(pads["top"], by_name[paste["file"]].read_text(encoding="ascii"),
                                      common_mount_review=common_mount_review, allow_rounded_smd=allow_rounded_smd)}
        report["scope"] = "mixed model nominal copper, rectangular outline and zero-margin front paste geometry only"
    if verify_back_paste:
        for side, layer, field, tag in (("top", "F.Paste", "frontPasteGeometry", "Top"),
                                        ("bottom", "B.Paste", "backPasteGeometry", "Bot")):
            item = inventory[layer]
            report[field] = {**item, **audit_explicit_side_paste(
                pads[side], by_name[item["file"]].read_text(encoding="ascii"), side=tag)}
    if verify_mask:
        report["maskGeometry"] = {}
        for side, layer, tag in (("top", "F.Mask", "Top"), ("bottom", "B.Mask", "Bot")):
            item = inventory[layer]
            report["maskGeometry"][layer] = {
                **item, **audit_mixed_mask(pads[side], through,
                    by_name[item["file"]].read_text(encoding="ascii"), side=tag)}
        report["scope"] = "mixed model nominal copper, rectangular outline, zero-margin front paste and tented mask geometry only"
    if verify_back_paste:
        report["scope"] = "mixed model nominal copper, rectangular outline, zero-margin dual-side paste and tented mask geometry only"
    if filled_board is not None:
        report["scope"] += "; exact filled zone contours"
    if common_mount_review:
        has_smd = bool(pads["top"] or pads["bottom"])
        report["mountClass"] = ("mixed" if has_smd and through else
                                "smd-only" if has_smd else "tht-only")
    if allow_shaped_plated:
        report["scope"] += "; explicit shaped plated aperture geometry"
    return report


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit("Usage: python3 -m scripts.mixed_copper_audit PLOT_DIRECTORY [FILLED_BOARD] < preview-or-board-preview.json")
    filled_board = None
    if len(sys.argv) == 3:
        path = Path(sys.argv[2])
        if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= 32*1024*1024:
            raise ValueError("Invalid filled board evidence")
        filled_board = path.read_text(encoding="utf8")
    data = sys.stdin.read(8*1024*1024 + 1)
    if len(data) > 8*1024*1024:
        raise ValueError("Mixed preview exceeds size limit")
    request = json.loads(data)
    paths = list(Path(sys.argv[1]).iterdir())
    # Preserve legacy preview-only CLI requests; explicit board envelope cannot
    # silently downgrade to an identity-only check.
    if isinstance(request, dict) and set(request) in ({"board", "preview"}, {"board", "preview", "verifyPaste"},
                                                             {"board", "preview", "verifyPaste", "verifyMask"},
                                                             {"board", "preview", "verifyPaste", "verifyMask", "commonMountReview"},
                                                             {"board", "preview", "verifyPaste", "verifyMask", "commonMountReview", "fourLayer"},
                                                             {"board", "preview", "verifyPaste", "verifyMask", "commonMountReview", "verifyBackPaste"},
                                                             {"board", "preview", "verifyPaste", "verifyMask", "commonMountReview", "fourLayer", "verifyBackPaste"}):
        if not isinstance(request["board"], dict):
            raise ValueError("Missing mixed board dimensions")
        if "verifyPaste" in request and request["verifyPaste"] is not True:
            raise ValueError("Explicit mixed paste request must be true")
        if "verifyMask" in request and request["verifyMask"] is not True:
            raise ValueError("Explicit mixed mask request must be true")
        if "commonMountReview" in request and request["commonMountReview"] is not True:
            raise ValueError("Explicit common mount review must be true")
        if "fourLayer" in request and request["fourLayer"] is not True:
            raise ValueError("Explicit four-layer review must be true")
        if "verifyBackPaste" in request and request["verifyBackPaste"] is not True:
            raise ValueError("Explicit back paste review must be true")
        report = audit_mixed_copper(request["preview"], paths, board=request["board"],
                                    verify_paste=request.get("verifyPaste", False),
                                    verify_mask=request.get("verifyMask", False),
                                    common_mount_review=request.get("commonMountReview", False), filled_board=filled_board,
                                    four_layer=request.get("fourLayer", False),
                                    verify_back_paste=request.get("verifyBackPaste", False))
    else:
        if filled_board is not None:
            raise ValueError("Explicit common model envelope required for zone audit")
        report = audit_mixed_copper(request, paths)
    print(json.dumps(report))
