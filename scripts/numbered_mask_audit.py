"""Compare both mask plots to serialized top SMD rectangles on via-free probes.

This checks zero expansion geometry only, not a qualified mask process.
"""
import json
from pathlib import Path
import sys

from .numbered_paste_audit import rectangular_geometry, match_rectangular_flashes
from .probe_copper_plot import sha


def audit_mask_plot(inventory, gerber, *, side, vias):
    if side not in ("Top", "Bot") or type(vias) is not int or vias != 0:
        raise ValueError("Only via-free top SMD mask review is supported")
    if (inventory.get("orderReady") is not False or
            inventory.get("assemblyVerified") is not False or inventory["issues"]):
        raise ValueError("Incomplete serialized assembly inventory")
    components = inventory["components"]
    if not components or len({c["ref"] for c in components}) != len(components):
        raise ValueError("Missing or duplicate component inventory")
    expected = []
    for c in components:
        pins = c["maskPins"]
        if (not pins or c["missingMaskPins"] or len(set(pins)) != len(pins)
                or any(not isinstance(p, str) or not p for p in pins)
                or sorted(pins) != sorted(p["pin"] for p in c["mask"]
                                          if isinstance(p["pin"], str))
                or len(pins) != len(c["mask"])):
            raise ValueError("Incomplete numbered mask pad inventory")
        for p in c["mask"]:
            geometry = rectangular_geometry(p)
            if side == "Top":
                expected.append(geometry)

    # Negative X2 mask describes openings. Adapt only the exact metadata
    # line, retaining the strict positive dark-image geometry parser.
    lines = gerber.splitlines()
    for attr, value in (("FileFunction", "Soldermask," + side),
                        ("FilePolarity", "Negative")):
        matches = [i for i, line in enumerate(lines) if "TF." + attr + "," in line]
        accepted = {"%TF." + attr + "," + value + "*%",
                    "G04 #@! TF." + attr + "," + value + "*"}
        first_data = next((i for i, line in enumerate(lines)
                           if line.strip().startswith(("%ADD", "%AM", "D", "X"))), len(lines))
        if (len(matches) != 1 or matches[0] >= first_data
                or lines[matches[0]].strip() not in accepted):
            raise ValueError("Unexpected solder mask " + attr)
        if attr == "FilePolarity":
            lines[matches[0]] = lines[matches[0]].replace("Negative", "Positive")
    return {**match_rectangular_flashes(expected, "\n".join(lines)),
            "side": side, "comparedExpansionMm": 0,
            "maskQualified": False, "orderReady": False}


def audit_review(root):
    review = root / "MASK-PASTE-REVIEW-NOT-FOR-ORDER"
    manifest = json.loads((review / "manifest.json").read_text(encoding="utf8"))
    report = json.loads((root / "report.json").read_text(encoding="utf8"))
    if (manifest.get("orderReady") is not False or report.get("orderReady") is not False
            or [r["rotations"] for r in manifest["layouts"]] != [[0, 0], [90, 180]]
            or [r["rotations"] for r in report["reports"]] != [[0, 0], [90, 180]]):
        raise ValueError("Incomplete two-layout review")
    results = []
    for entry, source in zip(manifest["layouts"], report["reports"]):
        name = "-".join(map(str, entry["rotations"]))
        board = root / name / "board.kicad_pcb"
        parity = json.loads((root / name / "parity.json").read_text(encoding="utf8"))
        if (parity != source["routedSerialization"] or parity.get("orderReady") is not False
                or sha(board) != entry["boardSha256"] or sha(board) != parity["boardSha256"]
                or parity["expectedViaDrills"] != []
                or entry["drillParity"]["platedViaHoles"] != 0):
            raise ValueError("Stale board, inventory or unsupported drills")
        sides = []
        for side, key, filename in (("Top", "topMask", "board-F_Mask.gts"),
                                    ("Bot", "bottomMask", "board-B_Mask.gbs")):
            layer = entry["layers"][key]
            plot = review / name / filename
            digest = sha(plot)
            if layer["file"] != filename or digest != layer["sha256"] or digest != entry["files"][filename]:
                raise ValueError("Stale mask plot")
            result = audit_mask_plot(parity["assemblyLayers"], plot.read_text(encoding="ascii"),
                                     side=side, vias=parity["vias"])
            sides.append({"maskSha256": digest, **result})
        results.append({"rotations": entry["rotations"], "boardSha256": sha(board), "sides": sides})
    result = {"layouts": results, "maskQualified": False, "orderReady": False}
    with (review / "mask-geometry.json").open("x", encoding="utf8") as f:
        json.dump(result, f, indent=2)
        f.write("\n")
    return result


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 -m scripts.numbered_mask_audit PROBE_DIRECTORY")
    print(json.dumps(audit_review(Path(sys.argv[1]))))
