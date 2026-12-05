import unittest
from scripts.silkscreen_audit import audit_silkscreen

BOARD = '''(kicad_pcb (version 20240108) (generator pcbwb_reference_review)
(layers (0 "F.Cu" signal) (31 "B.Cu" signal) (36 "B.SilkS" user "B.Silkscreen") (37 "F.SilkS" user "F.Silkscreen"))
(fp_text reference "R1" (at 0 0) (layer "F.SilkS") hide (effects (font (size 1 1) (thickness 0.15))) (uuid "ab"))
(gr_line (start 92 94) (end 94 95) (stroke (width 0.2) (type default)) (layer "F.SilkS") (uuid "ac"))
(gr_line (start 96 98) (end 98 98) (stroke (width 0.3) (type default)) (layer "B.SilkS") (uuid "ad"))
)'''
TOP = """%TF.FileFunction,Legend,Top*%
%TF.FilePolarity,Positive*%
%FSLAX46Y46*%
%MOMM*%
%LPD*%
%ADD10C,0.2*%
D10*
G01*
X92000000Y-94000000D02*
X94000000Y-95000000D01*
M02*
"""
BOTTOM = TOP.replace("Legend,Top", "Legend,Bot").replace("0.2*%", "0.3*%").replace(
    "92000000Y-94000000", "96000000Y-98000000").replace(
    "94000000Y-95000000", "98000000Y-98000000")


class SilkscreenAuditTests(unittest.TestCase):
    def test_both_sides(self):
        for side, plot in (("Top", TOP), ("Bot", BOTTOM)):
            self.assertEqual(audit_silkscreen(BOARD, plot, side=side),
                             {"side": side, "strokes": 1, "silkQualified": False, "orderReady": False})

    def test_reversed_and_empty(self):
        reversed_plot = TOP.replace("92000000Y-94000000", "TEMP").replace(
            "94000000Y-95000000", "92000000Y-94000000").replace("TEMP", "94000000Y-95000000")
        self.assertEqual(audit_silkscreen(BOARD, reversed_plot, side="Top")["strokes"], 1)
        board = "\n".join(l for l in BOARD.splitlines() if not l.startswith("(gr_line "))
        empty = TOP[:TOP.index("%ADD")] + "M02*\n"
        self.assertEqual(audit_silkscreen(board, empty, side="Top")["strokes"], 0)

    def test_plot_mutations(self):
        for plot in (
            TOP.replace("Legend,Top", "Legend,Bot"),
            TOP.replace("Positive", "Negative"),
            TOP.replace("%TF.FilePolarity,Positive*%\n", ""),
            TOP.replace("%TF.FilePolarity,Positive*%", "%TF.FilePolarity,Positive*%\n%TF.FilePolarity,Positive*%"),
            TOP.replace("94000000Y-95000000", "94000001Y-95000000"),
            TOP.replace("0.2*%", "0.200001*%"),
            TOP.replace("D01*", "D02*"),
            TOP.replace("D01*", "D03*"),
            TOP.replace("M02*", "X92000000Y-94000000D01*\nM02*"),
            TOP.replace("G01*", "G02*"),
            TOP.replace("%LPD*%", "%LPC*%"),
            TOP.replace("M02*", "G36*\nM02*"),
        ):
            with self.subTest(plot=plot), self.assertRaises(ValueError):
                audit_silkscreen(BOARD, plot, side="Top")

    def test_board_mutations(self):
        for board in (
            BOARD.replace(" hide ", " "),
            BOARD.replace("(gr_line ", "(gr_arc ", 1),
            BOARD.replace("end 94 95", "end 92 94"),
            BOARD.replace("width 0.2", "width 0"),
        ):
            with self.subTest(board=board), self.assertRaises(ValueError):
                audit_silkscreen(board, TOP, side="Top")

    def test_wrong_side(self):
        with self.assertRaises(ValueError):
            audit_silkscreen(BOARD, TOP, side="Bot")
        with self.assertRaises(ValueError):
            audit_silkscreen(BOARD, TOP, side="front")


if __name__ == "__main__":
    unittest.main()
