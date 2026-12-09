"""Independent PCB-only KiCad diagnostic for isolated numbered routing probes.

This never generates order files, performs schematic parity, or promotes parts.
A failed or partial export is rejected before invoking KiCad.
"""
import json
import subprocess
import sys
from pathlib import Path


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def summarize_findings(drc):
    """Only known missing generated-library warnings are diagnostic-only.

    Keep every finding visible; unknown warnings, exclusions, and unconnected
    items are blockers. This does not grant manufacturing approval.
    """
    violations, unconnected = drc["violations"], drc["unconnected_items"]
    if not isinstance(violations, list) or not isinstance(unconnected, list):
        raise ValueError("Invalid DRC finding lists")
    for finding in violations + unconnected:
        if (not isinstance(finding, dict) or
                finding.get("severity") not in ("error", "warning", "exclusion") or
                not isinstance(finding.get("type"), str) or not finding["type"] or
                not isinstance(finding.get("description"), str)):
            raise ValueError("Unknown DRC finding format")
    known = [v for v in violations if
             v["severity"] == "warning" and v["type"] == "lib_footprint_issues" and
             v["description"] == "The current configuration does not include the footprint library 'tscircuit'"]
    blockers = [v for v in violations if v not in known] + unconnected
    return {"violations": len(violations),
            "errors": sum(v["severity"] == "error" for v in violations),
            "warnings": sum(v["severity"] == "warning" for v in violations),
            "exclusions": sum(v["severity"] == "exclusion" for v in violations),
            "unconnected": len(unconnected),
            "missingGeneratedLibraryWarnings": len(known),
            "blockingFindings": len(blockers),
            "findingDetails": violations + unconnected,
            "clean": not violations and not unconnected}


def check(root, plot=False, *, mask_paste=False):
    if mask_paste and not plot:
        raise ValueError("Mask/paste review requires plotting")
    report = read(root / "report.json")
    layouts = report["reports"]
    if report.get("orderReady") is not False or [x["rotations"] for x in layouts] != [[0, 0], [90, 180]]:
        raise ValueError("Incomplete numbered route probe")
    results = []
    for layout in layouts:
        directory = root / "-".join(map(str, layout["rotations"]))
        route, parity = layout["routingProbe"], read(directory / "parity.json")
        if (route["error"] is not None or route["requested"] < 1 or
                route["accepted"] != route["requested"] or
                parity != layout["routedSerialization"] or parity["orderReady"] is not False or
                parity["routes"] != route["accepted"] or parity["segments"] != route["segments"] or
                parity["vias"] != route["vias"] or parity["clearanceMm"] != .22):
            raise ValueError("Incomplete serialized route parity")
        board, project = directory / "board.kicad_pcb", directory / "board.kicad_pro"
        classes = read(project)["net_settings"]["classes"]
        if len(classes) != 1 or classes[0]["name"] != "Default" or classes[0]["clearance"] != .22:
            raise ValueError("Unexpected independent clearance rule")
        output = directory / "drc.json"
        if output.exists():
            raise ValueError("Refusing stale DRC output")
        command = ["kicad-cli", "pcb", "drc", "--severity-all", "--format", "json", "-o", str(output), str(board)]
        subprocess.run(command, check=True, timeout=120)
        drc = read(output)
        results.append({"rotations": layout["rotations"], **summarize_findings(drc),
                        "orderReady": False})
    result = {"layouts": results, "pcbOnly": True, "orderReady": False}
    (root / "independent-drc-summary.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    passed = all(not r["blockingFindings"] for r in results)
    if plot and passed:
        from probe_copper_plot import plot_review
        result["maskPasteReview" if mask_paste else "copperReview"] = plot_review(
            root, results, mask_paste=mask_paste)
    print(json.dumps(result))
    return passed


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3) or (len(sys.argv) == 3 and sys.argv[2] not in ("--plot-copper", "--plot-mask-paste")):
        raise SystemExit("Usage: python3 scripts/check_routed_probe.py PROBE_DIRECTORY [--plot-copper|--plot-mask-paste]")
    raise SystemExit(0 if check(Path(sys.argv[1]).resolve(), plot=len(sys.argv) == 3,
                                mask_paste=sys.argv[2:] == ["--plot-mask-paste"]) else 1)
