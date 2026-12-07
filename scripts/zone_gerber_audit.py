"""Review-only four-layer Gerber parity against an original and filled KiCad board."""
from collections import Counter
from decimal import Decimal
import json
from pathlib import Path
import re
import sys

from .inner_copper_audit import INNER, expected_copper, parse_inner, region_contour
from .zone_fill import parse_board, children, one
from .top_copper_audit import expected_top, expected_smd_pads

COPPER_TAGS = {"F.Cu": "Copper,L1,Top", "In1.Cu": "Copper,L2,Inr",
               "In2.Cu": "Copper,L3,Inr", "B.Cu": "Copper,L4,Bot"}


def expected_regions(filled, layer):
    if layer not in COPPER_TAGS:
        raise ValueError("Unsupported native copper layer")
    result = Counter()
    for zone in children(parse_board(filled), "zone"):
        layers = children(zone, "layer") + children(zone, "layers")
        if len(layers) != 1 or len(layers[0]) != 2:
            raise ValueError("Unsupported multi-layer zone")
        zone_layer = layers[0][1]
        if zone_layer not in COPPER_TAGS:
            raise ValueError("Unsupported zone copper layer")
        for poly in children(zone, "filled_polygon"):
            if one(poly, "layer")[1:] != [zone_layer]:
                raise ValueError("Filled polygon layer mismatch")
            if zone_layer != layer:
                continue
            pts = one(poly, "pts")
            xy = children(pts, "xy")
            if len(xy) != len(pts)-1 or any(len(p) != 3 for p in xy):
                raise ValueError("Unsupported filled polygon")
            points = [(Decimal(p[1]), -Decimal(p[2])) for p in xy]
            if any(not v.is_finite() or abs(v) > 1000 for p in points for v in p):
                raise ValueError("Invalid filled polygon coordinate")
            result[region_contour(points)] += 1
    return result


def audit_zone_layer(original, filled, gerber, layer, *, detached_outer=False):
    expected = expected_regions(filled, layer)
    tags = re.findall(r"TF\.FileFunction,([^*]+)\*", gerber)
    if len(tags) != 1 or not re.fullmatch(re.escape(COPPER_TAGS[layer]) + r"(?:,[^*]*)?", tags[0]):
        raise ValueError("Unexpected copper Gerber file function")
    top = layer == "F.Cu"
    outer = top or (detached_outer and layer == "B.Cu")
    if detached_outer:
        by_layer, vias = expected_copper(original, (layer,), detached_outer=True)
        tracks = by_layer[layer]
        pads = expected_smd_pads(original, detached_outer=True).get(layer, Counter())
    elif top:
        tracks, vias, pads = expected_top(original)
    else:
        by_layer, vias = expected_copper(original, (layer,))
        tracks, pads = by_layer[layer], Counter()
    regions = Counter()
    actual_tracks, actual_flashes = parse_inner(
        gerber, regions=regions, allow_rect=outer, allow_roundrect=outer, allow_oval=outer)
    if actual_tracks != tracks or actual_flashes != vias + pads:
        raise ValueError("Copper track/via/pad mismatch")
    if regions != expected:
        raise ValueError("Copper filled polygon mismatch")
    result = {"layer": layer, "regions": sum(regions.values()),
              "tracks": sum(tracks.values()), "viaFlashes": sum(vias.values()),
              "scope": "exact linear contour, original tracks and vias only",
              "orderReady": False}
    if outer:
        result["padFlashes"] = sum(pads.values())
        result["scope"] = ("exact linear contour, original tracks, vias and outer SMD pads"
                           if detached_outer else "exact linear contour, original tracks, vias and top SMD pads")
    return result


def audit_inner_zone(original, filled, gerber, layer):
    if layer not in INNER:
        raise ValueError("Only native inner copper region review is supported")
    return audit_zone_layer(original, filled, gerber, layer)


if __name__ == "__main__":
    if len(sys.argv) != 5:
        sys.exit("Usage: python3 -m scripts.zone_gerber_audit ORIGINAL_BOARD FILLED_BOARD GERBER F.Cu|In1.Cu|In2.Cu|B.Cu")
    paths = [Path(p) for p in sys.argv[1:4]]
    if any(not p.is_file() or p.is_symlink() or not 0 < p.stat().st_size <= 32*1024*1024 for p in paths):
        sys.exit("Invalid region review input file")
    print(json.dumps(audit_zone_layer(*(p.read_text(encoding="utf8") for p in paths), sys.argv[4])))
