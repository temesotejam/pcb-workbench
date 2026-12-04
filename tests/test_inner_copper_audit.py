from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from scripts.inner_copper_audit import audit_inner_copper, parse_inner, expected_inner, audit_bottom_copper

BOARD = '''(kicad_pcb (version 20240108) (generator pcbwb_reference_review)
(segment (start 98 102) (end 100 102) (width 0.25) (layer "In1.Cu") (net 1) (uuid "ab"))
(segment (start 100 102) (end 102 101) (width 0.25) (layer "In2.Cu") (net 1) (uuid "ac"))
(via (at 100 102) (size 0.8) (drill 0.4) (layers "F.Cu" "B.Cu") (net 1) (uuid "ad"))
)'''
HEADER = '''%FSLAX46Y46*%
%MOMM*%
%LPD*%
G01*
%ADD10C,0.250000*%
%ADD11C,0.800000*%
D11*
X100000000Y-102000000D03*
D10*
'''
ONE = HEADER + 'X98000000Y-102000000D02*\nX100000000Y-102000000D01*\nM02*\n'
TWO = HEADER + 'X100000000Y-102000000D02*\nX102000000Y-101000000D01*\nM02*\n'

class InnerCopperTest(unittest.TestCase):
    def audit(self, first=ONE, second=TWO, board=BOARD):
        with TemporaryDirectory() as d:
            p = Path(d)
            (p/'a.g1').write_text(first)
            (p/'b.g2').write_text(second)
            return audit_inner_copper(board, p, {'In1.Cu': {'file':'a.g1'}, 'In2.Cu': {'file':'b.g2'}})

    def test_exact(self):
        self.assertEqual(self.audit(), {k:{'tracks':1,'viaFlashes':1} for k in ('In1.Cu','In2.Cu')})

    def test_reverse_stroke(self):
        self.audit(HEADER+'X100000000Y-102000000D02*\nX98000000Y-102000000D01*\nM02*\n')

    def test_geometry_mismatch(self):
        for bad in (ONE.replace('X98000000','X98000001'), ONE.replace('0.250000','0.260000'),
                    ONE.replace('0.800000','0.900000'), ONE.replace('X100000000Y-102000000D03*\n',''),
                    ONE.replace('X100000000Y-102000000D01*\n',''), TWO,
                    ONE.replace('M02*','X98000000Y-102000000D01*\nM02*')):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.audit(bad)

    def test_unsupported_syntax(self):
        for bad in (ONE.replace('%LPD*%','%LPC*%'), ONE.replace('G01*','G02*'),
                    ONE.replace('D01*','D01*\nG36*'), ONE.replace('%MOMM*%','%MOIN*%'),
                    ONE.replace('M02*','M02*\nM02*'), ONE.replace('C,0.250000','R,0.25X0.25')):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                parse_inner(bad)

    def test_unsupported_board(self):
        with self.assertRaises(ValueError):
            expected_inner(BOARD.replace('(via ', '(via (blind) '))
        with self.assertRaises(ValueError):
            expected_inner(BOARD.replace('(segment ', '(zone ', 1))


class BottomCopperTest(unittest.TestCase):
    def audit(self, gerber=ONE, board=None):
        if board is None:
            board = BOARD.replace('"In1.Cu"', '"B.Cu"')
        with TemporaryDirectory() as d:
            p = Path(d)
            (p/'a.gbl').write_text(gerber)
            return audit_bottom_copper(board, p, {'B.Cu': {'file':'a.gbl'}})

    def test_bottom_track_and_via(self):
        self.assertEqual(self.audit(), {'tracks':1,'viaFlashes':1})

    def test_bottom_fail_closed(self):
        for bad in (ONE.replace('0.250000','0.260000'),
                    ONE.replace('X100000000Y-102000000D03*\n',''),
                    ONE.replace('M02*','X98000000Y-102000000D01*\nM02*')):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.audit(bad)
        for extra in ('(pad "1" smd rect (layers "B.Cu" "B.Paste" "B.Mask"))',
                      '(footprint "test" (layer "B.Cu") (attr smd))',
                      '(gr_line (layer "B.Cu"))'):
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                self.audit(board=BOARD.replace('"In1.Cu"', '"B.Cu"')+'\n'+extra)
