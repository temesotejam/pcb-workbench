"""Review-only two-layer Gerber geometry parity against the mixed model preview.

The expected geometry is computed from model coordinates, not parsed from the
KiCad board that produced the plots. Round THT and rectangular/circular top
SMD pads, straight tracks and round through vias only. No zone/net/DRC approval.
"""
from collections import Counter
from decimal import Decimal, ROUND_HALF_UP
import json
import math
from pathlib import Path
import sys

from .inner_copper_audit import edge, parse_inner
from .probe_copper_plot import audit_plot_files

LAYERS = {"top": "F.Cu", "bottom": "B.Cu"}
GRID = Decimal("0.000001")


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


def expected_geometry(preview):
    if not isinstance(preview, dict) or set(preview) not in (
            {"pads", "segments", "ratlines"}, {"pads", "segments", "ratlines", "vias"}):
        raise ValueError("Invalid mixed preview")
    pads, segments, vias = (preview["pads"], preview["segments"], preview.get("vias", []))
    if any(not isinstance(rows, list) or len(rows) > limit
           for rows, limit in ((pads, 16384), (segments, 33024), (vias, 32768))):
        raise ValueError("Invalid mixed copper inventory")
    if not isinstance(preview["ratlines"], list) or preview["ratlines"]:
        raise ValueError("Unrouted mixed preview")
    tracks = {layer: Counter() for layer in LAYERS}
    flashes = {layer: Counter() for layer in LAYERS}
    through = Counter()
    via_flashes = Counter()
    identities = set()
    base = {"ref", "pin", "x", "y", "rotation", "layer", "shape"}
    for p in pads:
        if not isinstance(p, dict) or not base.issubset(p) or p["layer"] != "top":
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
            size = positive(p["radius"]) * 2
            if "drill" in p:
                if positive(p["drill"]) >= size:
                    raise ValueError("Invalid plated pad")
                through[(point(p), size)] += 1
                continue
        elif p["shape"] in ("rect", "rotated_rect") and set(p) == base | {"width", "height"}:
            size = (positive(p["width"]), positive(p["height"]))
            if p["rotation"] in (90, 270):
                size = size[::-1]
        else:
            raise ValueError("Unsupported mixed pad geometry")
        flashes["top"][(point(p), size)] += 1
    if not through:
        raise ValueError("Expected at least one round plated pad")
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
        if not isinstance(s, dict) or set(s) != {"from", "to", "layer", "width"} or s["layer"] not in LAYERS:
            raise ValueError("Invalid mixed segment")
        if any(not isinstance(s[k], dict) or set(s[k]) != {"x", "y"} for k in ("from", "to")):
            raise ValueError("Invalid mixed segment endpoint")
        tracks[s["layer"]][edge(point(s["from"]), point(s["to"]), positive(s["width"]))] += 1
    return tracks, flashes, through, via_flashes


def audit_mixed_copper(preview, paths):
    if any(not p.is_file() or p.is_symlink() or not 0 < p.stat().st_size <= 32*1024*1024 for p in paths):
        raise ValueError("Invalid mixed plot file")
    layers = audit_plot_files(paths)
    by_name = {p.name: p for p in paths}
    tracks, pads, through, vias = expected_geometry(preview)
    result = {}
    for side, layer in LAYERS.items():
        actual_tracks, actual_flashes = parse_inner(
            by_name[layers[side]["file"]].read_text(encoding="ascii"), allow_rect=True)
        if actual_tracks != tracks[side] or actual_flashes != pads[side] + through + vias:
            raise ValueError("Mixed copper geometry mismatch: " + layer)
        result[layer] = {"tracks": sum(actual_tracks.values()), "smdPadFlashes": sum(pads[side].values()),
                         "platedPadFlashes": sum(through.values()), "viaFlashes": sum(vias.values()),
                         **layers[side]}
    return {"layers": result, "outlineIdentity": layers["outline"], "outlineGeometryVerified": False,
            "scope": "mixed model nominal copper geometry only", "orderReady": False}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 -m scripts.mixed_copper_audit PLOT_DIRECTORY < preview.json")
    data = sys.stdin.read(8*1024*1024 + 1)
    if len(data) > 8*1024*1024:
        raise ValueError("Mixed preview exceeds size limit")
    print(json.dumps(audit_mixed_copper(json.loads(data), list(Path(sys.argv[1]).iterdir()))))
