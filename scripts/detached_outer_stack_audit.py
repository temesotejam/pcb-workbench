"""Detached six-plot geometry review for native four-layer SMD boards."""
import argparse
import json
from pathlib import Path

from .detached_outer_copper_audit import audit_outer_copper
from .front_paste_audit import audit_side_paste
from .solder_mask_audit import audit_mask

LAYERS = ("F.Cu", "B.Cu", "F.Mask", "B.Mask", "F.Paste", "B.Paste")


def audit_outer_stack(board, plots, *, via_policy):
    """Compare both copper, mask and paste plots; no production approval."""
    if set(plots) != set(LAYERS) or via_policy not in ("tented", "open"):
        raise ValueError("Six outer plots and explicit via policy required")
    copper = audit_outer_copper(board, {layer: plots[layer] for layer in LAYERS[:2]})
    mask, paste = {}, {}
    for prefix, side in (("F", "Top"), ("B", "Bot")):
        layer = prefix + ".Mask"
        mask[layer] = audit_mask(board, plots[layer], side=side,
                                 via_policy=via_policy, detached_outer=True)
        layer = prefix + ".Paste"
        paste[layer] = audit_side_paste(board, plots[layer], side=side,
                                       detached_outer=True)
    return {"copper": copper["layers"], "mask": mask, "paste": paste,
            "scope": "detached six outer plot geometry only",
            "orderReady": False}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("board", type=Path)
    for layer in LAYERS:
        parser.add_argument(layer.replace(".", "_"), type=Path)
    parser.add_argument("--via-policy", choices=("tented", "open"), required=True)
    args = parser.parse_args()
    paths = [args.board] + [getattr(args, layer.replace(".", "_")) for layer in LAYERS]
    if any(not p.is_file() or p.is_symlink() or not 0 < p.stat().st_size <= 32*1024*1024 for p in paths):
        parser.error("Invalid detached outer stack input")
    print(json.dumps(audit_outer_stack(paths[0].read_text(encoding="utf8"),
        {layer: path.read_text(encoding="ascii") for layer, path in zip(LAYERS, paths[1:])},
        via_policy=args.via_policy)))
