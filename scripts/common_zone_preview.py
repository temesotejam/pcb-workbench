"""Read bounded display contours from a common two- or four-layer fill-review ZIP.

This is a read-only review view, not independent manufacturing qualification.
"""
import json
import sys
import zipfile
from pathlib import Path

from .detached_zone_preview import LIMIT, BOARD_LIMIT, MAX_POINTS, LAYERS, sha
from .native_four_layer_plot import check_drc
from .zone_fill import audit_filled_zones, parse_board, children, one, points

FILES = {"design.json", "bare.kicad_pcb", "reference.kicad_pcb",
         "reference.kicad_dru", "drc.json", "DO_NOT_ORDER.txt"}
FLAGS = ("gerberVerified", "sourceModelParityVerified", "partIdentityVerified",
         "assemblyVerified", "orderReady")


def make_preview(path, *, four_layer=False, mixed_sides=False, silk_preview=False):
    if (type(four_layer) is not bool or type(mixed_sides) is not bool or type(silk_preview) is not bool
            or (mixed_sides and not four_layer) or (silk_preview and not mixed_sides)):
        raise ValueError("Explicit preview layer option required")
    format_name = ("pcbwb-common-mixed-four-layer-zoned-silk-fill-review" if silk_preview else
                   "pcbwb-common-mixed-four-layer-zone-fill-review" if mixed_sides else
                   "pcbwb-common-four-layer-zone-fill-review" if four_layer else "pcbwb-common-zone-fill-review")
    path = Path(path)
    if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= 80*1024*1024:
        raise ValueError("Invalid common fill archive")
    with zipfile.ZipFile(path) as archive:
        entries = archive.infolist()
        if len(entries) != len(FILES)+1 or {x.filename for x in entries} != FILES | {"review-manifest.json"}:
            raise ValueError("Unexpected common fill inventory")
        data = {}
        for entry in entries:
            limit = BOARD_LIMIT if entry.filename.endswith(".kicad_pcb") else LIMIT
            if not 0 < entry.file_size <= limit:
                raise ValueError("Common fill evidence size invalid")
            data[entry.filename] = archive.read(entry)
    manifest = json.loads(data["review-manifest.json"])
    if (manifest.get("format") != format_name
            or manifest.get("version") != 1 or manifest.get("scope") != (
                "filled-board-silk-preview-only" if silk_preview else "filled-board-review-only")
            or (silk_preview and (manifest.get("silkQualified") is not False
                                  or manifest.get("localEvidence") is not False
                                  or manifest.get("copperLayers") != 4
                                  or "plotEvidence" in manifest or "assemblyReview" in manifest))
            or any(manifest.get(k) is not False for k in FLAGS)
            or set(manifest.get("files", {})) != FILES):
        raise ValueError("Explicit common fill review required")
    for name in FILES:
        if manifest["files"][name] != {"bytes": len(data[name]), "sha256": sha(data[name])}:
            raise ValueError("Common fill evidence hash mismatch: " + name)
    model = json.loads(data["design.json"])["project"]
    if silk_preview and (not isinstance(model.get("silkscreen"), list) or not model["silkscreen"]):
        raise ValueError("Nonempty mixed silkscreen required for combined preview")
    if not silk_preview and ("silkscreen" in model or "silkLabels" in model):
        raise ValueError("Artwork requires explicit mixed silk preview scope")
    specs = model["zones"]
    allowed = ("top", "inner1", "inner2", "bottom") if four_layer else ("top", "bottom")
    if (model.get("schemaVersion") != (4 if four_layer else 3)
            or not isinstance(specs, list) or not 1 <= len(specs) <= 16
            or any(z.get("layer") not in allowed for z in specs)):
        raise ValueError("Expected common zones for selected copper layer profile")
    check_drc(json.loads(data["drc.json"]))
    board = data["reference.kicad_pcb"].decode("utf8")
    parity = audit_filled_zones(board, specs, native_four_layer=True)
    if parity != manifest.get("zoneParity"):
        raise ValueError("Common preview polygon parity mismatch")
    indexed = {p["id"]: p for p in parity}
    zones, count = [], 0
    for zone in children(parse_board(board), "zone"):
        row = indexed[one(zone, "name")[1]]
        contours = []
        for polygon in children(zone, "filled_polygon"):
            ps = points(polygon)
            count += len(ps)
            if count > MAX_POINTS:
                raise ValueError("Preview point limit exceeded")
            contours.append([[round(x-100, 6), round(100-y, 6)] for x,y in ps])
        zones.append({"id": row["id"], "net": row["net"], "layer": LAYERS[row["layer"]],
                      "contours": contours})
    result = {"format": ("pcbwb-common-mixed-four-layer-zoned-silk-preview" if silk_preview else
                         "pcbwb-common-mixed-four-layer-zone-preview" if mixed_sides else
                         "pcbwb-common-four-layer-zone-preview" if four_layer else "pcbwb-common-zone-preview"), "version": 1,
              "designSha256": sha(data["design.json"]),
              "filledBoardSha256": sha(data["reference.kicad_pcb"]),
              "manifestSha256": sha(data["review-manifest.json"]),
              "zones": zones, "orderReady": False}
    if len(json.dumps(result, separators=(",", ":"), allow_nan=False).encode("utf8")) > LIMIT-1:
        raise ValueError("Preview JSON exceeds 4 MiB")
    return result


if __name__ == "__main__":
    flags = sys.argv[2:]
    if len(sys.argv) < 2 or flags not in ([], ["--four-layer"], ["--four-layer", "--mixed-sides"], ["--four-layer", "--mixed-sides", "--silk-preview"]):
        sys.exit("Usage: python3 -m scripts.common_zone_preview FILL_REVIEW.zip [--four-layer [--mixed-sides [--silk-preview]]]")
    print(json.dumps(make_preview(sys.argv[1], four_layer="--four-layer" in flags,
                                  mixed_sides="--mixed-sides" in flags, silk_preview="--silk-preview" in flags), separators=(",", ":"), allow_nan=False))
