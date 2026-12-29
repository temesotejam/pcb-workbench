"""Exact source net assignment audit for detached zone-free four-layer boards.

Mixed round plated pads require explicit opt-in; the default remains SMD-only.

Compares named nets, pad identities and centers, and per-net track/via geometry.
This is serialized-board assignment parity, not Gerber net extraction or ERC.
"""
from collections import Counter
from decimal import Decimal, InvalidOperation
from .zone_fill import parse_board, children, one, net_table
from .rounded_smd_aperture import rounded_rect_aperture

LAYERS = {"top": "F.Cu", "inner1": "In1.Cu", "inner2": "In2.Cu", "bottom": "B.Cu"}
GRID = Decimal("0.000001")


def number(value):
    try:
        d = Decimal(str(value))
        rounded = d.quantize(GRID)
    except InvalidOperation as exc:
        raise ValueError("Invalid net audit number") from exc
    if not d.is_finite() or abs(d) > 10000 or abs(d-rounded) > Decimal("0.000000001"):
        raise ValueError("Invalid net audit coordinate")
    return rounded


def model_point(p):
    return (100 + number(p["x"]), 100 - number(p["y"]))


def xy(node, field):
    value = one(node, field)
    if len(value) != 3:
        raise ValueError("Invalid net audit point")
    return tuple(map(number, value[1:]))


def scalar(node, field):
    value = one(node, field)
    if len(value) != 2:
        raise ValueError("Invalid net audit field")
    return value[1]


def track(net, layer, a, b, width):
    return (net, layer, *sorted((a, b)), width)


def audit_detached_net_assignments(source, model, preview, segment_nets, *, allow_mixed=False, allow_shaped_plated=False):
    if type(allow_shaped_plated) is not bool or (allow_shaped_plated and allow_mixed is not True):
        raise ValueError("Explicit shaped plated net review required")
    if len(source) > 4*1024*1024:
        raise ValueError("Net audit board too large")
    root = parse_board(source)
    if children(root, "zone") or children(root, "arc"):
        raise ValueError("Unsupported net audit copper")
    table = net_table(root)
    names = {n["name"] for n in model["nets"]}
    if (len(names) != len(model["nets"]) or len(table) != len(names)
            or set(table.values()) != names or any(not k.isdecimal() or int(k) <= 0 for k in table)):
        raise ValueError("Detached net table mismatch")
    owners = {}
    for net in model["nets"]:
        for p in net["pins"]:
            key = (p["ref"], p["pin"])
            if key in owners:
                raise ValueError("Duplicate model net endpoint")
            owners[key] = net["name"]

    def assigned(node, *, pad=False):
        fields = children(node, "net")
        if pad and not fields:
            return None
        value = one(node, "net")
        if len(value) != (3 if pad else 2) or value[1] not in table:
            raise ValueError("Unknown serialized net")
        name = table[value[1]]
        if pad and value[2] != name:
            raise ValueError("Pad net name/number mismatch")
        return name

    expected_pads = {}
    expected_shapes = {}
    for p in preview["pads"]:
        key = (p["ref"], p["pin"])
        if key in expected_pads:
            raise ValueError("Duplicate expected pad")
        plated = allow_mixed and "drill" in p
        if plated and p["layer"] != "top":
            raise ValueError("Plated pad requires top datum")
        expected_pads[key] = (owners.get(key), "*.Cu" if plated else LAYERS[p["layer"]], model_point(p))
        if allow_shaped_plated and plated:
            shape = {"circle": "circle", "rect": "rect", "pill": "oval"}.get(p["shape"])
            if shape is None:
                raise ValueError("Unsupported expected plated shape")
            if shape == "circle":
                w = h = number(2 * p["radius"])
            else:
                w, h = number(p["width"]), number(p["height"])
            expected_shapes[key] = (shape, w, h, number(p["drill"]),
                                    None if shape == "circle" else number(p["rotation"]))
    if allow_shaped_plated and not any(v[0] != "circle" for v in expected_shapes.values()):
        raise ValueError("Expected shaped plated net inventory")
    if not set(owners) <= set(expected_pads):
        raise ValueError("Unknown model net endpoint")
    actual_pads = {}
    refs = set()
    for fp in children(root, "footprint"):
        ref_fields = [t for t in children(fp, "fp_text") if len(t) >= 3 and t[1] == "reference"]
        if len(ref_fields) != 1 or ref_fields[0][2] in refs:
            raise ValueError("Missing or duplicate footprint reference")
        ref = ref_fields[0][2]
        refs.add(ref)
        side = scalar(fp, "layer")
        if side not in ("F.Cu", "B.Cu"):
            raise ValueError("Unsupported footprint side")
        at = one(fp, "at")
        if len(at) not in (3, 4):
            raise ValueError("Invalid footprint placement")
        ax, ay = map(number, at[1:3])
        angle = number(at[3]) if len(at) == 4 else 0
        if angle not in (0, 90, 180, 270):
            raise ValueError("Unsupported footprint angle")
        for p in children(fp, "pad"):
            if len(p) < 4 or p[2] not in (("smd", "thru_hole") if allow_mixed else ("smd",)):
                raise ValueError("Unsupported net audit pad")
            key = (ref, p[1])
            if key in actual_pads:
                raise ValueError("Duplicate serialized pad")
            local = one(p, "at")
            plated = p[2] == "thru_hole"
            shaped = plated and allow_shaped_plated and p[3] in ("rect", "oval")
            if len(local) != (3 if plated and not shaped else 4):
                raise ValueError("Invalid local pad placement")
            x, y = map(number, local[1:3])
            dx, dy = {0: (x,y), 90: (y,-x), 180: (-x,-y), 270: (-y,x)}[angle]
            layers = one(p, "layers")[1:]
            if plated:
                if side != "F.Cu" or (p[3] != "circle" and not shaped) or layers != ["*.Cu", "*.Mask"]:
                    raise ValueError("Plated pad copper scope mismatch")
                drill = scalar(p, "drill")
                if allow_shaped_plated:
                    actual_shape = (p[3], *xy(p, "size"), number(drill),
                                    number(local[3]) if shaped else None)
                    if actual_shape != expected_shapes.get(key):
                        raise ValueError("Shaped plated pad geometry mismatch")
            elif side not in layers or (allow_mixed and set(layers) !=
                    {side, side[0]+".Paste", side[0]+".Mask"}):
                raise ValueError("Pad copper side mismatch")
            actual_pads[key] = (assigned(p, pad=True), "*.Cu" if plated else side, (ax+dx, ay+dy))
    if refs != {c["ref"] for c in model["components"]} or actual_pads != expected_pads:
        raise ValueError("Detached pad net/identity/center mismatch")

    if len(segment_nets) != len(preview["segments"]) or any(n not in names for n in segment_nets):
        raise ValueError("Invalid expected track net inventory")
    expected_tracks = Counter(track(n, LAYERS[s["layer"]], model_point(s["from"]),
                                    model_point(s["to"]), number(s["width"]))
                              for n, s in zip(segment_nets, preview["segments"]))
    actual_tracks = Counter(track(assigned(s), scalar(s, "layer"), xy(s, "start"),
                                  xy(s, "end"), number(scalar(s, "width")))
                            for s in children(root, "segment"))
    if actual_tracks != expected_tracks:
        raise ValueError("Detached track net/geometry mismatch")
    expected_vias = Counter((v["net"], model_point(v), number(v["diameter"]), number(v["drill"]))
                            for v in preview["vias"])
    actual_vias = Counter()
    for v in children(root, "via"):
        if one(v, "layers")[1:] != ["F.Cu", "B.Cu"]:
            raise ValueError("Unsupported net audit via span")
        actual_vias[(assigned(v), xy(v, "at"), number(scalar(v, "size")),
                     number(scalar(v, "drill")))] += 1
    if actual_vias != expected_vias:
        raise ValueError("Detached via net/geometry mismatch")
    return {"nets": len(names), "pads": len(actual_pads),
            "unassignedPads": sum(v[0] is None for v in actual_pads.values()),
            "tracks": sum(actual_tracks.values()), "vias": sum(actual_vias.values()),
            "serializedNetAssignmentsVerified": True, "gerberNetAttributesVerified": False,
            "orderReady": False}


def audit_filled_route_parity(bare_source, filled_source):
    """Compare the previously model-audited bare routes with KiCad's saved fill.

    KiCad may reorder routes, reverse segment endpoints or serialize net names
    instead of numeric IDs. Compare exact micrometre geometry and named nets,
    not bytes or UUIDs. Pad/outline/zone parity is deliberately separate.
    """
    for source in (bare_source, filled_source):
        if not isinstance(source, str) or len(source.encode("utf-8")) > 32*1024*1024:
            raise ValueError("Invalid filled route audit board size")
    bare, filled = map(parse_board, (bare_source, filled_source))
    if children(bare, "zone") or not children(filled, "zone"):
        raise ValueError("Expected bare and filled zone boards")
    names = set(net_table(bare).values())
    if not names or "" in names:
        raise ValueError("Missing bare route net inventory")

    def inventory(root):
        if children(root, "arc"):
            raise ValueError("Unsupported filled route arc")
        table = net_table(root)
        if not set(table.values()) <= names or len(set(table.values())) != len(table):
            raise ValueError("Unexpected filled route net table")

        def net(node):
            value = scalar(node, "net")
            # Old KiCad uses indexed net IDs, newer versions use names.
            name = table.get(value, value)
            if name not in names:
                raise ValueError("Unknown filled route net")
            if value in table and value in names and name != value:
                raise ValueError("Ambiguous filled route net")
            return name

        tracks, vias = Counter(), Counter()
        for s in children(root, "segment"):
            layer = scalar(s, "layer")
            if layer not in LAYERS.values():
                raise ValueError("Invalid filled route layer")
            tracks[track(net(s), layer, xy(s, "start"), xy(s, "end"),
                         number(scalar(s, "width")))] += 1
        for v in children(root, "via"):
            if one(v, "layers")[1:] != ["F.Cu", "B.Cu"]:
                raise ValueError("Unsupported filled route via span")
            vias[(net(v), xy(v, "at"), number(scalar(v, "size")),
                  number(scalar(v, "drill")))] += 1
        return tracks, vias

    before_tracks, before_vias = inventory(bare)
    after_tracks, after_vias = inventory(filled)
    if before_tracks != after_tracks:
        raise ValueError("Post-fill track net/geometry mismatch")
    if before_vias != after_vias:
        raise ValueError("Post-fill via net/geometry mismatch")
    return {"tracks": sum(after_tracks.values()), "vias": sum(after_vias.values()),
            "serializedRouteParityVerified": True, "orderReady": False}


def audit_filled_pad_parity(bare_source, filled_source, *, allow_rounded_smd=False):
    """Compare saved footprint placement and supported pad geometry/net identity.

    Only the detached top-side circle/rect/oval PTH and rectangular SMD
    scope is admitted by default. Rounded top SMD requires explicit opt-in.
    Ignore UUIDs, reference text formatting and ordering.
    This does not compare board outline, artwork or thermal settings.
    """
    if type(allow_rounded_smd) is not bool:
        raise ValueError("Explicit rounded SMD pad parity scope required")
    for source in (bare_source, filled_source):
        if not isinstance(source, str) or len(source.encode("utf-8")) > 32*1024*1024:
            raise ValueError("Invalid filled pad audit board size")
    bare, filled = map(parse_board, (bare_source, filled_source))
    if children(bare, "zone") or not children(filled, "zone"):
        raise ValueError("Expected bare and filled zone boards")
    names = set(net_table(bare).values())
    if not names or "" in names:
        raise ValueError("Missing bare pad net inventory")

    def pose(node, period):
        at = one(node, "at")
        if len(at) not in (3, 4):
            raise ValueError("Invalid filled pad/footprint pose")
        angle = number(at[3]) if len(at) == 4 else 0
        return (*map(number, at[1:3]), (angle % period + period) % period)

    def inventory(root):
        table = net_table(root)
        if not set(table.values()) <= names or len(set(table.values())) != len(table):
            raise ValueError("Unexpected filled pad net table")

        def pad_net(p):
            fields = children(p, "net")
            if not fields:
                return None
            n = one(p, "net")
            if n[1:] in ([""], ["0"], ["0", ""]):
                return None
            if len(n) not in (2, 3):
                raise ValueError("Invalid filled pad net")
            value = n[1]
            name = table.get(value, value)
            if (name not in names or (value in table and value in names and name != value)
                    or (len(n) == 3 and (value not in table or n[2] != name))):
                raise ValueError("Unknown or ambiguous filled pad net")
            return name

        footprints, pads = {}, {}
        for fp in children(root, "footprint"):
            refs = [t[2] for t in children(fp, "fp_text") if len(t) >= 3 and t[1] == "reference"]
            refs += [t[2] for t in children(fp, "property") if len(t) >= 3 and t[1] == "Reference"]
            if len(refs) != 1 or not refs[0] or refs[0] in footprints:
                raise ValueError("Missing or duplicate filled footprint reference")
            ref = refs[0]
            side = scalar(fp, "layer")
            if side != "F.Cu":
                raise ValueError("Unsupported filled footprint side")
            footprints[ref] = (side, pose(fp, 360))
            for p in children(fp, "pad"):
                if len(p) < 4 or not p[1] or (ref, p[1]) in pads:
                    raise ValueError("Invalid or duplicate filled pad identity")
                mount, shape = p[2:4]
                layers = tuple(sorted(one(p, "layers")[1:]))
                size = xy(p, "size")
                if min(size) <= 0 or any(children(p, k) for k in ("offset", "primitives", "padstack")):
                    raise ValueError("Unsupported filled pad geometry")
                drill = None
                ratio = None
                if mount == "thru_hole" and shape in ("circle", "rect", "oval"):
                    if layers != ("*.Cu", "*.Mask"):
                        raise ValueError("Unsupported filled plated pad layers")
                    drill = number(scalar(p, "drill"))
                    if drill <= 0 or drill >= min(size):
                        raise ValueError("Invalid filled plated pad drill")
                    if shape == "circle" and size[0] != size[1]:
                        raise ValueError("Invalid circular filled pad")
                elif mount == "smd" and (shape == "rect" or (allow_rounded_smd and shape == "roundrect")):
                    if layers != ("F.Cu", "F.Mask", "F.Paste") or children(p, "drill"):
                        raise ValueError("Unsupported filled SMD pad layers or drill")
                    if shape == "roundrect":
                        ratio = number(scalar(p, "roundrect_rratio"))
                        if not 0 < ratio < Decimal('0.5'):
                            raise ValueError("Unsupported filled rounded SMD ratio")
                        radius = (min(size)/GRID*ratio).to_integral_value(rounding="ROUND_HALF_UP")*GRID
                        rounded_rect_aperture(*size, radius)
                else:
                    raise ValueError("Unsupported filled pad mount or shape")
                x, y, angle = pose(p, 180)
                pads[(ref, p[1])] = (mount, shape, layers, size, drill, x, y,
                                      None if shape == "circle" else angle, ratio, pad_net(p))
        if not footprints or not pads:
            raise ValueError("Missing filled footprint/pad inventory")
        return footprints, pads

    before_fp, before_pads = inventory(bare)
    after_fp, after_pads = inventory(filled)
    if before_fp != after_fp:
        raise ValueError("Post-fill footprint reference/placement mismatch")
    if before_pads != after_pads:
        raise ValueError("Post-fill pad identity/net/geometry mismatch")
    return {"footprints": len(after_fp), "pads": len(after_pads),
            "unassignedPads": sum(p[-1] is None for p in after_pads.values()),
            "serializedPadParityVerified": True, "orderReady": False}
