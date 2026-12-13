"""Exact rectangular Edge.Cuts parity for the native four-layer reference subset."""
from collections import Counter
from decimal import Decimal
import re

from .inner_copper_audit import NUM, edge, parse_inner

RECT = re.compile(rf'^\(gr_rect \(start ({NUM}) ({NUM})\) \(end ({NUM}) ({NUM})\) \(stroke \(width ({NUM})\) \(type default\)\) \(fill none\) \(layer "Edge.Cuts"\) \(uuid "[0-9a-f-]+"\)\)$')


def audit_rectangular_outline(board, gerber):
    # The native serializer emits one axis-aligned, closed rectangle only.
    lines = [line.strip() for line in board.splitlines()
             if '(layer "Edge.Cuts")' in line]
    match = RECT.fullmatch(lines[0]) if len(lines) == 1 else None
    if not match:
        raise ValueError("Unsupported reference board outline")
    return audit_outline_bounds(*map(Decimal, match.groups()), gerber)


def audit_outline_bounds(x1, y1, x2, y2, width, gerber):
    """Compare four exact strokes against independently supplied PCB bounds."""
    if not (x1 < x2 and y1 < y2 and width > 0):
        raise ValueError("Invalid reference board outline")
    corners = [(x1, -y1), (x2, -y1), (x2, -y2), (x1, -y2)]
    expected = Counter(edge(a, b, width) for a, b in zip(corners, corners[1:] + corners[:1]))
    strokes, flashes = parse_inner(gerber)
    if strokes != expected or flashes:
        raise ValueError("Gerber board outline geometry mismatch")
    return {"segments": 4, "widthMm": str(x2 - x1), "heightMm": str(y2 - y1)}
