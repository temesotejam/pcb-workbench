import unittest
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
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

    def test_hidden_mandatory_metadata(self):
        fields = [
            '(property "' + name + '" "" (at 0 0) (layer "F.SilkS") hide '
            '(effects (font (size 1 1) (thickness 0.15))) (uuid "00000000-0000-4002-8000-00000000000' + str(i) + '"))'
            for i, name in enumerate(("Datasheet", "Description"), 1)
        ]
        def with_fields(*values):
            return BOARD.replace('\n(gr_line ', '\n' + '\n'.join(values) + '\n(gr_line ', 1)
        front = with_fields(*fields)
        self.assertEqual(audit_silkscreen(front, TOP, side="Top")["strokes"], 1)
        self.assertEqual(audit_silkscreen(front, BOTTOM, side="Bot")["strokes"], 1)
        back = fields[0].replace("F.SilkS", "B.SilkS").replace(
            "(thickness 0.15)))", "(thickness 0.15)) (justify mirror))")
        self.assertEqual(audit_silkscreen(with_fields(back), BOTTOM, side="Bot",
                                          detached_outer=True)["strokes"], 1)
        with self.assertRaises(ValueError):
            audit_silkscreen(with_fields(back), BOTTOM, side="Bot")
        for bad in (
            fields[0].replace(" hide ", " "),
            fields[0].replace('""', '"nonempty"'),
            fields[0].replace("Datasheet", "Custom"),
            fields[0].replace("(at 0 0)", "(at 1 0)"),
            fields[0].replace("0.15", "0.2"),
            fields[0].replace("F.SilkS", "B.SilkS"),
            back.replace(" (justify mirror)", ""),
            fields[0].replace(" (uuid ", " (unexpected yes) (uuid "),
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                audit_silkscreen(with_fields(bad), TOP, side="Top", detached_outer=True)
        # Hidden metadata must not permit any actual plot addition/removal.
        with self.assertRaises(ValueError):
            audit_silkscreen(front, TOP.replace("D01*", "D02*"), side="Top")

    def test_cli_mixed_hidden_metadata_scope(self):
        front = next(l for l in BOARD.splitlines() if l.startswith("(fp_text "))
        back = front.replace("F.SilkS", "B.SilkS").replace(
            "(thickness 0.15)))", "(thickness 0.15)) (justify mirror))")
        mixed = BOARD.replace(front, front + "\n" + back)
        with TemporaryDirectory() as tmp:
            board = Path(tmp) / "bare.kicad_pcb"
            plot = Path(tmp) / "legend.gbr"
            board.write_text(mixed, encoding="utf8")
            plot.write_text(TOP, encoding="ascii")
            args = [sys.executable, "-m", "scripts.silkscreen_audit",
                    str(board), str(plot), "--side", "Top"]
            def run(*flags):
                return subprocess.run(args + list(flags), capture_output=True, text=True)
            self.assertNotEqual(run().returncode, 0)
            ok = run("--detached-outer")
            self.assertEqual(ok.returncode, 0, ok.stderr)
            self.assertEqual(json.loads(ok.stdout), {
                "side": "Top", "strokes": 1, "silkQualified": False, "orderReady": False})
            board.write_text(mixed.replace(back, back.replace(" hide ", " ")), encoding="utf8")
            self.assertNotEqual(run("--detached-outer").returncode, 0)
            board.write_text(mixed, encoding="utf8")
            plot.write_text(TOP.replace("D01*", "D02*"), encoding="ascii")
            self.assertNotEqual(run("--detached-outer").returncode, 0)

    def test_wrong_side(self):
        with self.assertRaises(ValueError):
            audit_silkscreen(BOARD, TOP, side="Bot")
        with self.assertRaises(ValueError):
            audit_silkscreen(BOARD, TOP, side="front")


if __name__ == "__main__":
    unittest.main()
