"""Rectangular numbered-probe stencil plot parity, not process qualification."""
import json
import math
import re
from pathlib import Path
import sys

from .inner_copper_audit import parse_inner
from .probe_copper_plot import sha

TOL_MM = 0.001  # Plot/serialization comparison only, not fabrication tolerance.


def audit_rectangular_paste(inventory, gerber):
    if (inventory.get("orderReady") is not False or
            inventory.get("assemblyVerified") is not False or inventory["issues"]):
        raise ValueError("Incomplete serialized assembly inventory")
    if (re.findall(r"TF\.FileFunction,([^*]+)\*", gerber) != ["Paste,Top"] or
            re.findall(r"TF\.FilePolarity,([^*]+)\*", gerber) != ["Positive"]):
        raise ValueError("Expected positive top paste plot")
    expected = []
    components = inventory["components"]
    if not components or len({c["ref"] for c in components}) != len(components):
        raise ValueError("Missing or duplicate component inventory")
    for c in components:
        if (not c["paste"] or c["expectedPasteCenters"] != len(c["paste"]) or
                c["matchedPasteCenters"] != len(c["paste"])):
            raise ValueError("Incomplete paste center inventory")
        for p in c["paste"]:
            expected.append(rectangular_geometry(p))
    return {**match_rectangular_flashes(expected, gerber),
            "stencilQualified": False, "orderReady": False}


def rectangular_geometry(p):
    if p["shape"] != "rect" or any(
            type(p[k]) not in (int, float) or not math.isfinite(p[k])
            for k in ("x", "y", "width", "height", "rotation")):
        raise ValueError("Unsupported rectangular aperture")
    w, h = p["width"], p["height"]
    a = p["rotation"] % 180
    if min(a, 180-a) <= 1e-5:
        pass
    elif abs(a-90) <= 1e-5:
        w, h = h, w
    else:
        raise ValueError("Unsupported aperture rotation")
    if min(w, h) <= 0:
        raise ValueError("Invalid aperture dimensions")
    return (100+p["x"], -100+p["y"], w, h)


def match_rectangular_flashes(expected, gerber):
    strokes, flashes = parse_inner(gerber, allow_rect=True)
    if strokes or sum(flashes.values()) != len(expected):
        raise ValueError("Unexpected aperture stroke or flash count")
    actual = []
    for (center, aperture), count in flashes.items():
        if not isinstance(aperture, tuple) or len(aperture) != 2 or count != 1:
            raise ValueError("Nonrectangular or duplicate aperture flash")
        actual.append(tuple(map(float, (*center, *aperture))))
    used = set()
    max_center, max_size = 0.0, 0.0
    for e in expected:
        matches = [i for i, a in enumerate(actual)
                   if all(abs(x-y) <= TOL_MM for x, y in zip(e, a))]
        if len(matches) != 1 or matches[0] in used:
            raise ValueError("Missing or ambiguous aperture flash geometry")
        i = matches[0]
        used.add(i)
        a = actual[i]
        max_center = max(max_center, math.hypot(e[0]-a[0], e[1]-a[1]))
        max_size = max(max_size, abs(e[2]-a[2]), abs(e[3]-a[3]))
    return {"rectangularFlashes": len(used), "maxCenterErrorMm": max_center,
            "maxAxisSizeErrorMm": max_size, "axisToleranceMm": TOL_MM}


def audit_review(root):
    review = root / "MASK-PASTE-REVIEW-NOT-FOR-ORDER"
    manifest = json.loads((review / "manifest.json").read_text(encoding="utf8"))
    report = json.loads((root / "report.json").read_text(encoding="utf8"))
    if (manifest.get("orderReady") is not False or report.get("orderReady") is not False or
            [r["rotations"] for r in manifest["layouts"]] != [[0, 0], [90, 180]] or
            [r["rotations"] for r in report["reports"]] != [[0, 0], [90, 180]]):
        raise ValueError("Incomplete two-layout review")
    results = []
    for entry, source in zip(manifest["layouts"], report["reports"]):
        name = "-".join(map(str, entry["rotations"]))
        board = root / name / "board.kicad_pcb"
        parity = json.loads((root / name / "parity.json").read_text(encoding="utf8"))
        layer = entry["layers"]["topPaste"]
        if layer["file"] != "board-F_Paste.gtp":
            raise ValueError("Unexpected top paste filename")
        plot = review / name / layer["file"]
        if (parity != source["routedSerialization"] or parity.get("orderReady") is not False or
                sha(board) != entry["boardSha256"] or sha(board) != parity["boardSha256"] or
                sha(plot) != layer["sha256"] or sha(plot) != entry["files"][plot.name]):
            raise ValueError("Stale board, inventory or paste plot")
        result = audit_rectangular_paste(parity["assemblyLayers"], plot.read_text(encoding="ascii"))
        results.append({"rotations": entry["rotations"], "boardSha256": sha(board),
                        "pasteSha256": sha(plot), **result})
    output = review / "paste-geometry.json"
    result = {"layouts": results, "stencilQualified": False, "orderReady": False}
    with output.open("x", encoding="utf8") as f:
        json.dump(result, f, indent=2)
        f.write("\n")
    return result


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 -m scripts.numbered_paste_audit PROBE_DIRECTORY")
    print(json.dumps(audit_review(Path(sys.argv[1]))))
