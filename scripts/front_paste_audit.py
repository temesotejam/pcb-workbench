"""Exact zero-margin front paste flash audit for native reference boards.

This is a geometry-only review, not stencil/process qualification.
"""
import json
from pathlib import Path
import re
import sys

from .inner_copper_audit import parse_inner
from .top_copper_audit import expected_top, expected_smd_pads


def audit_front_paste(board, gerber):
    return audit_side_paste(board, gerber, side="Top")


def audit_side_paste(board, gerber, *, side, detached_outer=False):
    if side not in ("Top", "Bot") or (side == "Bot" and not detached_outer):
        raise ValueError("Unsupported paste side")
    # The native serializer emits this setup and no explicit paste margins.
    # Do not silently use copper dimensions if a margin override is present.
    setups = [line.strip() for line in board.splitlines()
              if line.strip().startswith('(setup')]
    if setups != ['(setup (pad_to_mask_clearance 0))'] or re.search(
            r'\((?:solder_paste_margin(?:_ratio)?|pad_to_paste_clearance(?:_ratio)?|paste_margin(?:_ratio)?)\b', board):
        raise ValueError("Unsupported paste margin or board setup")
    for line in map(str.strip, board.splitlines()):
        if line.startswith(('(gr_', '(fp_')) and any(layer in line for layer in ('"F.Paste"', '"B.Paste"') if detached_outer or layer == '"F.Paste"'):
            raise ValueError("Unsupported front paste graphic")
    if re.findall(r'TF\.FileFunction,([^*]+)\*', gerber) != ['Paste,' + side]:
        raise ValueError("Expected front paste Gerber function")
    # Same pad positions/apertures as copper at zero expansion, but neither
    # vias nor traces belong in the stencil. Preserve duplicate counts.
    if detached_outer:
        by_layer = expected_smd_pads(board, detached_outer=True)
        if not any(by_layer.values()):
            raise ValueError("No supported SMD pads")
        pads = by_layer["F.Cu" if side == "Top" else "B.Cu"]
    else:
        _, _, pads = expected_top(board)
    if not pads and not detached_outer:
        raise ValueError("No supported front paste pads")
    strokes, flashes = parse_inner(gerber, allow_rect=True,
                                   allow_roundrect=True, allow_oval=True)
    if strokes or flashes != pads:
        raise ValueError("Front paste geometry mismatch")
    return {"padFlashes": sum(pads.values()), "pasteExpansionMm": 0,
            "stencilQualified": False, "orderReady": False}


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit("Usage: python3 -m scripts.front_paste_audit BOARD.kicad_pcb FRONT.gtp")
    print(json.dumps(audit_front_paste(Path(sys.argv[1]).read_text(encoding="utf8"),
                                       Path(sys.argv[2]).read_text(encoding="ascii"))))
