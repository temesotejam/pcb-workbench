import pathlib
import tempfile
import unittest
from scripts.drill_audit import (audit_manual_via_drills, audit_component_drills, audit_mixed_drills,
                                 audit_classified_drills)

HEADER = """M48
; FORMAT={-:-/ absolute / metric / decimal}
; #@! TF.FileFunction,MixedPlating,1,2
FMAT,2
METRIC
"""
VIA = "; #@! TA.AperFunction,Plated,PTH,ViaDrill\n"
DRILL = HEADER + VIA + "T1C0.350\n" + VIA + "T2C0.400\n%\nG90\nG05\nT1\nX98.0Y-98.0\nT2\nX98.0Y-102.0\nM30\n"
EXPECTED = [{"x": -2, "y": -2, "drill": .4}, {"x": -2, "y": 2, "drill": .35}]


class DrillAuditTest(unittest.TestCase):
    def audit(self, text, expected=EXPECTED):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / "board.drl"
            path.write_text(text)
            return audit_manual_via_drills([path], expected)

    def test_exact(self):
        self.assertEqual(self.audit(DRILL)["platedViaHoles"], 2)

    def test_empty(self):
        self.assertEqual(self.audit(HEADER + "%\nG90\nG05\nM30\n", [])["platedViaHoles"], 0)

    def test_wrong_diameter(self):
        with self.assertRaisesRegex(ValueError, "parity mismatch"):
            self.audit(DRILL.replace("0.350", "0.351"))

    def test_wrong_coordinate(self):
        with self.assertRaisesRegex(ValueError, "parity mismatch"):
            self.audit(DRILL.replace("Y-102.0", "Y-102.001"))

    def test_missing_and_extra(self):
        for modified in [DRILL.replace("X98.0Y-98.0\n", ""), DRILL.replace("X98.0Y-98.0\n", "X98.0Y-98.0\n" * 2)]:
            with self.subTest(modified=modified), self.assertRaisesRegex(ValueError, "parity mismatch"):
                self.audit(modified)

    def test_unplated(self):
        with self.assertRaisesRegex(ValueError, "plated through-via"):
            self.audit(DRILL.replace("Plated,PTH,ViaDrill", "NonPlated,NPTH,ComponentDrill"))

    def test_unsupported_commands(self):
        for modified in [DRILL.replace("G90", "G91"), DRILL.replace("METRIC", "INCH"), DRILL.replace("X98.0Y-98.0", "G85X98.0Y-98.0"), DRILL.replace("M30", "")]:
            with self.subTest(modified=modified), self.assertRaises(ValueError):
                self.audit(modified)

    def test_missing_file(self):
        with self.assertRaisesRegex(ValueError, "exactly one"):
            audit_manual_via_drills([], EXPECTED)

    def test_corrupt_drill_blocks_manufacturing(self):
        import json
        from unittest.mock import patch
        from scripts.fabricate import process
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            dest = root / "projects" / "sample"
            (dest / "draft").mkdir(parents=True)
            (dest / "draft" / "Gerber.zip").write_text("stale")
            (dest / "project.json").write_text(json.dumps({
                "status": "preview", "errors": [], "files": [], "parts": [],
                "expectedViaDrills": EXPECTED, "draftFiles": ["draft/Gerber.zip"]
            }))
            meta = root / "meta.json"
            meta.write_text(json.dumps({"id": "sample", "layers": ["F.Cu", "B.Cu", "Edge.Cuts"]}))
            def fake_run(cmd, log):
                target = pathlib.Path(cmd[cmd.index("-o")+1])
                if cmd[1] == "erc":
                    target.write_text('{"sheets":[{"violations":[]}]}')
                elif cmd[1] == "drc":
                    target.write_text('{"violations":[]}')
                elif cmd[2] == "gerbers":
                    for name, tag in [("board-F_Cu.gbr", "Copper,L1,Top,Signal"),
                                      ("board-B_Cu.gbr", "Copper,L2,Bot,Signal"),
                                      ("board-Edge_Cuts.gbr", "Profile,NP")]:
                        (target / name).write_text("%TF.FileFunction," + tag + "*%\nM02*\n")
                elif cmd[2] == "drill":
                    (target / "board.drl").write_text(DRILL.replace("0.350", "0.351"))
                return 0
            with patch("scripts.fabricate.run", side_effect=fake_run):
                self.assertFalse(process(root, meta))
            summary = json.loads((dest / "project.json").read_text())
            self.assertEqual(summary["status"], "blocked")
            self.assertFalse(summary["orderReady"])
            self.assertNotIn("draftFiles", summary)
            self.assertFalse((dest / "draft").exists())
            self.assertTrue(any("Plated via drill parity mismatch" in b for b in summary["blockers"]))


class ComponentDrillAuditTest(unittest.TestCase):
    def audit(self, text, expected):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / "board.drl"
            path.write_text(text)
            return audit_component_drills([path], expected)

    def test_component_and_via_contracts_are_distinct(self):
        component = DRILL.replace("ViaDrill", "ComponentDrill")
        expected = [dict(p, ref="J1", pin=str(i+1)) for i,p in enumerate(EXPECTED)]
        self.assertEqual(self.audit(component, expected)["platedComponentHoles"], 2)
        with self.assertRaisesRegex(ValueError, "component drill"):
            self.audit(DRILL, expected)
        with self.assertRaisesRegex(ValueError, "parity mismatch"):
            self.audit(component.replace("0.350", "0.351"), expected)
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            self.audit(component, [expected[0], expected[0]])

    def test_reject_unplated_missing_and_extra(self):
        component = DRILL.replace("ViaDrill", "ComponentDrill")
        expected = [dict(p, ref="J1", pin=str(i+1)) for i,p in enumerate(EXPECTED)]
        for modified in [component.replace("Plated,PTH", "NonPlated,NPTH"),
                         component.replace("X98.0Y-98.0\n", ""),
                         component.replace("X98.0Y-98.0\n", "X98.0Y-98.0\n"*2)]:
            with self.subTest(modified=modified), self.assertRaises(ValueError):
                self.audit(modified, expected)


class MixedDrillAuditTest(unittest.TestCase):
    # Deliberately identical diameters: tool classification, not size, distinguishes holes.
    component = {"ref": "J1", "pin": "1", "x": -2, "y": 2, "drill": .35}
    via = {"net": "N1", "x": -2, "y": -2, "drill": .35, "diameter": .7}
    plot = (HEADER + VIA.replace("ViaDrill", "ComponentDrill") + "T1C0.350\n"
            + VIA + "T2C0.350\n%\nG90\nG05\nT1\nX98.0Y-98.0\nT2\nX98.0Y-102.0\nM30\n")

    def audit(self, plot, components=None, vias=None):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / "board.drl"
            path.write_text(plot)
            return audit_mixed_drills([path], [self.component] if components is None else components,
                                      [self.via] if vias is None else vias)

    def test_classified_equal_diameters(self):
        result = self.audit(self.plot)
        self.assertEqual((result["platedComponentHoles"], result["platedViaHoles"]), (1, 1))
        self.assertFalse(result["orderReady"])
        self.assertFalse(result["platingQualified"])

    def test_reject_misclassified_and_corrupt_hits(self):
        for modified in (
            self.plot.replace("ComponentDrill", "ViaDrill"),
            self.plot.replace("Plated,PTH,ViaDrill", "NonPlated,NPTH,ViaDrill"),
            self.plot.replace("T2C0.350", "T2C0.351"),
            self.plot.replace("Y-102.0", "Y-102.001"),
            self.plot.replace("X98.0Y-102.0\n", ""),
            self.plot.replace("X98.0Y-102.0\n", "X98.0Y-102.0\n"*2),
            self.plot.replace("G90", "G91"),
        ):
            with self.subTest(modified=modified), self.assertRaises(ValueError):
                self.audit(modified)

    def test_reject_bad_expectations(self):
        for components, vias in (
            ([], [self.via]), ([self.component], []),
            ([self.component, self.component], [self.via]),
            ([self.component], [dict(self.via, y=2)]),
            ([self.component], [dict(self.via, diameter=.3)]),
            ([self.component], [dict(self.via, x=float("nan"))]),
        ):
            with self.subTest(components=components, vias=vias), self.assertRaises(ValueError):
                self.audit(self.plot, components, vias)

class ClassifiedDrillAuditTest(unittest.TestCase):
    component = MixedDrillAuditTest.component
    via = MixedDrillAuditTest.via
    empty = HEADER + "%\nG90\nG05\nM30\n"
    component_plot = HEADER + VIA.replace("ViaDrill", "ComponentDrill") + "T1C0.350\n%\nG90\nG05\nT1\nX98.0Y-98.0\nM30\n"
    via_plot = HEADER + VIA + "T1C0.350\n%\nG90\nG05\nT1\nX98.0Y-102.0\nM30\n"

    def audit(self, plot, components, vias, hole_class):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / "board.drl"
            path.write_text(plot)
            return audit_classified_drills([path], components, vias, hole_class=hole_class)

    def test_half_micron_coordinate_ties(self):
        # Real KiCad CI printed 102.567 for the exact 102.5675 mm model coordinate.
        # Both equally near grid points are valid, with no tolerance away from ties.
        for layers in (2, 4):
            header = HEADER.replace("MixedPlating,1,2", f"MixedPlating,1,{layers}")
            via = dict(self.via, x=2.5675, y=-0.0005, drill=.4)
            with tempfile.TemporaryDirectory() as d:
                path = pathlib.Path(d) / "board.drl"
                def audit(points, rows=None, tool="ViaDrill", diameter="0.400"):
                    path.write_text(header + VIA.replace("ViaDrill", tool) +
                                    f"T1C{diameter}\n%\nG90\nG05\nT1\n" +
                                    points + "M30\n")
                    return audit_classified_drills([path], [], [via] if rows is None else rows,
                                                    hole_class="via-only", copper_layers=layers)
                for x in ("102.567", "102.568"):
                    for y in ("-100.000", "-100.001"):
                        with self.subTest(layers=layers, x=x, y=y):
                            self.assertEqual(audit(f"X{x}Y{y}\n")["platedViaHoles"], 1)
                good = "X102.567Y-100.000\n"
                for bad in ("X102.566Y-100.000\n", "X102.569Y-100.000\n",
                            "X102.567Y-100.002\n", "", good * 2,
                            good + "X102.568Y-100.001\n"):
                    with self.subTest(layers=layers, bad=bad), self.assertRaisesRegex(ValueError, "parity mismatch"):
                        audit(bad)
                with self.assertRaisesRegex(ValueError, "parity mismatch"):
                    audit(good, diameter="0.401")
                with self.assertRaisesRegex(ValueError, "parity mismatch"):
                    audit(good, tool="ComponentDrill")
                with self.assertRaisesRegex(ValueError, "parity mismatch"):
                    audit(good, [dict(via, x=2.567501)])
                with self.assertRaisesRegex(ValueError, "parity mismatch"):
                    audit("X102.568Y-100.000\n", [dict(via, x=2.567499)])
                with self.assertRaisesRegex(ValueError, "ambiguous quantization"):
                    audit(good, [via, dict(via, x=2.567, y=0)])

    def test_explicit_four_layer_classified_drill(self):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / "board.drl"
            original = MixedDrillAuditTest.plot
            four = original.replace("MixedPlating,1,2", "MixedPlating,1,4")
            path.write_text(four)
            result = audit_classified_drills([path], [self.component], [self.via],
                                             hole_class="mixed", copper_layers=4)
            self.assertEqual((result["platedComponentHoles"], result["platedViaHoles"]), (1, 1))
            self.assertFalse(result["orderReady"])
            with self.assertRaisesRegex(ValueError, "file function"):
                audit_classified_drills([path], [self.component], [self.via], hole_class="mixed")
            for bad in (original, four.replace("Y-102.0", "Y-102.001"),
                        four.replace("ComponentDrill", "ViaDrill")):
                path.write_text(bad)
                with self.assertRaises(ValueError):
                    audit_classified_drills([path], [self.component], [self.via],
                                            hole_class="mixed", copper_layers=4)

    def test_all_explicit_classes(self):
        for plot, components, vias, kind in (
                (self.empty, [], [], "drill-free"),
                (self.via_plot, [], [self.via], "via-only"),
                (self.component_plot, [self.component], [], "component-only"),
                (MixedDrillAuditTest.plot, [self.component], [self.via], "mixed")):
            with self.subTest(kind=kind):
                result = self.audit(plot, components, vias, kind)
                self.assertEqual(result["holeClass"], kind)
                self.assertEqual(result["platedComponentHoles"], len(components))
                self.assertEqual(result["platedViaHoles"], len(vias))
                self.assertFalse(result["orderReady"])
                self.assertFalse(result["platingQualified"])

    def test_reject_wrong_class_or_plot(self):
        for plot, components, vias, kind in (
                (self.empty, [], [], "mixed"),
                (self.empty, [], [], None),
                (self.empty, [], [self.via], "drill-free"),
                (self.via_plot, [], [], "drill-free"),
                (HEADER + VIA + "T1C0.350\n%\nG90\nG05\nM30\n", [], [], "drill-free"),
                (self.empty, [], [self.via], "via-only"),
                (self.via_plot.replace("ViaDrill", "ComponentDrill"), [], [self.via], "via-only"),
                (self.via_plot.replace("Y-102.0", "Y-102.001"), [], [self.via], "via-only"),
                (self.via_plot.replace("0.350", "0.351"), [], [self.via], "via-only"),
                (self.via_plot, [], [self.via, self.via], "via-only"),
                (self.component_plot.replace("ComponentDrill", "ViaDrill"), [self.component], [], "component-only")):
            with self.subTest(kind=kind, plot=plot), self.assertRaises(ValueError):
                self.audit(plot, components, vias, kind)
        with self.assertRaises(ValueError):
            audit_classified_drills([], [], [], hole_class="drill-free")

    def test_cli_explicit_envelope(self):
        import json
        import subprocess
        import sys
        with tempfile.TemporaryDirectory() as d:
            pathlib.Path(d, "board.drl").write_text(self.via_plot)
            script = pathlib.Path(__file__).resolve().parents[1] / "scripts/verify_round_tht_drills.py"
            request = {"components": [], "vias": [self.via], "holeClass": "via-only"}
            result = subprocess.run([sys.executable, str(script), d], input=json.dumps(request),
                                    text=True, capture_output=True, check=True)
            self.assertEqual(json.loads(result.stdout)["holeClass"], "via-only")
            del request["holeClass"]
            result = subprocess.run([sys.executable, str(script), d], input=json.dumps(request),
                                    text=True, capture_output=True)
            self.assertNotEqual(result.returncode, 0)
