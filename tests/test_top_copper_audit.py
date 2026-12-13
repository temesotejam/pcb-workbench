import unittest
from scripts.top_copper_audit import audit_top_copper

BOARD = '''(kicad_pcb (version 20240108) (generator pcbwb_reference_review)
(footprint "PCBWB:ReferenceOnly" (layer "F.Cu") (at 100 102 90) (uuid "ab") (attr smd)
(pad "1" smd rect (at 2 1 90) (size 1.2 0.6) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "N") (uuid "ac"))
(pad "2" smd circle (at -2 0 0) (size 0.9 0.9) (layers "F.Cu" "F.Paste" "F.Mask") (uuid "ad"))
)
(segment (start 101 100) (end 105 100) (width 0.25) (layer "F.Cu") (net 1) (uuid "ae"))
(via (at 105 100) (size 0.8) (drill 0.4) (layers "F.Cu" "B.Cu") (net 1) (uuid "af"))
)'''
GERBER = '''%FSLAX46Y46*%
%MOMM*%
%LPD*%
G01*
%ADD10R,0.6X1.2*%
%ADD11C,0.9*%
%ADD12C,0.25*%
%ADD13C,0.8*%
D10*
X101000000Y-100000000D03*
D11*
X100000000Y-104000000D03*
D12*
X101000000Y-100000000D02*
X105000000Y-100000000D01*
D13*
X105000000Y-100000000D03*
M02*'''

class TopCopperTest(unittest.TestCase):
    def test_exact(self):
        self.assertEqual(audit_top_copper(BOARD, GERBER), {'tracks':1,'viaFlashes':1,'padFlashes':2})

    def test_mutations(self):
        for old,new in [('0.6X1.2','1.2X0.6'),('0.9*%','0.8*%'),('0.25*%','0.24*%'),
                        ('0.8*%','0.7*%'),('X101000000Y-100000000D03*','X101000001Y-100000000D03*'),
                        ('X100000000Y-104000000D03*',''),('M02*','X105000000Y-100000000D03*\nM02*'),
                        ('D12*\n','D10*\n'),('%LPD*%','%LPC*%')]:
            with self.subTest(old=old), self.assertRaises(ValueError):
                audit_top_copper(BOARD,GERBER.replace(old,new))

    def test_unsupported(self):
        for old,new in [('smd rect','smd roundrect'),('2 1 90','2 1 45'),('100 102 90','100 102 45'),
                        ('"F.Cu" "F.Paste" "F.Mask"','"B.Cu" "B.Paste" "B.Mask"')]:
            with self.subTest(old=old), self.assertRaises(ValueError):
                audit_top_copper(BOARD.replace(old,new),GERBER)

    def test_negative_rotation(self):
        self.assertEqual(audit_top_copper(BOARD.replace('100 102 90','100 102 -270'), GERBER),
                         {'tracks':1,'viaFlashes':1,'padFlashes':2})

ROUND_MACRO = """%AMRoundRect*
0 Rounded rectangle*
4,1,4,$2,$3,$4,$5,$6,$7,$8,$9,$2,$3,0*
1,1,$1+$1,$2,$3*
1,1,$1+$1,$4,$5*
1,1,$1+$1,$6,$7*
1,1,$1+$1,$8,$9*
20,1,$1+$1,$2,$3,$4,$5,0*
20,1,$1+$1,$4,$5,$6,$7,0*
20,1,$1+$1,$6,$7,$8,$9,0*
20,1,$1+$1,$8,$9,$2,$3,0*
%"""
ROUND_AD = "%ADD10RoundRect,0.15X-0.15X-0.45X0.15X-0.45X0.15X0.45X-0.15X0.45X0*%"
ROUND_BOARD = BOARD.replace('smd rect','smd roundrect').replace('(net 1 "N") (uuid "ac")','(roundrect_rratio 0.25) (net 1 "N") (uuid "ac")')
ROUND_GERBER = GERBER.replace('%ADD10R,0.6X1.2*%',ROUND_MACRO+'\n'+ROUND_AD)

class RoundRectTest(unittest.TestCase):
    def test_exact(self):
        self.assertEqual(audit_top_copper(ROUND_BOARD, ROUND_GERBER),
                         {'tracks':1,'viaFlashes':1,'padFlashes':2})

    def test_mutations(self):
        for old,new in [('0.15X-0.15','0.16X-0.15'),
                        ('X0.15X-0.45','X0.16X-0.45'),
                        ('X0.15X0.45X-0.15X0.45','X-0.15X0.45X0.15X0.45'),
                        ('X0*%','X1*%'), ('1,1,$1+$1,$2,$3','1,0,$1+$1,$2,$3'),
                        ('20,1,$1+$1,$8,$9,$2,$3,0*',''),
                        ('%AMRoundRect*','%AMUnknown*'),
                        ('D12*\n','D10*\n')]:
            with self.subTest(old=old), self.assertRaises(ValueError):
                audit_top_copper(ROUND_BOARD, ROUND_GERBER.replace(old,new))

    def test_invalid_ratio(self):
        for ratio in ('0','0.5','0.6','0.25001','-0.1'):
            with self.subTest(ratio=ratio), self.assertRaises(ValueError):
                audit_top_copper(ROUND_BOARD.replace('rratio 0.25','rratio '+ratio),ROUND_GERBER)

    def test_integer_nanometre_quantization(self):
        # 600003 nm * .25 rounds to 150001 nm; half-size is 300001 nm.
        board = ROUND_BOARD.replace('size 1.2 0.6','size 1.2 0.600003')
        ad = "%ADD10RoundRect,0.150001X-0.15X-0.449999X0.15X-0.449999X0.15X0.449999X-0.15X0.449999X0*%"
        gerber = ROUND_GERBER.replace(ROUND_AD, ad)
        self.assertEqual(audit_top_copper(board, gerber),
                         {'tracks':1,'viaFlashes':1,'padFlashes':2})
        with self.assertRaises(ValueError):
            audit_top_copper(board, gerber.replace('0.150001X','0.150000X'))
        with self.assertRaises(ValueError):
            audit_top_copper(board, gerber.replace('0.449999','0.45'))
        # Different source ratios that round to the same physical radius
        # are geometrically equivalent, not an undetected plotting error.
        self.assertEqual(audit_top_copper(ROUND_BOARD.replace('rratio 0.25','rratio 0.2500001'), ROUND_GERBER),
                         {'tracks':1,'viaFlashes':1,'padFlashes':2})
        with self.assertRaises(ValueError):
            audit_top_copper(board.replace('0.600003','0.6000031'), gerber)

    def test_no_macro_in_other_layers(self):
        from scripts.inner_copper_audit import parse_inner
        with self.assertRaises(ValueError):
            parse_inner(ROUND_GERBER, allow_rect=True)

class OvalTest(unittest.TestCase):
    def test_cardinal_obround(self):
        board = BOARD.replace('smd rect', 'smd oval')
        gerber = GERBER.replace('ADD10R,', 'ADD10O,')
        expected = {'tracks':1,'viaFlashes':1,'padFlashes':2}
        for angle in (90, 270, -90):
            with self.subTest(angle=angle):
                self.assertEqual(audit_top_copper(board.replace('2 1 90', f'2 1 {angle}'), gerber), expected)
        for angle in (0, 180, -180):
            with self.subTest(angle=angle):
                self.assertEqual(audit_top_copper(board.replace('2 1 90', f'2 1 {angle}'),
                    gerber.replace('0.6X1.2','1.2X0.6')), expected)

    def test_obround_mutations(self):
        board = BOARD.replace('smd rect', 'smd oval')
        gerber = GERBER.replace('ADD10R,', 'ADD10O,')
        for old,new in [('0.6X1.2','1.2X0.6'), ('0.6X1.2','0.600001X1.2'),
                        ('0.6X1.2','0.6X1.2X0.2'), ('0.6X1.2','0X1.2'),
                        ('0.6X1.2','0.6X0.6'), ('ADD10O,','ADD10R,'),
                        ('D12*\n','D10*\n')]:
            with self.subTest(old=old,new=new), self.assertRaises(ValueError):
                audit_top_copper(board,gerber.replace(old,new))
        for old,new in [('2 1 90','2 1 45'), ('1.2 0.6','0.6 0.6'),
                        ('1.2 0.6','1.2000001 0.6')]:
            with self.subTest(old=old,new=new), self.assertRaises(ValueError):
                audit_top_copper(board.replace(old,new),gerber)

    def test_no_obround_in_other_layers(self):
        from scripts.inner_copper_audit import parse_inner
        with self.assertRaises(ValueError):
            parse_inner(GERBER.replace('ADD10R,','ADD10O,'), allow_rect=True)


class FrontPasteTest(unittest.TestCase):
    def test_geometry(self):
        from scripts.front_paste_audit import audit_front_paste
        for board, gerber in [(BOARD, GERBER), (ROUND_BOARD, ROUND_GERBER),
                              (BOARD.replace('smd rect', 'smd oval'), GERBER.replace('ADD10R,', 'ADD10O,'))]:
            board = board.replace('(footprint ', '(setup (pad_to_mask_clearance 0))\n(footprint ', 1)
            paste = '%TF.FileFunction,Paste,Top*%\n' + gerber.split('D12*\n')[0] + 'M02*'
            expected = {"padFlashes": 2, "pasteExpansionMm": 0,
                        "stencilQualified": False, "orderReady": False}
            with self.subTest(shape=board.split('smd ')[1][:8]):
                self.assertEqual(audit_front_paste(board, paste), expected)
                for old, new in [
                    ('Paste,Top', 'Paste,Bot'),
                    ('Paste,Top', 'Copper,L1,Top'),
                    ('X101000000Y-100000000D03*', ''),
                    ('X101000000Y-100000000D03*', 'X101000001Y-100000000D03*'),
                    ('0.9*%', '0.900001*%'),
                    ('M02*', 'D13*\nX105000000Y-100000000D03*\nM02*'),
                    ('M02*', 'X100000000Y-104000000D03*\nM02*'),
                    ('M02*', 'D12*\nX101000000Y-100000000D02*\nX105000000Y-100000000D01*\nM02*'),
                    ('%LPD*%', '%LPC*%'),
                ]:
                    with self.subTest(old=old, new=new), self.assertRaises(ValueError):
                        audit_front_paste(board, paste.replace(old, new))
                for old, new in [
                    ('(pad_to_mask_clearance 0)', '(pad_to_paste_clearance 0.1)'),
                    ('(attr smd)', '(attr smd) (solder_paste_margin 0.1)'),
                    ('(segment ', '(gr_line (layer "F.Paste"))\n(segment '),
                    ('(setup (pad_to_mask_clearance 0))', ''),
                ]:
                    with self.subTest(old=old), self.assertRaises(ValueError):
                        audit_front_paste(board.replace(old, new), paste)


class OuterZoneGerberTest(unittest.TestCase):
    from scripts.zone_gerber_audit import audit_zone_layer as audit
    audit = staticmethod(audit)
    REGION = """G36*
X97000000Y-98000000D02*
X99000000Y-98000000D01*
X99000000Y-99000000D01*
X97000000Y-99000000D01*
X97000000Y-98000000D01*
G37*
"""

    def filled(self, board, layer):
        return board.rstrip()[:-1] + f'''(zone (layer "{layer}")
          (filled_polygon (layer "{layer}") (pts (xy 97 98) (xy 99 98)
          (xy 99 99) (xy 97 99)))))'''

    def test_top_shapes_and_regions(self):
        for board, plot in ((BOARD, GERBER), (ROUND_BOARD, ROUND_GERBER),
                            (BOARD.replace('smd rect', 'smd oval'), GERBER.replace('ADD10R,', 'ADD10O,'))):
            with self.subTest(shape=board.split('smd ')[1][:9]):
                filled = self.filled(board, "F.Cu")
                gerber = '%TF.FileFunction,Copper,L1,Top*%\n' + plot.replace('M02*', self.REGION + 'M02*')
                result = self.audit(board, filled, gerber, "F.Cu")
                self.assertEqual((result["regions"], result["tracks"], result["viaFlashes"], result["padFlashes"]), (1, 1, 1, 2))
                self.assertFalse(result["orderReady"])
                for bad in (gerber.replace(self.REGION, ""), gerber.replace(self.REGION, self.REGION*2),
                            gerber.replace('X99000000Y-99000000D01*','X99000001Y-99000000D01*'),
                            gerber.replace('X101000000Y-100000000D03*',''),
                            gerber.replace('Copper,L1,Top','Copper,L4,Bot'),
                            gerber.replace('G36*','G36*\n%LPC*%')):
                    with self.assertRaises(ValueError):
                        self.audit(board, filled, bad, "F.Cu")
                with self.assertRaises(ValueError):
                    audit_top_copper(board, gerber)

    def test_bottom_zone_and_empty_layer(self):
        board = BOARD.replace('(layer "F.Cu") (net 1) (uuid "ae")', '(layer "B.Cu") (net 1) (uuid "ae")')
        plot = '%TF.FileFunction,Copper,L4,Bot*%\n' + GERBER.replace(
            'D10*\nX101000000Y-100000000D03*\nD11*\nX100000000Y-104000000D03*\n','').replace(
            '%ADD10R,0.6X1.2*%\n','')
        filled = self.filled(board, "B.Cu")
        gerber = plot.replace('M02*', self.REGION + 'M02*')
        result = self.audit(board, filled, gerber, "B.Cu")
        self.assertEqual((result["regions"], result["tracks"], result["viaFlashes"]), (1, 1, 1))
        self.assertEqual(self.audit(board, self.filled(board, "F.Cu"), plot, "B.Cu")["regions"], 0)
        for bad in (gerber.replace(self.REGION, ""), gerber.replace('Copper,L4,Bot','Copper,L2,Bot'),
                    gerber.replace('0.8*%','0.9*%')):
            with self.assertRaises(ValueError):
                self.audit(board, filled, bad, "B.Cu")
        with self.assertRaises(ValueError):
            self.audit(board.replace('(layers "F.Cu" "F.Paste" "F.Mask")','(layers "B.Cu" "B.Paste" "B.Mask")'), filled, gerber, "B.Cu")


    def test_detached_bottom_shapes_and_regions(self):
        for original, plot in ((BOARD, GERBER), (ROUND_BOARD, ROUND_GERBER),
                               (BOARD.replace("smd rect", "smd oval"), GERBER.replace("ADD10R,", "ADD10O,"))):
            # Serialized local pad coordinates remain the geometry reference.
            board = original.replace('(layer "F.Cu")', '(layer "B.Cu")').replace(
                '(layers "F.Cu" "F.Paste" "F.Mask")', '(layers "B.Cu" "B.Paste" "B.Mask")')
            filled = self.filled(board, "B.Cu")
            gerber = '%TF.FileFunction,Copper,L4,Bot*%\n' + plot.replace('M02*', self.REGION + 'M02*')
            result = self.audit(board, filled, gerber, "B.Cu", detached_outer=True)
            self.assertEqual((result["regions"], result["tracks"], result["viaFlashes"], result["padFlashes"]), (1, 1, 1, 2))
            self.assertFalse(result["orderReady"])
            for bad in (gerber.replace(self.REGION, ""),
                        gerber.replace('X101000000Y-100000000D03*', ''),
                        gerber.replace('X99000000Y-99000000D01*','X99000001Y-99000000D01*'),
                        gerber.replace('Copper,L4,Bot','Copper,L1,Top')):
                with self.assertRaises(ValueError):
                    self.audit(board, filled, bad, "B.Cu", detached_outer=True)
            with self.assertRaises(ValueError):
                self.audit(board, filled, gerber, "B.Cu")


class MixedModelCopperTest(unittest.TestCase):
    def setUp(self):
        from tempfile import TemporaryDirectory
        from pathlib import Path
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.preview = {
            "pads": [
                dict(ref="J1", pin="1", x=-2, y=0, rotation=0, layer="top",
                     shape="circle", radius=.9, drill=.8),
                dict(ref="R1", pin="1", x=2, y=0, rotation=90, layer="top",
                     shape="rect", width=1.2, height=.6),
            ],
            "vias": [dict(x=0, y=0, diameter=.8, drill=.4, net="N")],
            "segments": [
                dict(layer="bottom", width=.25, **{"from":{"x":-2,"y":0},"to":{"x":0,"y":0}}),
                dict(layer="top", width=.25, **{"from":{"x":0,"y":0},"to":{"x":2,"y":0}}),
            ],
            "ratlines": [],
        }
        header = "%FSLAX46Y46*%\n%MOMM*%\n%LPD*%\nG01*\n"
        shared = "%ADD10C,1.8*%\n%ADD11C,0.8*%\n%ADD12C,0.25*%\n"
        holes = "D10*\nX98000000Y-100000000D03*\nD11*\nX100000000Y-100000000D03*\n"
        self.top = ("%TF.FileFunction,Copper,L1,Top*%\n" + header + shared
                    + "%ADD13R,0.6X1.2*%\n" + holes
                    + "D13*\nX102000000Y-100000000D03*\nD12*\n"
                    + "X100000000Y-100000000D02*\nX102000000Y-100000000D01*\nM02*")
        self.bottom = ("%TF.FileFunction,Copper,L2,Bot*%\n" + header + shared + holes
                       + "D12*\nX98000000Y-100000000D02*\nX100000000Y-100000000D01*\nM02*")
        (self.root / "board.gtl").write_text(self.top, encoding="ascii")
        (self.root / "board.gbl").write_text(self.bottom, encoding="ascii")
        (self.root / "board.gm1").write_text("%TF.FileFunction,Profile,NP*%\nM02*", encoding="ascii")

    def audit(self, preview=None):
        from scripts.mixed_copper_audit import audit_mixed_copper
        return audit_mixed_copper(self.preview if preview is None else preview, list(self.root.iterdir()))

    def test_model_parity(self):
        result = self.audit()
        for layer, smd in (("F.Cu", 1), ("B.Cu", 0)):
            row = result["layers"][layer]
            self.assertEqual((row["tracks"], row["platedPadFlashes"],
                              row["viaFlashes"], row["smdPadFlashes"]), (1, 1, 1, smd))
        self.assertFalse(result["orderReady"])
        self.assertFalse(result["outlineGeometryVerified"])

    def test_plot_corruption(self):
        path = self.root / "board.gbl"
        for old, new in (
                ("1.8*%", "1.7*%"), ("0.8*%", "0.81*%"),
                ("0.25*%", "0.26*%"), ("X98000000Y-100000000D03*",""),
                ("X100000000Y-100000000D03*", "X100000001Y-100000000D03*"),
                ("D01*","D02*"), ("Copper,L2,Bot","Copper,L1,Top"),
                ("%LPD*%", "%LPC*%"), ("M02*", "X100000000Y-100000000D03*\nM02*")):
            with self.subTest(old=old):
                path.write_text(self.bottom.replace(old,new), encoding="ascii")
                try:
                    with self.assertRaises(ValueError):
                        self.audit()
                finally:
                    path.write_text(self.bottom, encoding="ascii")

    def test_bad_model(self):
        from copy import deepcopy
        for change in (
                lambda p: p["pads"][1].update(rotation=45),
                lambda p: p["pads"][1].update(shape="pill"),
                lambda p: p["pads"][1].update(layer="bottom"),
                lambda p: p["pads"][1].update(x=2.0000001),
                lambda p: p["vias"][0].update(diameter=.81),
                lambda p: p["ratlines"].append({}),
                lambda p: p["pads"].append(p["pads"][0]),
                lambda p: p["segments"][0].update(layer="top")):
            p = deepcopy(self.preview)
            change(p)
            with self.assertRaises(ValueError):
                self.audit(p)


    def test_independent_model_outline(self):
        from scripts.mixed_copper_audit import audit_mixed_copper
        path = self.root / "board.gm1"
        board = {"width": 30, "height": 25}
        outline = """%TF.FileFunction,Profile,NP*%
%FSLAX46Y46*%
%MOMM*%
%LPD*%
%ADD10C,0.05*%
G01*
D10*
X85000000Y-87500000D02*
X115000000Y-87500000D01*
X115000000Y-112500000D01*
X85000000Y-112500000D01*
X85000000Y-87500000D01*
M02*
"""
        path.write_text(outline, encoding="ascii")
        def checked(size=board):
            return audit_mixed_copper(self.preview, list(self.root.iterdir()), board=size)
        result = checked()
        self.assertTrue(result["outlineGeometryVerified"])
        self.assertFalse(result["orderReady"])
        geometry = result["outlineGeometry"]
        self.assertEqual(geometry["segments"], 4)
        self.assertEqual(float(geometry["widthMm"]), 30)
        self.assertEqual(float(geometry["heightMm"]), 25)
        self.assertFalse(self.audit()["outlineGeometryVerified"])
        for size in (None, {"width": 30.01, "height": 25}, {"width": 30, "height": 24},
                     {"width": 30.000001, "height": 25}, {"width": True, "height": 25},
                     {"width": 4, "height": 25}, {"width": 30}, {"width": 30, "height": 25, "offset": 1}):
            with self.subTest(size=size), self.assertRaises(ValueError):
                checked(size)
        for old, new in (
                ("0.05*%", "0.06*%"),
                ("X115000000Y-87500000D01*\n", ""),
                ("X115000000", "X115010000"),
                ("X85000000", "X85010000"),
                ("M02*", "X85000000Y-87500000D03*\nM02*"),
                ("M02*", "X115000000Y-87500000D01*\nM02*"),
                ("%LPD*%", "%LPC*%")):
            with self.subTest(old=old):
                path.write_text(outline.replace(old, new), encoding="ascii")
                try:
                    with self.assertRaises(ValueError):
                        checked()
                finally:
                    path.write_text(outline, encoding="ascii")
        self.assertEqual(checked(), result)


    def test_mixed_front_paste(self):
        from scripts.mixed_copper_audit import audit_mixed_copper
        from copy import deepcopy
        board = {"width": 30, "height": 25}
        (self.root / "board.gm1").write_text("""%TF.FileFunction,Profile,NP*%
%FSLAX46Y46*%
%MOMM*%
%LPD*%
%ADD10C,0.05*%
G01*
D10*
X85000000Y-87500000D02*
X115000000Y-87500000D01*
X115000000Y-112500000D01*
X85000000Y-112500000D01*
X85000000Y-87500000D01*
M02*
""", encoding="ascii")
        path = self.root / "board.gtp"
        paste = """%TF.FileFunction,Paste,Top*%
%FSLAX46Y46*%
%MOMM*%
%LPD*%
%ADD10R,0.6X1.2*%
G01*
D10*
X102000000Y-100000000D03*
M02*
"""
        def audit(preview=self.preview, **kwargs):
            return audit_mixed_copper(preview, list(self.root.iterdir()), board=board, **kwargs)
        with self.assertRaises(ValueError):
            audit(verify_paste=True)
        path.write_text(paste, encoding="ascii")
        report = audit(verify_paste=True)
        self.assertEqual(report["frontPasteGeometry"]["padFlashes"], 1)
        self.assertEqual(report["frontPasteGeometry"]["pasteExpansionMm"], 0)
        self.assertFalse(report["frontPasteGeometry"]["stencilQualified"])
        self.assertTrue(report["outlineGeometryVerified"])
        self.assertFalse(report["orderReady"])
        with self.assertRaises(ValueError):
            audit()
        with self.assertRaises(ValueError):
            audit(verify_paste=1)
        with self.assertRaises(ValueError):
            audit_mixed_copper(self.preview, list(self.root.iterdir()), verify_paste=True)
        for old, new in (
            ("0.6X1.2", "1.2X0.6"), ("0.6X1.2", "0.61X1.2"),
            ("X102000000Y-100000000D03*", ""),
            ("X102000000Y-100000000D03*", "X102000001Y-100000000D03*"),
            ("M02*", "X102000000Y-100000000D03*\nM02*"),
            ("M02*", "X98000000Y-100000000D03*\nM02*"),
            ("M02*", "X100000000Y-100000000D03*\nM02*"),
            ("Paste,Top", "Paste,Bot"), ("%LPD*%", "%LPC*%"),
            ("M02*", "X102000000Y-100000000D02*\nX103000000Y-100000000D01*\nM02*"),
        ):
            with self.subTest(old=old, new=new):
                path.write_text(paste.replace(old, new), encoding="ascii")
                try:
                    with self.assertRaises(ValueError):
                        audit(verify_paste=True)
                finally:
                    path.write_text(paste, encoding="ascii")
        wrong = deepcopy(self.preview)
        wrong["pads"][1]["rotation"] = 0
        with self.assertRaises(ValueError):
            audit(wrong, verify_paste=True)
        self.assertEqual(audit(verify_paste=True), report)


    def test_mixed_both_side_mask(self):
        from scripts.mixed_copper_audit import audit_mixed_copper
        self.test_mixed_front_paste()  # establishes the four-layer plot fixture
        board = {"width": 30, "height": 25}
        def audit(**kwargs):
            return audit_mixed_copper(self.preview, list(self.root.iterdir()), board=board,
                                      verify_paste=True, **kwargs)
        with self.assertRaises(ValueError):
            audit(verify_mask=True)
        def mask(side):
            return ("%TF.FileFunction,Soldermask," + side + "*%\n"
                    "%TF.FilePolarity,Negative*%\n%FSLAX46Y46*%\n%MOMM*%\n%LPD*%\n"
                    "%ADD10C,1.8*%\n%ADD11R,0.6X1.2*%\nG01*\nD10*\n"
                    "X98000000Y-100000000D03*\n"
                    + ("D11*\nX102000000Y-100000000D03*\n" if side == "Top" else "")
                    + "M02*\n")
        files = [(self.root / "board.gts", mask("Top")), (self.root / "board.gbs", mask("Bot"))]
        for p, data in files:
            p.write_text(data, encoding="ascii")
        result = audit(verify_mask=True)
        for layer, count in (("F.Mask", 1), ("B.Mask", 0)):
            row = result["maskGeometry"][layer]
            self.assertEqual((row["smdPadOpenings"], row["platedPadOpenings"], row["viaOpenings"]),
                             (count, 1, 0))
            self.assertEqual(row["viaPolicy"], "tented")
            self.assertFalse(row["maskQualified"])
            self.assertFalse(row["orderReady"])
        self.assertFalse(result["orderReady"])
        with self.assertRaises(ValueError):
            audit(verify_mask=1)
        with self.assertRaises(ValueError):
            audit_mixed_copper(self.preview, list(self.root.iterdir()), board=board, verify_mask=True)
        for p, data in files:
            for bad in (
                data.replace("Negative", "Positive"),
                data.replace("%TF.FilePolarity,Negative*%\n", ""),
                data.replace("1.8*%", "1.81*%"),
                data.replace("X98000000Y-100000000D03*", ""),
                data.replace("X98000000Y-100000000D03*", "X98000001Y-100000000D03*"),
                data.replace("M02*", "D10*\nX100000000Y-100000000D03*\nM02*"),
                data.replace("M02*", "D10*\nX98000000Y-100000000D03*\nM02*"),
                data.replace("%LPD*%", "%LPC*%"),
                data.replace("Soldermask,Top", "Soldermask,Bot") if p.suffix == ".gts"
                    else data.replace("Soldermask,Bot", "Soldermask,Top"),
            ):
                self.assertNotEqual(bad, data)
                p.write_text(bad, encoding="ascii")
                try:
                    with self.assertRaises(ValueError):
                        audit(verify_mask=True)
                finally:
                    p.write_text(data, encoding="ascii")
            p.unlink()
            try:
                with self.assertRaises(ValueError):
                    audit(verify_mask=True)
            finally:
                p.write_text(data, encoding="ascii")
        self.assertEqual(audit(verify_mask=True), result)
