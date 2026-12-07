"""Detached four-layer copper/mask/paste and through-via drill review."""
import argparse
from collections import Counter
from decimal import Decimal
import json
from pathlib import Path
import re

from .detached_outer_stack_audit import LAYERS, audit_outer_stack
from .inner_copper_audit import INNER, VIA, expected_inner, parse_inner
from .drill_audit import micron, parse_via_drills
from .zone_gerber_audit import audit_zone_layer, COPPER_TAGS
from .front_paste_audit import audit_side_paste
from .solder_mask_audit import audit_mask

ALL_LAYERS = LAYERS + INNER


def audit_full_stack(board, plots, drill, *, via_policy, filled_board=None):
    """Require eight plots and exact via holes; never approve an order.

    The serialized board is the geometry reference, not a source model
    equivalence check. Outline, silk, ERC/DRC and assembly are separate.
    """
    if set(plots) != set(ALL_LAYERS):
        raise ValueError("Eight copper/mask/paste plots required")
    if filled_board is not None:
        if via_policy != "tented":
            raise ValueError("Explicit tented detached zone review required")
        copper = {layer: audit_zone_layer(board, filled_board, plots[layer], layer,
                                         detached_outer=True) for layer in COPPER_TAGS}
        if not sum(v["regions"] for v in copper.values()):
            raise ValueError("No filled copper regions")
        mask, paste = {}, {}
        for prefix, side in (("F", "Top"), ("B", "Bot")):
            layer = prefix + ".Mask"
            mask[layer] = audit_mask(board, plots[layer], side=side,
                                     via_policy=via_policy, detached_outer=True)
            layer = prefix + ".Paste"
            paste[layer] = audit_side_paste(board, plots[layer], side=side, detached_outer=True)
        outer = {"copper": {k: copper[k] for k in LAYERS[:2]}, "mask": mask, "paste": paste,
                 "zoneCopperParity": copper}
        inner = {k: copper[k] for k in INNER}
    else:
        outer = audit_outer_stack(board, {k: plots[k] for k in LAYERS}, via_policy=via_policy)
        tracks, vias = expected_inner(board)
        inner = {}
        for index, layer in enumerate(INNER, 2):
            tags = re.findall(r"TF\.FileFunction,([^*]+)\*", plots[layer])
            if len(tags) != 1 or not re.fullmatch(rf"Copper,L{index},Inr(?:,[^*]*)?", tags[0]):
                raise ValueError("Wrong inner copper plot: " + layer)
            strokes, flashes = parse_inner(plots[layer])
            if strokes != tracks[layer] or flashes != vias:
                raise ValueError("Inner copper geometry mismatch: " + layer)
            inner[layer] = {"tracks": sum(strokes.values()), "viaFlashes": sum(flashes.values())}
    holes = Counter()
    for line in board.splitlines():
        if line.strip().startswith("(via "):
            match = VIA.fullmatch(line.strip())
            if not match:
                raise ValueError("Unsupported reference via")
            x, y, _, diameter = map(Decimal, match.groups())
            holes[(micron(x), micron(-y), micron(diameter))] += 1
    if drill is None and holes:
        raise ValueError("Missing plated via drill file")
    actual = Counter() if drill is None else parse_via_drills(drill, copper_layers=4)
    if actual != holes:
        raise ValueError("Plated via drill geometry mismatch")
    return {**outer, "innerCopper": inner, "drill": {
        "platedViaHoles": sum(actual.values()), "fileSupplied": drill is not None,
        "resolutionMm": 0.001}, "scope": ("detached filled copper contours, eight plots and via drill geometry only"
            if filled_board is not None else "detached eight plot and via drill geometry only"),
        "orderReady": False}


def read_input(path, encoding):
    if not path.is_file() or path.is_symlink() or not 0 < path.stat().st_size <= 32*1024*1024:
        raise ValueError("Invalid detached full stack input")
    return path.read_text(encoding=encoding)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("board", type=Path)
    for layer in ALL_LAYERS:
        parser.add_argument(layer.replace(".", "_"), type=Path)
    parser.add_argument("--drill", type=Path)
    parser.add_argument("--via-policy", choices=("tented", "open"), required=True)
    args = parser.parse_args()
    print(json.dumps(audit_full_stack(read_input(args.board, "utf8"),
        {k: read_input(getattr(args, k.replace(".", "_")), "ascii") for k in ALL_LAYERS},
        None if args.drill is None else read_input(args.drill, "ascii"),
        via_policy=args.via_policy)))
