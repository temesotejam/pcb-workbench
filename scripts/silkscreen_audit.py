"""Independent Gerber legend stroke parity for native reference boards only."""
from collections import Counter
from decimal import Decimal
import argparse
import json
from pathlib import Path
import re

from .inner_copper_audit import NUM, edge, parse_inner

LINE = re.compile(rf'^\(gr_line \(start ({NUM}) ({NUM})\) \(end ({NUM}) ({NUM})\) \(stroke \(width ({NUM})\) \(type default\)\) \(layer "(F\.SilkS|B\.SilkS)"\) \(uuid "[0-9a-f-]+"\)\)$')
HIDDEN = re.compile(r'^\(fp_text (?:reference|value) "(?:[^"\\]|\\.)*" \(at 0 0\) \(layer "F\.SilkS"\) hide \(effects \(font \(size 1 1\) \(thickness 0\.15\)\)\) \(uuid "[0-9a-f-]+"\)\)$')
HIDDEN_BOTTOM = re.compile(r'^\(fp_text (?:reference|value) "(?:[^"\\]|\\.)*" \(at 0 0\) \(layer "B\.SilkS"\) hide \(effects \(font \(size 1 1\) \(thickness 0\.15\)\) \(justify mirror\)\) \(uuid "[0-9a-f-]+"\)\)$')
# The reference serializer explicitly supplies KiCad's mandatory empty
# metadata fields with stable UUIDs. Only this exact hidden, non-plotting
# form is supported; visible, nonempty or arbitrary properties still fail.
HIDDEN_METADATA = re.compile(r'^\(property "(?:Datasheet|Description)" "" \(at 0 0\) \(layer "F\.SilkS"\) hide \(effects \(font \(size 1 1\) \(thickness 0\.15\)\)\) \(uuid "[0-9a-f-]+"\)\)"Top": "F.SilkS", "Bot": "B.SilkS"}


def expected_silk(board, *, detached_outer=False):
    if not board.startswith('(kicad_pcb (version 20240108) (generator pcbwb_reference_review)'):
        raise ValueError("Expected native reference board")
    result = {layer: Counter() for layer in SIDES.values()}
    for line in map(str.strip, board.splitlines()):
        if not any('"' + layer + '"' in line for layer in result):
            continue
        if (line.startswith('(layers (0 "F.Cu" ') or HIDDEN.fullmatch(line)
                or HIDDEN_METADATA.fullmatch(line)
                or (detached_outer and (HIDDEN_BOTTOM.fullmatch(line)
                                        or HIDDEN_METADATA_BOTTOM.fullmatch(line)))):
            continue
        match = LINE.fullmatch(line)
        if not match:
            raise ValueError("Unsupported native silk geometry")
        x, y, u, v, width = map(Decimal, match.groups()[:5])
        result[match[6]][edge((x, -y), (u, -v), width)] += 1
    return result


def audit_silkscreen(board, gerber, *, side, detached_outer=False):
    if side not in SIDES:
        raise ValueError("Explicit silk side required")
    lines = [line.strip() for line in gerber.splitlines() if line.strip()]
    for attr, value in (("FileFunction", "Legend," + side), ("FilePolarity", "Positive")):
        matches = [i for i, line in enumerate(lines) if "TF." + attr + "," in line]
        accepted = {"%TF." + attr + "," + value + "*%",
                    "G04 #@! TF." + attr + "," + value + "*"}
        if len(matches) != 1 or lines[matches[0]] not in accepted:
            raise ValueError("Unexpected silk " + attr)
        if matches[0] >= next((i for i, line in enumerate(lines)
                               if line.startswith(("%ADD", "%AM", "D", "X", "G01X"))), len(lines)):
            raise ValueError("Late silk metadata")
    expected = expected_silk(board, detached_outer=detached_outer)[SIDES[side]]
    strokes, flashes = parse_inner(gerber)
    if strokes != expected or flashes:
        raise ValueError("Silkscreen stroke geometry mismatch: " + side)
    return {"side": side, "strokes": sum(strokes.values()),
            "silkQualified": False, "orderReady": False}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("board", type=Path)
    parser.add_argument("gerber", type=Path)
    parser.add_argument("--side", choices=tuple(SIDES), required=True)
    args = parser.parse_args()
    print(json.dumps(audit_silkscreen(args.board.read_text(encoding="utf8"),
                                     args.gerber.read_text(encoding="ascii"), side=args.side)))
)
HIDDEN_METADATA_BOTTOM = re.compile(r'^\(property "(?:Datasheet|Description)" "" \(at 0 0\) \(layer "B\.SilkS"\) hide \(effects \(font \(size 1 1\) \(thickness 0\.15\)\) \(justify mirror\)\) \(uuid "[0-9a-f-]+"\)\)"Top": "F.SilkS", "Bot": "B.SilkS"}


def expected_silk(board, *, detached_outer=False):
    if not board.startswith('(kicad_pcb (version 20240108) (generator pcbwb_reference_review)'):
        raise ValueError("Expected native reference board")
    result = {layer: Counter() for layer in SIDES.values()}
    for line in map(str.strip, board.splitlines()):
        if not any('"' + layer + '"' in line for layer in result):
            continue
        if line.startswith('(layers (0 "F.Cu" ') or HIDDEN.fullmatch(line) or (detached_outer and HIDDEN_BOTTOM.fullmatch(line)):
            continue
        match = LINE.fullmatch(line)
        if not match:
            raise ValueError("Unsupported native silk geometry")
        x, y, u, v, width = map(Decimal, match.groups()[:5])
        result[match[6]][edge((x, -y), (u, -v), width)] += 1
    return result


def audit_silkscreen(board, gerber, *, side, detached_outer=False):
    if side not in SIDES:
        raise ValueError("Explicit silk side required")
    lines = [line.strip() for line in gerber.splitlines() if line.strip()]
    for attr, value in (("FileFunction", "Legend," + side), ("FilePolarity", "Positive")):
        matches = [i for i, line in enumerate(lines) if "TF." + attr + "," in line]
        accepted = {"%TF." + attr + "," + value + "*%",
                    "G04 #@! TF." + attr + "," + value + "*"}
        if len(matches) != 1 or lines[matches[0]] not in accepted:
            raise ValueError("Unexpected silk " + attr)
        if matches[0] >= next((i for i, line in enumerate(lines)
                               if line.startswith(("%ADD", "%AM", "D", "X", "G01X"))), len(lines)):
            raise ValueError("Late silk metadata")
    expected = expected_silk(board, detached_outer=detached_outer)[SIDES[side]]
    strokes, flashes = parse_inner(gerber)
    if strokes != expected or flashes:
        raise ValueError("Silkscreen stroke geometry mismatch: " + side)
    return {"side": side, "strokes": sum(strokes.values()),
            "silkQualified": False, "orderReady": False}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("board", type=Path)
    parser.add_argument("gerber", type=Path)
    parser.add_argument("--side", choices=tuple(SIDES), required=True)
    args = parser.parse_args()
    print(json.dumps(audit_silkscreen(args.board.read_text(encoding="utf8"),
                                     args.gerber.read_text(encoding="ascii"), side=args.side)))
)
SIDES = {"Top": "F.SilkS", "Bot": "B.SilkS"}


def expected_silk(board, *, detached_outer=False):
    if not board.startswith('(kicad_pcb (version 20240108) (generator pcbwb_reference_review)'):
        raise ValueError("Expected native reference board")
    result = {layer: Counter() for layer in SIDES.values()}
    for line in map(str.strip, board.splitlines()):
        if not any('"' + layer + '"' in line for layer in result):
            continue
        if line.startswith('(layers (0 "F.Cu" ') or HIDDEN.fullmatch(line) or (detached_outer and HIDDEN_BOTTOM.fullmatch(line)):
            continue
        match = LINE.fullmatch(line)
        if not match:
            raise ValueError("Unsupported native silk geometry")
        x, y, u, v, width = map(Decimal, match.groups()[:5])
        result[match[6]][edge((x, -y), (u, -v), width)] += 1
    return result


def audit_silkscreen(board, gerber, *, side, detached_outer=False):
    if side not in SIDES:
        raise ValueError("Explicit silk side required")
    lines = [line.strip() for line in gerber.splitlines() if line.strip()]
    for attr, value in (("FileFunction", "Legend," + side), ("FilePolarity", "Positive")):
        matches = [i for i, line in enumerate(lines) if "TF." + attr + "," in line]
        accepted = {"%TF." + attr + "," + value + "*%",
                    "G04 #@! TF." + attr + "," + value + "*"}
        if len(matches) != 1 or lines[matches[0]] not in accepted:
            raise ValueError("Unexpected silk " + attr)
        if matches[0] >= next((i for i, line in enumerate(lines)
                               if line.startswith(("%ADD", "%AM", "D", "X", "G01X"))), len(lines)):
            raise ValueError("Late silk metadata")
    expected = expected_silk(board, detached_outer=detached_outer)[SIDES[side]]
    strokes, flashes = parse_inner(gerber)
    if strokes != expected or flashes:
        raise ValueError("Silkscreen stroke geometry mismatch: " + side)
    return {"side": side, "strokes": sum(strokes.values()),
            "silkQualified": False, "orderReady": False}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("board", type=Path)
    parser.add_argument("gerber", type=Path)
    parser.add_argument("--side", choices=tuple(SIDES), required=True)
    args = parser.parse_args()
    print(json.dumps(audit_silkscreen(args.board.read_text(encoding="utf8"),
                                     args.gerber.read_text(encoding="ascii"), side=args.side)))
