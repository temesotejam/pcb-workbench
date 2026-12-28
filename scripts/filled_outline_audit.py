"""Detached rectangular Edge.Cuts parity before and after KiCad zone fill."""
from decimal import Decimal
from .detached_net_audit import number, scalar, xy
from .zone_fill import parse_board, children, one


def audit_filled_outline_parity(bare_source, filled_source, board):
    """Verify the source rectangle and exact saved rectangle; no artwork claim."""
    for source in (bare_source, filled_source):
        if not isinstance(source, str) or len(source.encode("utf-8")) > 32*1024*1024:
            raise ValueError("Invalid filled outline board size")
    if not isinstance(board, dict) or not {"width", "height"} <= board.keys():
        raise ValueError("Missing outline model dimensions")
    if any(type(board[k]) not in (int, float) for k in ("width", "height")):
        raise ValueError("Invalid outline model dimensions")
    width, height = (number(board[k]) for k in ("width", "height"))
    if not (5 <= width <= 100 and 5 <= height <= 100):
        raise ValueError("Invalid outline model dimensions")
    bare, filled = map(parse_board, (bare_source, filled_source))
    if children(bare, "zone") or not children(filled, "zone"):
        raise ValueError("Expected bare and filled zone boards")

    def edge_nodes(parent):
        return [node for node in parent if isinstance(node, list) and node and
                any("Edge.Cuts" in field[1:] for field in children(node, "layer"))]

    def rectangle(root):
        edges = edge_nodes(root)
        if len(edges) != 1 or edges[0][0] != "gr_rect":
            raise ValueError("Expected one rectangular Edge.Cuts outline")
        if any(edge_nodes(fp) for fp in children(root, "footprint")):
            raise ValueError("Unsupported footprint Edge.Cuts geometry")
        rect = edges[0]
        if scalar(rect, "layer") != "Edge.Cuts":
            raise ValueError("Invalid outline layer")
        fill = children(rect, "fill")
        if fill and scalar(rect, "fill") not in ("none", "no"):
            raise ValueError("Unsupported filled board outline")
        stroke = one(rect, "stroke")
        if number(scalar(stroke, "width")) != Decimal("0.05"):
            raise ValueError("Unexpected outline stroke width")
        a, b = xy(rect, "start"), xy(rect, "end")
        bounds = (min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1]))
        if bounds[0] == bounds[2] or bounds[1] == bounds[3]:
            raise ValueError("Degenerate board outline")
        return bounds

    before, after = rectangle(bare), rectangle(filled)
    expected = (100-width/2, 100-height/2, 100+width/2, 100+height/2)
    # Source serializer rounds half-grid corners to the 1 nm KiCad coordinate grid.
    if any(abs(a-b) > Decimal("0.000001") for a, b in zip(before, expected)):
        raise ValueError("Bare outline/model bounds mismatch")
    if before != after:
        raise ValueError("Post-fill outline geometry mismatch")
    return {"serializedOutlineParityVerified": True, "outlineCount": 1,
            "boundsMm": [float(v) for v in after], "orderReady": False}
