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


def expected_copper(board, layers, *, detached_outer=False):
    # Opt-in only: caller must independently validate both sides of every SMD footprint.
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
        elif not detached_outer and "B.Cu" in layers and line.startswith('(footprint '):
            if '(layer "F.Cu")' not in line or '(attr smd)' not in line:
                raise ValueError("Bottom audit supports top SMD footprints only")
        elif not detached_outer and "B.Cu" in layers and line.startswith('(pad '):
            if not re.match(r'^\(pad "(?:[^"\\]|\\.)*" smd ', line) or '(layers "F.Cu" "F.Paste" "F.Mask")' not in line:
                raise ValueError("Unsupported pad in bottom copper audit")
        elif "B.Cu" in layers and line.startswith(('(gr_', '(fp_')) and '(layer "B.Cu")' in line:
            raise ValueError("Unsupported bottom copper graphic")
        elif line.startswith(('(zone ', '(arc ', '(gr_poly ', '(gr_arc ')):
            raise ValueError("Unsupported reference copper geometry")
    return tracks, flashes


def expected_inner(board):
    return expected_copper(board, INNER)


def roundrect_aperture(values):
    """Canonical axis-aligned rounded rectangle from ordered corner centers."""
    if len(values) not in (9, 10) or (len(values) == 10 and values[-1] != 0):
        raise ValueError("Unsupported RoundRect parameters")
    radius = values[0]
    points = list(zip(values[1:9:2], values[2:9:2]))
    hx, hy = max(abs(x) for x, y in points), max(abs(y) for x, y in points)
    if radius <= 0 or hx <= 0 or hy <= 0 or set(points) != {
            (x, y) for x in (-hx, hx) for y in (-hy, hy)}:
        raise ValueError("Unsupported RoundRect corner geometry")
    if any((a[0] == b[0]) == (a[1] == b[1])
           for a, b in zip(points, points[1:] + points[:1])):
        raise ValueError("Unordered RoundRect corners")
    return ("roundrect", 2*(hx+radius), 2*(hy+radius), radius)


def roundrect_primitives():
    # Positive union: central polygon, corner disks, edge strokes.
    corners = [(i, i+1) for i in range(2, 10, 2)]
    points = [f"$" + str(n) for pair in corners for n in pair]
    return (["4,1,4," + ",".join(points + points[:2]) + ",0"]
            + [f"1,1,$1+$1,${x},${y}" for x, y in corners]
            + [f"20,1,$1+$1,${x},${y},${u},${v},0"
               for (x,y),(u,v) in zip(corners,corners[1:]+corners[:1])])



def region_contour(points):
    """Exact cyclic contour key, invariant only to start vertex and direction."""
    compact = []
    for p in points:
        if not compact or p != compact[-1]:
            compact.append(p)
    if len(compact) > 1 and compact[0] == compact[-1]:
        compact.pop()
    if not 3 <= len(compact) <= 200000 or len(set(compact)) < 3:
        raise ValueError("Invalid Gerber region contour")
    if not sum(x*v-y*u for (x,y),(u,v) in zip(compact,compact[1:]+compact[:1])):
        raise ValueError("Zero area Gerber region contour")

    def least_rotation(seq):
        # Booth's algorithm: linear time even with repeated cut-in vertices.
        n = len(seq)
        doubled = seq + seq
        i, j, k = 0, 1, 0
        while i < n and j < n and k < n:
            a, b = doubled[i+k], doubled[j+k]
            if a == b:
                k += 1
                continue
            if a > b:
                i += k + 1
                if i == j:
                    i += 1
            else:
                j += k + 1
                if i == j:
                    j += 1
            k = 0
        start = min(i, j)
        return tuple(doubled[start:start+n])

    return min(least_rotation(compact), least_rotation(compact[::-1]))

def parse_inner(text, *, allow_rect=False, allow_roundrect=False, allow_oval=False, regions=None):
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
    macro = None
    region = None
    roundrect_defined = False
    for line in lines:
        if macro is not None:
            closing = line.endswith('%')
            entry = line[:-1] if closing else line
            if entry:
                if not re.fullmatch(r'[^%*]+\*', entry):
                    raise ValueError("Invalid RoundRect macro syntax")
                if not entry.startswith('0 '):
                    macro.append(entry[:-1])
                if len(macro) > 9:
                    raise ValueError("Unsupported RoundRect macro")
            if closing:
                if macro != roundrect_primitives():
                    raise ValueError("Unexpected RoundRect macro primitives")
                macro = None
                roundrect_defined = True
            continue
        if line == '%AMRoundRect*' and allow_roundrect and not started and not roundrect_defined:
            macro = []
            continue
        if region is not None:
            if line == 'G01*':
                linear = True
                continue
            if line == 'G37*':
                if len(region) < 4 or region[0] != region[-1]:
                    raise ValueError("Unclosed Gerber region")
                regions[region_contour(region)] += 1
                region = None
                position = None
                continue
            m = re.fullmatch(r'(G01)?X(-?\d+)Y(-?\d+)D0([12])\*', line)
            if (not m or any(len(n.lstrip('-')) > digits for n in m.groups()[1:3])
                    or (m[4] == '2') != (not region)
                    or len(region) >= 200001):
                raise ValueError("Unsupported Gerber region command: " + line[:80])
            if m[1]:
                linear = True
            if m[4] == '1' and not linear:
                raise ValueError("Nonlinear Gerber region")
            region.append((Decimal(m[2])/scale, Decimal(m[3])/scale))
            continue
        if line == 'G36*' and regions is not None:
            region = []
            started = True
            continue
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
        m = re.fullmatch(r'%ADD(\d+)O,(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)\*%', line)
        if allow_oval and m:
            w, h = Decimal(m[2]), Decimal(m[3])
            if started or int(m[1]) < 10 or m[1] in apertures or min(w, h) <= 0 or w == h:
                raise ValueError("Invalid obround aperture")
            apertures[m[1]] = ("oval", w, h)
            continue
        m = re.fullmatch(r'%ADD(\d+)RoundRect,(' + NUM + r'(?:X' + NUM + r'){8,9})\*%', line)
        if allow_roundrect and m:
            if not roundrect_defined or started or int(m[1]) < 10 or m[1] in apertures:
                raise ValueError("Invalid RoundRect aperture")
            apertures[m[1]] = roundrect_aperture(list(map(Decimal, m[2].split('X'))))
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
    if region is not None:
        raise ValueError("Unclosed Gerber region")
    if macro is not None:
        raise ValueError("Unclosed RoundRect macro")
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
