"""Detached, review-only outer copper parity for native four-layer SMD boards."""
import json
from pathlib import Path
import re
import sys

from .inner_copper_audit import expected_copper, parse_inner
from .top_copper_audit import expected_smd_pads

TAGS = {"F.Cu": "Copper,L1,Top", "B.Cu": "Copper,L4,Bot"}


def audit_outer_copper(board, plots):
    """Require both outer plots and compare exact track, via and pad multisets."""
    layer_header = '(layers (0 "F.Cu" signal) (1 "In1.Cu" signal) (2 "In2.Cu" signal) (31 "B.Cu" signal)'
    if sum(line.strip().startswith(layer_header) for line in board.splitlines()) != 1:
        raise ValueError("Explicit native four-layer board required")
    if set(plots) != set(TAGS):
        raise ValueError("Both outer copper layers required")
    pads = expected_smd_pads(board, detached_outer=True)
    tracks, vias = expected_copper(board, tuple(TAGS), detached_outer=True)
    report = {}
    for layer, tag in TAGS.items():
        gerber = plots[layer]
        tags = re.findall(r"TF\.FileFunction,([^*]+)\*", gerber)
        if len(tags) != 1 or not re.fullmatch(re.escape(tag) + r"(?:,[^*]*)?", tags[0]):
            raise ValueError("Unexpected outer copper file function: " + layer)
        actual_tracks, flashes = parse_inner(gerber, allow_rect=True,
                                              allow_roundrect=True, allow_oval=True)
        if actual_tracks != tracks[layer] or flashes != vias + pads[layer]:
            raise ValueError("Outer copper geometry mismatch: " + layer)
        report[layer] = {"tracks": sum(actual_tracks.values()),
                         "viaFlashes": sum(vias.values()),
                         "padFlashes": sum(pads[layer].values())}
    return {"layers": report, "scope": "detached outer copper parity only",
            "orderReady": False}


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("Usage: python3 -m scripts.detached_outer_copper_audit BOARD F.Cu_GERBER B.Cu_GERBER")
    paths = [Path(p) for p in sys.argv[1:]]
    if any(not p.is_file() or p.is_symlink() or not 0 < p.stat().st_size <= 32*1024*1024 for p in paths):
        sys.exit("Invalid detached copper audit input")
    board = paths[0].read_text(encoding="utf8")
    print(json.dumps(audit_outer_copper(board, {layer: p.read_text(encoding="ascii")
                                               for layer, p in zip(TAGS, paths[1:])})))
