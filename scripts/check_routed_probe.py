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


def check(root):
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
        violations, unconnected = drc["violations"], drc["unconnected_items"]
        if not isinstance(violations, list) or not isinstance(unconnected, list):
            raise ValueError("Invalid DRC finding lists")
        if any(not isinstance(v, dict) or v.get("severity") not in ("error", "warning", "exclusion") for v in violations + unconnected):
            raise ValueError("Unknown DRC finding format")
        results.append({"rotations": layout["rotations"], "violations": len(violations),
                        "errors": sum(v["severity"] == "error" for v in violations),
                        "warnings": sum(v["severity"] == "warning" for v in violations),
                        "unconnected": len(unconnected),
                        "clean": not violations and not unconnected,
                        "orderReady": False})
    result = {"layouts": results, "pcbOnly": True, "orderReady": False}
    (root / "independent-drc-summary.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result))
    return all(not r["errors"] and not r["unconnected"] for r in results)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 scripts/check_routed_probe.py PROBE_DIRECTORY")
    raise SystemExit(0 if check(Path(sys.argv[1]).resolve()) else 1)
