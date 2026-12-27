"""Detached shaped plated net, Gerber and drill parity; no fabrication approval.

The request must contain the validated source design and its fresh model
projection (including per-segment net identity), never expectations derived
from the plotted or serialized board.
"""
import json
from pathlib import Path
import sys

from .detached_net_audit import audit_detached_net_assignments
from .drill_audit import audit_classified_drills
from .shaped_plated_gerber_audit import audit_shaped_plated


def audit_shaped_review(request, paths):
    if not isinstance(request, dict) or set(request) != {"source", "model", "preview", "segmentNets"}:
        raise ValueError("Explicit shaped plated review request required")
    model, preview = request["model"], request["preview"]
    if (model["format"] != "pcbwb-detached-round-tht-board"
            or type(model["version"]) is not int or model["version"] not in (1, 2)):
        raise ValueError("Unsupported detached design")
    four = model["version"] == 2
    board = model["board"]
    if (four and board.get("copperLayerCount") != 4) or (not four and "copperLayerCount" in board):
        raise ValueError("Invalid shaped plated stack")
    preview = {**preview, "vias": preview.get("vias", [])}
    if preview.get("ratlines") != []:
        raise ValueError("Shaped review requires fully routed model")
    nets = audit_detached_net_assignments(request["source"], model, preview,
                                          request["segmentNets"], allow_mixed=True,
                                          allow_shaped_plated=True)
    components = [{k: p[k] for k in ("ref", "pin", "x", "y", "drill")}
                  for p in preview["pads"] if "drill" in p]
    vias = preview["vias"]
    if not components:
        raise ValueError("Expected plated component holes")
    drills = audit_classified_drills(paths, components, vias,
                                     hole_class="mixed" if vias else "component-only",
                                     copper_layers=4 if four else 2)
    gerber = audit_shaped_plated(preview, [p for p in paths if p.suffix.lower() != ".drl"],
                                 {k: board[k] for k in ("width", "height")}, four_layer=four)
    return {"format": "pcbwb-shaped-plated-parity", "version": 1, "nets": nets,
            "drills": drills, "gerber": gerber, "independentDrcExecuted": False,
            "orderReady": False}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 -m scripts.shaped_plated_review_audit PLOT_DIRECTORY < request.json")
    data = sys.stdin.read(8*1024*1024 + 1)
    if len(data) > 8*1024*1024:
        raise ValueError("Shaped review request exceeds size limit")
    print(json.dumps(audit_shaped_review(json.loads(data), list(Path(sys.argv[1]).iterdir()))))
