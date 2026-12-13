"""Audit zero-margin solder mask openings for native top-SMD boards.

The caller must explicitly select the expected via policy. This compares
geometry, not the physical mask process or a qualified manufacturing profile.
"""
from collections import Counter
import argparse
import json
from pathlib import Path
import re

from .inner_copper_audit import expected_copper, parse_inner
from .top_copper_audit import expected_top, expected_smd_pads


def parse_mask_openings(gerber, *, side):
    """Parse negative X2 solder-mask artwork as positive aperture openings."""
    if side not in ("Top", "Bot"):
        raise ValueError("Unsupported solder mask side")
    # X2 FilePolarity describes material, not image polarity: dark flashes
    # in a negative soldermask image represent openings. Validate the exact
    # metadata before adapting it for the positive-image geometry parser.
    lines = gerber.splitlines()
    for attr, value in (("FileFunction", "Soldermask," + side),
                        ("FilePolarity", "Negative")):
        matches = [i for i, line in enumerate(lines) if "TF." + attr + "," in line]
        accepted = {"%TF." + attr + "," + value + "*%",
                    "G04 #@! TF." + attr + "," + value + "*"}
        if len(matches) != 1 or lines[matches[0]].strip() not in accepted:
            raise ValueError("Unexpected solder mask " + attr)
        if matches[0] >= next((i for i, line in enumerate(lines)
                               if line.strip().startswith(("%ADD", "%AM", "D", "X"))),
                              len(lines)):
            raise ValueError("Late solder mask metadata")
        if attr == "FilePolarity":
            lines[matches[0]] = lines[matches[0]].replace("Negative", "Positive")
    return parse_inner("\n".join(lines), allow_rect=True,
                                   allow_roundrect=True, allow_oval=True)


def audit_mask(board, gerber, *, side, via_policy, detached_outer=False):
    if side not in ("Top", "Bot") or via_policy not in ("tented", "open"):
        raise ValueError("Explicit mask side and via policy required")
    setups = [line.strip() for line in board.splitlines()
              if line.strip().startswith("(setup")]
    if setups != ["(setup (pad_to_mask_clearance 0))"] or re.search(
            r"\((?:solder_mask_margin|solder_mask_min_width|pad_to_mask_clearance|"
            r"mask_margin|tenting|tenting_front|tenting_back|solder_mask_expansion)\b",
            board.replace("(setup (pad_to_mask_clearance 0))", "", 1)):
        raise ValueError("Unsupported solder mask setup or override")
    for line in map(str.strip, board.splitlines()):
        if line.startswith(("(gr_", "(fp_")) and any(
                layer in line for layer in ('"F.Mask"', '"B.Mask"')):
            raise ValueError("Unsupported mask graphic")
    if detached_outer:
        by_layer = expected_smd_pads(board, detached_outer=True)
        if not any(by_layer.values()):
            raise ValueError("No supported SMD pads")
        _, vias = expected_copper(board, ("F.Cu", "B.Cu"), detached_outer=True)
        expected_pads = by_layer["F.Cu" if side == "Top" else "B.Cu"]
    else:
        _, vias, pads = expected_top(board)
        if not pads:
            raise ValueError("No supported top SMD pads")
        expected_pads = pads if side == "Top" else Counter()
    expected_vias = vias if via_policy == "open" else Counter()
    strokes, flashes = parse_mask_openings(gerber, side=side)
    if strokes or flashes != expected_pads + expected_vias:
        raise ValueError("Solder mask opening geometry mismatch: " + side)
    return {"side": side, "padOpenings": sum(expected_pads.values()),
            "viaOpenings": sum(expected_vias.values()), "viaPolicy": via_policy,
            "maskExpansionMm": 0, "maskQualified": False, "orderReady": False}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("board", type=Path)
    parser.add_argument("gerber", type=Path)
    parser.add_argument("--side", choices=("Top", "Bot"), required=True)
    parser.add_argument("--via-policy", choices=("tented", "open"), required=True)
    args = parser.parse_args()
    print(json.dumps(audit_mask(args.board.read_text(encoding="utf8"),
                                args.gerber.read_text(encoding="ascii"),
                                side=args.side, via_policy=args.via_policy)))
