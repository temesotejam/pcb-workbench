"""Review-only inner-layer Gerber parity against an original and filled KiCad board."""
from collections import Counter
from decimal import Decimal
import json
from pathlib import Path
import re
import sys

from .inner_copper_audit import INNER, expected_copper, parse_inner, region_contour
from .zone_fill import parse_board, children, one


def expected_regions(filled, layer):
    if layer not in INNER:
        raise ValueError("Only native inner copper region review is supported")
    result = Counter()
    for zone in children(parse_board(filled), "zone"):
        layers = children(zone, "layer") + children(zone, "layers")
        if len(layers) != 1 or len(layers[0]) != 2:
            raise ValueError("Unsupported multi-layer zone")
        zone_layer = layers[0][1]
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


def audit_inner_zone(original, filled, gerber, layer):
    expected = expected_regions(filled, layer)
    number = INNER.index(layer) + 2
    tags = re.findall(r"TF\.FileFunction,([^*]+)\*", gerber)
    if len(tags) != 1 or not re.fullmatch(rf"Copper,L{number},Inr(?:,[^*]*)?", tags[0]):
        raise ValueError("Unexpected inner Gerber file function")
    tracks, vias = expected_copper(original, (layer,))
    regions = Counter()
    actual_tracks, actual_vias = parse_inner(gerber, regions=regions)
    if actual_tracks != tracks[layer] or actual_vias != vias:
        raise ValueError("Inner copper track/via mismatch")
    if regions != expected:
        raise ValueError("Inner filled polygon mismatch")
    return {"layer": layer, "regions": sum(regions.values()),
            "tracks": sum(actual_tracks.values()), "viaFlashes": sum(actual_vias.values()),
            "scope": "exact linear contour, original tracks and vias only",
            "orderReady": False}


if __name__ == "__main__":
    if len(sys.argv) != 5:
        sys.exit("Usage: python3 -m scripts.zone_gerber_audit ORIGINAL_BOARD FILLED_BOARD GERBER In1.Cu|In2.Cu")
    paths = [Path(p) for p in sys.argv[1:4]]
    if any(not p.is_file() or p.is_symlink() or not 0 < p.stat().st_size <= 32*1024*1024 for p in paths):
        sys.exit("Invalid region review input file")
    print(json.dumps(audit_inner_zone(*(p.read_text(encoding="utf8") for p in paths), sys.argv[4])))
