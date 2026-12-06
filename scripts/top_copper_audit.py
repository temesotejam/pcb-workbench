"""Exact top copper audit for cardinal rectangular, rounded, obround and circular SMD pads."""
from collections import Counter
from decimal import Decimal, ROUND_HALF_UP
import json
from pathlib import Path
import re
import sys

from .inner_copper_audit import NUM, expected_copper, parse_inner

Q = r'"(?:[^"\\]|\\.)*"'
UUID = r'\(uuid "[0-9a-f-]+"\)'
FP = re.compile(rf'^\(footprint {Q} \(layer "F.Cu"\) \(at ({NUM}) ({NUM})(?: ({NUM}))?\) {UUID} \(attr smd\)$')
PAD = re.compile(rf'^\(pad {Q} smd (circle|rect|roundrect|oval) \(at ({NUM}) ({NUM}) ({NUM})\) \(size ({NUM}) ({NUM})\) \(layers "F.Cu" "F.Paste" "F.Mask"\)(?: \(roundrect_rratio ({NUM})\))?(?: \(net \d+ {Q}\))? {UUID}\)$')


def cardinal(angle):
    angle = int(angle % 360) % 360 if angle % 90 == 0 else None
    if angle not in (0, 90, 180, 270):
        raise ValueError("Unsupported non-cardinal pad or footprint rotation")
    return angle


def expected_top(board):
    tracks, vias = expected_copper(board, ("F.Cu",))
    return tracks["F.Cu"], vias, expected_smd_pads(board)["F.Cu"]


def expected_smd_pads(board, *, detached_outer=False):
    """Read serialized local pad coordinates; bottom coordinates are already mirrored."""
    pads = {"F.Cu": Counter(), "B.Cu": Counter()}
    # Literal layer names in the detached audit, never regex wildcards.
    top_fp = re.compile(FP.pattern.replace("F.Cu", r"F\.Cu")) if detached_outer else FP
    top_pad = re.compile(PAD.pattern.replace("F.Cu", r"F\.Cu").replace("F.Paste", r"F\.Paste").replace("F.Mask", r"F\.Mask")) if detached_outer else PAD
    bottom_fp = re.compile(top_fp.pattern.replace("F\\.", "B\\."))
    bottom_pad = re.compile(top_pad.pattern.replace("F\\.", "B\\."))
    fp = None
    side = None
    for line in map(str.strip, board.splitlines()):
        if line.startswith('(footprint '):
            m = top_fp.fullmatch(line)
            side = "F.Cu"
            if not m and detached_outer:
                m = bottom_fp.fullmatch(line)
                side = "B.Cu"
            if not m or fp is not None:
                raise ValueError("Unsupported top footprint")
            fp = (Decimal(m[1]), Decimal(m[2]), cardinal(Decimal(m[3] or '0')))
        elif line == ')' and fp is not None:
            fp = None
        elif line.startswith('(pad '):
            m = (bottom_pad if side == "B.Cu" else top_pad).fullmatch(line)
            if not m or fp is None:
                raise ValueError("Unsupported top pad geometry")
            x, y, angle, w, h = map(Decimal, m.groups()[1:6])
            if (m[1] == 'roundrect') != (m[7] is not None):
                raise ValueError("Missing or unexpected rounded pad ratio")
            if w <= 0 or h <= 0:
                raise ValueError("Invalid pad dimensions")
            px, py, rotation = fp
            dx, dy = {0: (x,y), 90: (y,-x), 180: (-x,-y), 270: (-y,x)}[rotation]
            if m[1] == 'circle':
                if w != h:
                    raise ValueError("Invalid circular pad")
                aperture = w
            else:
                width, height = (h,w) if cardinal(angle) in (90,270) else (w,h)
                if m[1] == 'roundrect':
                    # KiCad stores pad size in integer nanometres; the Gerber
                    # plotter divides each size by two using integer division.
                    # PADSTACK::RoundRectRadius rounds size * ratio to an IU.
                    # Compare the exact resulting macro, not a tolerance band.
                    nm = Decimal('0.000001')
                    ratio = Decimal(m[7])
                    if not 0 < ratio < Decimal('0.5') or w % nm or h % nm:
                        raise ValueError("Unsupported rounded pad dimensions")
                    radius = ((min(w,h)/nm)*ratio).to_integral_value(rounding=ROUND_HALF_UP)*nm
                    hx = (width//(2*nm))*nm
                    hy = (height//(2*nm))*nm
                    if radius <= 0 or min(hx,hy)-radius < 10*nm:
                        raise ValueError("Unsupported degenerate rounded pad dimensions")
                    aperture = ("roundrect", 2*hx, 2*hy, radius)
                elif m[1] == 'oval':
                    nm = Decimal('0.000001')
                    if width == height or width % nm or height % nm:
                        raise ValueError("Unsupported obround pad dimensions")
                    aperture = ("oval", width, height)
                else:
                    aperture = (width, height)
            pads[side][((px+dx, -py-dy), aperture)] += 1
        elif line.startswith(('(gr_', '(fp_')) and ('(layer "F.Cu")' in line
                or (detached_outer and '(layer "B.Cu")' in line)):
            raise ValueError("Unsupported top copper graphic")
    if fp is not None:
        raise ValueError("Unclosed top footprint")
    return pads


def audit_top_copper(board, gerber):
    tracks, vias, pads = expected_top(board)
    actual_tracks, actual_flashes = parse_inner(gerber, allow_rect=True, allow_roundrect=True, allow_oval=True)
    if actual_tracks != tracks or actual_flashes != vias + pads:
        raise ValueError("Top copper geometry mismatch")
    return {'tracks': sum(tracks.values()), 'viaFlashes': sum(vias.values()),
            'padFlashes': sum(pads.values())}


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('Usage: python3 -m scripts.top_copper_audit BOARD.kicad_pcb TOP.gtl')
    print(json.dumps(audit_top_copper(Path(sys.argv[1]).read_text(encoding='utf8'),
                                     Path(sys.argv[2]).read_text(encoding='ascii'))))
