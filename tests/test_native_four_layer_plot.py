import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.native_four_layer_plot import plot_reference, LAYERS, PLOT_LAYERS
from scripts.probe_copper_plot import sha, audit_four_layer_review_plots, audit_fabrication_plot_files
from scripts.drill_audit import parse_via_drills


FUNCTIONS = {"gtl": "Copper,L1,Top", "g1": "Copper,L2,Inr",
             "g2": "Copper,L3,Inr", "gbl": "Copper,L4,Bot", "gm1": "Profile,NP", "gtp": "Paste,Top",
             "gts": "Soldermask,Top", "gbs": "Soldermask,Bot", "gto": "Legend,Top", "gbo": "Legend,Bot"}
DRILL = """M48
; FORMAT={-:-/ absolute / metric / decimal}
; #@! TF.FileFunction,MixedPlating,1,4
FMAT,2
METRIC
; #@! TA.AperFunction,Plated,PTH,ViaDrill
T1C0.4
%
G90
G05
T1
X98.000Y-102.000
M30
"""


class NativeFourLayerPlotTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.source = self.root / "source"
        self.source.mkdir()
        self.board = self.source / "reference-4layer.kicad_pcb"
        self.rules = self.source / "reference-4layer.kicad_dru"
        self.board.write_text('(kicad_pcb (version 20240108) (generator pcbwb_reference_review)\n'
                              '(setup (pad_to_mask_clearance 0))\n'
                              '(footprint "PCBWB:ReferenceOnly" (layer "F.Cu") (at 100 100) (uuid "ef") (attr smd)\n'
                              '(pad "1" smd rect (at 0 0 0) (size 1.2 0.6) (layers "F.Cu" "F.Paste" "F.Mask") (uuid "fa"))\n)\n'
                              '(via (at 98 102) (size 0.8) (drill 0.4) (layers "F.Cu" "B.Cu") (net 1) (uuid "ab"))\n'
                              '(gr_rect (start 90 92.5) (end 110 107.5) (stroke (width 0.05) (type default)) (fill none) (layer "Edge.Cuts") (uuid "cd"))\n)')
        self.rules.write_text("synthetic rules")
        self.manifest = self.source / "review-manifest.json"
        self.manifest.write_text(json.dumps({
            "format": "pcbwb-native-four-layer-review-export", "version": 1,
            "scope": "review-only", "copperLayers": LAYERS, "orderReady": False,
            "boardSha256": sha(self.board), "rulesSha256": sha(self.rules),
            "maskViaPolicy": "tented", "vias": 1, "expectedViaDrills": [{"x": -2, "y": -2, "drill": .4}],
        }))
        self.output = self.root / "output"

    def plot_files(self, dest, functions=None, drill=DRILL):
        for suffix, function in (FUNCTIONS if functions is None else functions).items():
            body = ("%FSLAX46Y46*%\n%MOMM*%\n%LPD*%\nG01*\n%ADD10C,0.8*%\nD10*\n"
                    "X98000000Y-102000000D03*\n") if suffix in ("gtl", "g1", "g2", "gbl") else ""
            if suffix == "gtl":
                body = ("%FSLAX46Y46*%\n%MOMM*%\n%LPD*%\nG01*\n%ADD10C,0.8*%\n%ADD11R,1.2X0.6*%\n"
                        "D10*\nX98000000Y-102000000D03*\nD11*\nX100000000Y-100000000D03*\n")
            if suffix == "gtp":
                body = ("%FSLAX46Y46*%\n%MOMM*%\n%LPD*%\n%ADD11R,1.2X0.6*%\n"
                        "D11*\nX100000000Y-100000000D03*\n")
            if suffix in ("gts", "gbs"):
                body = ("%TF.FilePolarity,Negative*%\n%FSLAX46Y46*%\n%MOMM*%\n%LPD*%\nG01*\n"
                        "%ADD10C,0.8*%\n%ADD11R,1.2X0.6*%\n")
                if suffix == "gts":
                    body += "D11*\nX100000000Y-100000000D03*\n"
            if suffix in ("gto", "gbo"):
                body = "%TF.FilePolarity,Positive*%\n%FSLAX46Y46*%\n%MOMM*%\n%LPD*%\n"
            if suffix == "gm1":
                body = ("%FSLAX46Y46*%\n%MOMM*%\n%LPD*%\nG01*\n%ADD10C,0.05*%\nD10*\n"
                        "X90000000Y-92500000D02*\nX110000000Y-92500000D01*\n"
                        "X110000000Y-107500000D01*\nX90000000Y-107500000D01*\n"
                        "X90000000Y-92500000D01*\n")
            (dest / ("board." + suffix)).write_text(f"%TF.FileFunction,{function}*%\n{body}M02*\n")
        (dest / "board.drl").write_text(drill)

    def execute(self, *, functions=None, drill=DRILL, findings=None, unconnected=None):
        def mock_run(args, **kwargs):
            target = Path(args[args.index("-o") + 1])
            if args[2] == "drc":
                target.write_text(json.dumps({"violations": findings or [],
                                              "unconnected_items": unconnected or []}))
            elif args[3] == "gerbers":
                self.assertEqual(args[args.index("--layers") + 1], ",".join(PLOT_LAYERS))
                self.assertIn("--exclude-refdes", args)
                self.assertIn("--exclude-value", args)
                self.plot_files(target, functions, drill)
            elif args[3] != "drill":
                self.fail(str(args))
        with patch("scripts.native_four_layer_plot.subprocess.run", side_effect=mock_run):
            return plot_reference(self.source, self.output)

    def test_success_and_no_overwrite(self):
        before = {p.name: sha(p) for p in self.source.iterdir()}
        report = self.execute()
        self.assertEqual(set(report["layers"]), set(PLOT_LAYERS))
        self.assertEqual(report["drillParity"]["platedViaHoles"], 1)
        self.assertEqual(report["innerCopperParity"], {k: {"tracks": 0, "viaFlashes": 1} for k in ("In1.Cu", "In2.Cu")})
        self.assertEqual(report["bottomCopperParity"], {"tracks": 0, "viaFlashes": 1})
        self.assertEqual(report["topCopperParity"], {"tracks": 0, "viaFlashes": 1, "padFlashes": 1})
        self.assertEqual(report["frontPasteParity"], {"padFlashes": 1, "pasteExpansionMm": 0,
                                                     "stencilQualified": False, "orderReady": False})
        self.assertEqual(report["solderMaskParity"], {
            side: {"side": side, "padOpenings": int(side == "Top"), "viaOpenings": 0,
                   "viaPolicy": "tented", "maskExpansionMm": 0, "maskQualified": False, "orderReady": False}
            for side in ("Top", "Bot")})
        self.assertEqual(report["silkscreenParity"], {side: {"side": side, "strokes": 0, "silkQualified": False, "orderReady": False} for side in ("Top", "Bot")})
        self.assertEqual(report["outlineParity"], {"segments": 4, "widthMm": "20", "heightMm": "15.0"})
        self.assertFalse(report["orderReady"])
        self.assertEqual(before, {p.name: sha(p) for p in self.source.iterdir()})
        self.assertTrue((self.output / "DO_NOT_ORDER.txt").exists())
        with self.assertRaises(ValueError):
            self.execute()

    def test_bad_outline(self):
        original = self.plot_files
        for old, new in [("X110000000Y-92500000D01*", "X109000000Y-92500000D01*"),
                         ("X90000000Y-92500000D01*", ""),
                         ("%ADD10C,0.05*%", "%ADD10C,0.1*%"),
                         ("M02*", "X90000000Y-92500000D03*\nM02*")]:
            def altered(dest, functions=None, drill=DRILL):
                original(dest, functions, drill)
                path = dest / "board.gm1"
                path.write_text(path.read_text().replace(old, new))
            with self.subTest(old=old), patch.object(self, "plot_files", side_effect=altered), self.assertRaises(ValueError):
                self.execute()
            self.assertFalse(self.output.exists())

    def test_bad_bottom(self):
        original = self.plot_files
        for old, new in [("X98000000Y-102000000D03*", ""),
                         ("0.8*%", "0.9*%"),
                         ("M02*", "X98000000Y-102000000D03*\nM02*")]:
            def altered(dest, functions=None, drill=DRILL):
                original(dest, functions, drill)
                path = dest / "board.gbl"
                path.write_text(path.read_text().replace(old, new))
            with self.subTest(old=old), patch.object(self, "plot_files", side_effect=altered), self.assertRaises(ValueError):
                self.execute()
            self.assertFalse(self.output.exists())

    def test_bad_top(self):
        original = self.plot_files
        for old, new in [("X100000000Y-100000000D03*", ""),
                         ("1.2X0.6", "0.6X1.2"),
                         ("X100000000Y-100000000D03*", "X100000001Y-100000000D03*"),
                         ("X98000000Y-102000000D03*", ""),
                         ("0.8*%", "0.9*%"),
                         ("M02*", "X98000000Y-102000000D03*\nM02*")]:
            def altered(dest, functions=None, drill=DRILL):
                original(dest, functions, drill)
                path = dest / "board.gtl"
                path.write_text(path.read_text().replace(old, new))
            with self.subTest(old=old), patch.object(self, "plot_files", side_effect=altered), self.assertRaises(ValueError):
                self.execute()
            self.assertFalse(self.output.exists())

    def test_bad_paste(self):
        original = self.plot_files
        for old, new in [("X100000000Y-100000000D03*", ""),
                         ("X100000000Y-100000000D03*", "X100000001Y-100000000D03*"),
                         ("1.2X0.6", "1.2X0.600001"),
                         ("Paste,Top", "Paste,Bot"),
                         ("M02*", "X100000000Y-100000000D03*\nM02*"),
                         ("M02*", "X98000000Y-102000000D03*\nM02*")]:
            def altered(dest, functions=None, drill=DRILL):
                original(dest, functions, drill)
                path = dest / "board.gtp"
                path.write_text(path.read_text().replace(old, new))
            with self.subTest(old=old, new=new), patch.object(self, "plot_files", side_effect=altered), self.assertRaises(ValueError):
                self.execute()
            self.assertFalse(self.output.exists())

    def test_bad_mask(self):
        original = self.plot_files
        for suffix, old, new in [
            ("gts", "X100000000Y-100000000D03*", ""),
            ("gts", "1.2X0.6", "1.2X0.600001"),
            ("gts", "Negative", "Positive"),
            ("gbs", "M02*", "D10*\nX98000000Y-102000000D03*\nM02*"),
            ("gbs", "M02*", "D11*\nX100000000Y-100000000D03*\nM02*"),
        ]:
            def altered(dest, functions=None, drill=DRILL):
                original(dest, functions, drill)
                path = dest / ("board." + suffix)
                path.write_text(path.read_text().replace(old, new))
            with self.subTest(suffix=suffix, old=old), patch.object(self, "plot_files", side_effect=altered), self.assertRaises(ValueError):
                self.execute()
            self.assertFalse(self.output.exists())

    def test_silk_stroke_and_mutations(self):
        self.board.write_text(self.board.read_text()[:-1] +
                              '(gr_line (start 92 94) (end 94 95) (stroke (width 0.2) (type default)) (layer "F.SilkS") (uuid "ac"))\n)')
        manifest = json.loads(self.manifest.read_text())
        manifest["boardSha256"] = sha(self.board)
        self.manifest.write_text(json.dumps(manifest))
        original = self.plot_files
        stroke = "%ADD10C,0.2*%\nD10*\nG01*\nX92000000Y-94000000D02*\nX94000000Y-95000000D01*\n"
        for replacement in (stroke.replace("0.2*", "0.200001*"), stroke.replace("95000000", "95000001"),
                            stroke.replace("D01*", "D03*"), "", stroke):
            def altered(dest, functions=None, drill=DRILL):
                original(dest, functions, drill)
                path = dest / "board.gto"
                path.write_text(path.read_text().replace("M02*", replacement + "M02*"))
            with self.subTest(stroke=replacement), patch.object(self, "plot_files", side_effect=altered):
                if replacement == stroke:
                    self.assertEqual(self.execute()["silkscreenParity"]["Top"]["strokes"], 1)
                else:
                    with self.assertRaises(ValueError):
                        self.execute()
                    self.assertFalse(self.output.exists())

    def test_mask_policy_required(self):
        manifest = json.loads(self.manifest.read_text())
        for policy in (None, "open", True):
            with self.subTest(policy=policy):
                self.manifest.write_text(json.dumps({**manifest, "maskViaPolicy": policy}))
                with self.assertRaises(ValueError):
                    self.execute()
                self.assertFalse(self.output.exists())
        manifest.pop("maskViaPolicy")
        self.manifest.write_text(json.dumps(manifest))
        with self.assertRaises(ValueError):
            self.execute()
        self.assertFalse(self.output.exists())

    def test_bad_layers(self):
        cases = [
            {k: v for k, v in FUNCTIONS.items() if k != "g1"},
            {k: v for k, v in FUNCTIONS.items() if k != "gtp"},
            {k: v for k, v in FUNCTIONS.items() if k != "gts"},
            {k: v for k, v in FUNCTIONS.items() if k != "gbs"},
            {k: v for k, v in FUNCTIONS.items() if k != "gto"},
            {k: v for k, v in FUNCTIONS.items() if k != "gbo"},
            {**FUNCTIONS, "gto": "Legend,Bot", "gbo": "Legend,Top"},
            {**FUNCTIONS, "g1": FUNCTIONS["g2"], "g2": FUNCTIONS["g1"]},
            {**FUNCTIONS, "gbl": "Copper,L2,Bot"},
            {**FUNCTIONS, "gbr": FUNCTIONS["g1"]},
        ]
        for functions in cases:
            with self.subTest(functions=functions), self.assertRaises(ValueError):
                self.execute(functions=functions)
            self.assertFalse(self.output.exists())

    def test_bad_drill(self):
        for drill in [DRILL.replace("1,4", "1,2"),
                      DRILL.replace("X98.000", "X98.001"),
                      DRILL.replace("T1C0.4", "T1C0.5"),
                      DRILL.replace("ViaDrill", "ComponentDrill"),
                      DRILL.replace("M30", "")]:
            with self.subTest(drill=drill), self.assertRaises(ValueError):
                self.execute(drill=drill)
            self.assertFalse(self.output.exists())

    def test_blocking_drc(self):
        for findings in [[{"severity": "error", "type": "other"}],
                         [{"severity": "warning", "type": "clearance"}],
                         [{"type": "other"}]]:
            with self.subTest(findings=findings), self.assertRaises(ValueError):
                self.execute(findings=findings)
            self.assertFalse(self.output.exists())
        with self.assertRaises(ValueError):
            self.execute(unconnected=[{}])
        self.assertFalse(self.output.exists())

    def test_hash_mismatch(self):
        self.board.write_text("changed")
        with self.assertRaises(ValueError):
            self.execute()
        self.assertFalse(self.output.exists())

    def test_legacy_default_still_two_layers(self):
        with self.assertRaises(ValueError):
            parse_via_drills(DRILL)
        self.assertEqual(sum(parse_via_drills(DRILL.replace("1,4", "1,2")).values()), 1)
        self.plot_files(self.root)
        paths = sorted(p for p in self.root.iterdir() if p.is_file())
        self.assertEqual(len(audit_four_layer_review_plots(paths, front_paste=True, solder_mask=True, silkscreen=True)), 10)
        no_silk = [p for p in paths if p.suffix not in (".gto", ".gbo")]
        self.assertEqual(len(audit_four_layer_review_plots(no_silk, front_paste=True, solder_mask=True)), 8)
        with self.assertRaises(ValueError):
            audit_four_layer_review_plots(paths, front_paste=True, solder_mask=True)
        copper_paste = [p for p in no_silk if p.suffix not in (".gts", ".gbs")]
        self.assertEqual(len(audit_four_layer_review_plots(copper_paste, front_paste=True)), 6)
        with self.assertRaises(ValueError):
            audit_four_layer_review_plots(paths)
        self.assertEqual(len(audit_four_layer_review_plots([p for p in copper_paste if p.suffix != ".gtp"])), 5)
        with self.assertRaises(ValueError):
            audit_fabrication_plot_files(paths, LAYERS + ["Edge.Cuts"])
