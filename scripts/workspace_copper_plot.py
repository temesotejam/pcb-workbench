"""Internal saved-workspace copper plot helper; no assembly or release approval."""
import json
import subprocess
import sys
from pathlib import Path

if __package__:
    from .probe_copper_plot import audit_plot_files, validate_vias, sha
    from .drill_audit import audit_manual_via_drills
else:
    from probe_copper_plot import audit_plot_files, validate_vias, sha
    from drill_audit import audit_manual_via_drills


def check_findings(drc):
    # The reference serializer deliberately embeds a synthetic PCBWB library.
    # Only that exact missing-library warning is nonblocking for geometry review.
    for key in ("violations", "unconnected_items"):
        if not isinstance(drc.get(key), list):
            raise ValueError("Missing DRC findings")
    if drc["unconnected_items"]:
        raise ValueError("Unconnected items; no review plots")
    for item in drc["violations"]:
        if not isinstance(item, dict) or (
            item.get("severity"), item.get("type"), item.get("description")
        ) != ("warning", "lib_footprint_issues",
              "The current configuration does not include the footprint library 'PCBWB'"):
            raise ValueError("Blocking DRC finding; no review plots")


def plot(root):
    request = json.loads((root / "plot-request.json").read_text(encoding="utf-8"))
    board, rules, drc = (root / name for name in
                         ("reference.kicad_pcb", "reference.kicad_dru", "drc.json"))
    if any(sha(p) != request[k] for p, k in
           ((board, "boardSha256"), (rules, "rulesSha256"), (drc, "drcSha256"))):
        raise ValueError("Review source changed after DRC")
    check_findings(json.loads(drc.read_text(encoding="utf-8")))
    vias = request["expectedViaDrills"]
    if type(request["vias"]) is not int or request["vias"] < 0:
        raise ValueError("Invalid via count")
    if request["vias"] or vias != []:
        vias = validate_vias(request)
    mask_paste = request.get("maskPaste", False)
    if type(mask_paste) is not bool:
        raise ValueError("Invalid mask/paste plot flag")
    silk = request.get("silkscreen", False)
    if type(silk) is not bool or (silk and not mask_paste):
        raise ValueError("Invalid silkscreen plot flag")
    layers_requested = "F.Cu,B.Cu,Edge.Cuts"
    if mask_paste:
        layers_requested += ",F.Mask,B.Mask,F.Paste"
    if silk:
        layers_requested += ",F.SilkS,B.SilkS"
    out = root / "plots"
    out.mkdir()
    for args in (["gerbers", "--layers", layers_requested],
                 ["drill", "--format", "excellon"]):
        subprocess.run(["kicad-cli", "pcb", "export", *args,
                        "-o", str(out) + "/", str(board)],
                       check=True, timeout=60, stdout=sys.stderr)
    paths = sorted(out.iterdir())
    if any(not p.is_file() or p.is_symlink() or not 0 < p.stat().st_size <= 32 * 1024 * 1024
           for p in paths):
        raise ValueError("Invalid plot output")
    layers = audit_plot_files(paths, mask_paste=mask_paste, silkscreen=silk)
    drills = audit_manual_via_drills(paths, vias)
    if any(sha(p) != request[k] for p, k in
           ((board, "boardSha256"), (rules, "rulesSha256"), (drc, "drcSha256"))):
        raise ValueError("Review source changed during plotting")
    return {"layers": layers, "drillParity": drills,
            "files": {p.name: sha(p) for p in paths}}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Internal usage: workspace_copper_plot.py TEMP_DIRECTORY")
    print(json.dumps(plot(Path(sys.argv[1]).resolve())))
