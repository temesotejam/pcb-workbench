"""Exact straight-track and round via flash parity for native inner and pad-free bottom copper."""
from collections import Counter
from decimal import Decimal
import re

INNER = ("In1.Cu", "In2.Cu")
NUM = r"-?\d+(?:\.\d+)?"
SEG = re.compile(rf'^\(segment \(start ({NUM}) ({NUM})\) \(end ({NUM}) ({NUM})\) \(width ({NUM})\) \(layer "(F\.Cu|In1\.Cu|In2\.Cu|B\.Cu)"\) \(net \d+\) \(uuid "[0-9a-f-]+"\)\)$')
VIA = re.compile(rf'^\(via \(at ({NUM}) ({NUM})\) \(size ({NUM})\) \(drill ({NUM})\) \(layers "F\.Cu" "B\.Cu"\) \(net \d+\) \(uuid "[0-9a-f-]+"\)\)$')


def edge(a, b, width):
    if a == b or width <= 0:
        raise ValueError("Invalid copper stroke")
    return (*sorted((a, b)), width)


def expected_copper(board, layers):
    if not board.startswith('(kicad_pcb (version 20240108) (generator pcbwb_reference_review)'):
        raise ValueError("Expected native reference board")
    tracks = {k: Counter() for k in layers}
    flashes = Counter()
    for line in board.splitlines():
        line = line.strip()
        if line.startswith('(segment '):
            m = SEG.fullmatch(line)
            if not m:
                raise ValueError("Unsupported reference segment")
            x, y, u, v, width = map(Decimal, m.groups()[:5])
            layer = m[6]
            if layer in tracks:
                tracks[layer][edge((x, -y), (u, -v), width)] += 1
        elif line.startswith('(via '):
            m = VIA.fullmatch(line)
            if not m:
                raise ValueError("Unsupported reference via")
            x, y, size, drill = map(Decimal, m.groups())
            if not size > drill > 0:
                raise ValueError("Invalid reference via")
            flashes[((x, -y), size)] += 1
        elif "B.Cu" in layers and line.startswith('(footprint '):
            if '(layer "F.Cu")' not in line or '(attr smd)' not in line:
                raise ValueError("Bottom audit supports top SMD footprints only")
        elif "B.Cu" in layers and line.startswith('(pad '):
            if not re.match(r'^\(pad "(?:[^"\\]|\\.)*" smd ', line) or '(layers "F.Cu" "F.Paste" "F.Mask")' not in line:
                raise ValueError("Unsupported pad in bottom copper audit")
        elif "B.Cu" in layers and line.startswith(('(gr_', '(fp_')) and '(layer "B.Cu")' in line:
            raise ValueError("Unsupported bottom copper graphic")
        elif line.startswith(('(zone ', '(arc ', '(gr_poly ', '(gr_arc ')):
            raise ValueError("Unsupported reference copper geometry")
    return tracks, flashes


def expected_inner(board):
    return expected_copper(board, INNER)


def parse_inner(text, *, allow_rect=False):
    lines = [s.strip() for s in text.splitlines() if s.strip()]
    formats = [re.fullmatch(r'%FSLAX([1-6])([3-6])Y\1\2\*%', s) for s in lines]
    formats = [m for m in formats if m]
    if (len(formats) != 1 or lines.count('%MOMM*%') != 1 or lines.count('%LPD*%') != 1
            or not lines or lines[-1] != 'M02*'):
        raise ValueError("Unsupported inner Gerber header")
    fmt = formats[0]
    digits = int(fmt[1]) + int(fmt[2])
    scale = Decimal(10) ** int(fmt[2])
    apertures, tracks, flashes = {}, Counter(), Counter()
    position = aperture = None
    linear = started = False
    for line in lines:
        if line == 'M02*':
            if line != lines[-1] or lines.count(line) != 1:
                raise ValueError("Invalid inner Gerber terminator")
            continue
        if 'TF.FilePolarity,' in line and 'TF.FilePolarity,Positive*' not in line:
            raise ValueError("Unsupported inner Gerber polarity")
        if line in (fmt[0], '%MOMM*%', '%LPD*%'):
            if started:
                raise ValueError("Late inner Gerber header")
            continue
        if re.fullmatch(r'G04[^*]*\*', line) or re.fullmatch(r'%(?:TF|TA|TO|TD)[^%*]*\*%', line):
            continue
        if line == 'G01*':
            linear = True
            continue
        m = re.fullmatch(r'%ADD(\d+)C,(\d+(?:\.\d+)?)\*%', line)
        if m:
            if started or int(m[1]) < 10 or m[1] in apertures or Decimal(m[2]) <= 0:
                raise ValueError("Invalid circular aperture")
            apertures[m[1]] = Decimal(m[2])
            continue
        m = re.fullmatch(r'%ADD(\d+)R,(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)\*%', line)
        if allow_rect and m:
            size = (Decimal(m[2]), Decimal(m[3]))
            if started or int(m[1]) < 10 or m[1] in apertures or min(size) <= 0:
                raise ValueError("Invalid rectangular aperture")
            apertures[m[1]] = size
            continue
        m = re.fullmatch(r'D(\d+)\*', line)
        if m and m[1] in apertures:
            aperture = apertures[m[1]]
            started = True
            continue
        m = re.fullmatch(r'(G01)?X(-?\d+)Y(-?\d+)D0([123])\*', line)
        if not m or aperture is None or any(len(n.lstrip('-')) > digits for n in m.groups()[1:3]):
            raise ValueError("Unsupported inner Gerber command: " + line[:80])
        if m[1]:
            linear = True
        next_pos = (Decimal(m[2])/scale, Decimal(m[3])/scale)
        if m[4] == '1':
            if not linear or position is None or not isinstance(aperture, Decimal):
                raise ValueError("Missing linear stroke start or non-circular stroke")
            tracks[edge(position, next_pos, aperture)] += 1
        elif m[4] == '3':
            flashes[(next_pos, aperture)] += 1
        position = next_pos
    return tracks, flashes


def audit_inner_copper(board, plot, layers):
    tracks, flashes = expected_inner(board)
    report = {}
    for layer in INNER:
        actual_tracks, actual_flashes = parse_inner((plot / layers[layer]['file']).read_text(encoding='ascii'))
        if actual_tracks != tracks[layer] or actual_flashes != flashes:
            raise ValueError("Inner copper geometry mismatch: " + layer)
        report[layer] = {'tracks': sum(actual_tracks.values()), 'viaFlashes': sum(actual_flashes.values())}
    return report


def audit_bottom_copper(board, plot, layers):
    """Compare all bottom strokes and via flashes; bottom pads are unsupported."""
    tracks, flashes = expected_copper(board, ("B.Cu",))
    actual_tracks, actual_flashes = parse_inner((plot / layers["B.Cu"]["file"]).read_text(encoding="ascii"))
    if actual_tracks != tracks["B.Cu"] or actual_flashes != flashes:
        raise ValueError("Bottom copper geometry mismatch")
    return {"tracks": sum(actual_tracks.values()), "viaFlashes": sum(actual_flashes.values())}
