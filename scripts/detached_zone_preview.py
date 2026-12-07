"""Read-only display contours from a detached KiCad fill review directory."""
import hashlib
import json
import sys
from pathlib import Path

from .native_four_layer_plot import check_drc
from .zone_fill import audit_filled_zones, parse_board, children, one, points

LIMIT = 4 * 1024 * 1024
BOARD_LIMIT = 32 * 1024 * 1024
MAX_POINTS = 100000
LAYERS = {"F.Cu": "top", "In1.Cu": "inner1", "In2.Cu": "inner2", "B.Cu": "bottom"}

def read_file(root, name, limit=LIMIT):
    path = root / name
    if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= limit:
        raise ValueError("Invalid preview evidence: " + name)
    data = path.read_bytes()
    if not 0 < len(data) <= limit:
        raise ValueError("Preview evidence exceeds limit: " + name)
    return data

def sha(data):
    return hashlib.sha256(data).hexdigest()

def make_preview(root):
    root = Path(root)
    provenance = json.loads(read_file(root, "zone-provenance.json"))
    if (provenance.get("format") != "pcbwb-detached-zone-fill-review"
            or provenance.get("version") != 1
            or any(provenance.get(k) is not False for k in
                   ("orderReady", "gerberVerified", "assemblyVerified", "stackupQualified", "sourceModelParityVerified"))):
        raise ValueError("Explicit detached fill evidence required")
    inputs = {}
    for name in ("model.json", "catalog.json", "footprints.json",
                 "unfilled-4layer.kicad_pcb", "reference-4layer.kicad_dru", "review-manifest.json"):
        data = read_file(root, name)
        if sha(data) != provenance["inputs"].get(name):
            raise ValueError("Preview input hash mismatch: " + name)
        inputs[name] = data
    for name, key in (("reference-4layer.kicad_pcb", "filledBoardSha256"),
                      ("drc.json", "drcSha256"), ("zone-fill-review.json", "fillReportSha256")):
        data = read_file(root, name, BOARD_LIMIT)
        if sha(data) != provenance.get(key):
            raise ValueError("Preview result hash mismatch: " + name)
        inputs[name] = data
    model = json.loads(inputs["model.json"])
    source = inputs["reference-4layer.kicad_pcb"].decode("utf8")
    check_drc(json.loads(inputs["drc.json"]))
    parity = audit_filled_zones(source, model["zones"], native_four_layer=True)
    if parity != provenance.get("zoneParity"):
        raise ValueError("Preview polygon parity mismatch")
    zones = []
    count = 0
    for zone in children(parse_board(source), "zone"):
        contours = []
        for polygon in children(zone, "filled_polygon"):
            ps = points(polygon)
            count += len(ps)
            if count > MAX_POINTS:
                raise ValueError("Preview point limit exceeded")
            # KiCad absolute X-right, Y-down -> model center X-right, Y-up.
            contours.append([[round(x-100, 6), round(100-y, 6)] for x,y in ps])
        name = one(zone, "name")[1]
        row = next(p for p in parity if p["id"] == name)
        zones.append({"id": name, "net": row["net"], "layer": LAYERS[row["layer"]],
                      "contours": contours})
    preview = {"format": "pcbwb-detached-zone-preview", "version": 1,
               "modelSha256": sha(inputs["model.json"]), "catalogSha256": sha(inputs["catalog.json"]),
               "footprintsSha256": sha(inputs["footprints.json"]),
               "filledBoardSha256": provenance["filledBoardSha256"],
               "zones": zones, "orderReady": False}
    if len(json.dumps(preview, separators=(",", ":")).encode("utf8")) > LIMIT - 1:
        raise ValueError("Preview JSON exceeds 4 MiB")
    return preview

if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 -m scripts.detached_zone_preview FILL_DIRECTORY")
    print(json.dumps(make_preview(sys.argv[1]), separators=(",", ":"), allow_nan=False))
