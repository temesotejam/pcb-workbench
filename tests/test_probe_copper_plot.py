import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from scripts.probe_copper_plot import audit_plot_files, validate_vias, audit_probe_drills


class ProbeCopperPlotTest(unittest.TestCase):
    def test_exact_layers(self):
        with TemporaryDirectory() as d:
            files = []
            for i, function in enumerate(("Copper,L1,Top", "Copper,L2,Bot", "Profile,NP")):
                p = Path(d) / (str(i) + ".gbr")
                p.write_text("%TF.FileFunction," + function + "*%\nM02*\n", encoding="ascii")
                files.append(p)
            self.assertEqual(set(audit_plot_files(files)), {"top", "bottom", "outline"})
            with self.assertRaises(ValueError):
                audit_plot_files(files[:2])
            for bad in ("Copper,L1,Top", "Copper,L3,Bot", "Soldermask,Top"):
                with self.subTest(bad=bad), self.assertRaises(ValueError):
                    files[2].write_text("%TF.FileFunction," + bad + "*%\nM02*\n", encoding="ascii")
                    audit_plot_files(files)
            files[2].write_text("%TF.FileFunction,Profile,NP*%\n", encoding="ascii")
            with self.assertRaises(ValueError):
                audit_plot_files(files)

    def test_kicad_protel_outputs(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            files = [root / name for name in ("board-F_Cu.gtl", "board-B_Cu.gbl",
                                              "board-Edge_Cuts.gm1")]
            for p, function in zip(files, ("Copper,L1,Top", "Copper,L2,Bot", "Profile,NP")):
                p.write_text("%TF.FileFunction," + function + "*%\nM02*\n", encoding="ascii")
            ancillary = [root / "board.drl", root / "board-job.gbrjob"]
            for p in ancillary:
                p.write_text("fixture", encoding="ascii")
            result = audit_plot_files(files + ancillary)
            self.assertEqual({key: value["file"] for key, value in result.items()},
                             dict(zip(("top", "bottom", "outline"), (p.name for p in files))))
            self.assertEqual(len(result["top"]["sha256"]), 64)
            with self.assertRaisesRegex(ValueError, "Incomplete"):
                audit_plot_files(files[:2] + ancillary)
            with self.assertRaisesRegex(ValueError, "suffix/function mismatch"):
                audit_plot_files([files[0].rename(root / "wrong.gbl"), *files[1:]])
            files[0] = (root / "wrong.gbl").rename(files[0])
            extra = root / "duplicate.gbr"
            extra.write_bytes(files[0].read_bytes())
            with self.assertRaisesRegex(ValueError, "duplicate"):
                audit_plot_files(files + [extra])
            extra = root / "unexpected.gts"
            extra.write_bytes(files[0].read_bytes())
            with self.assertRaisesRegex(ValueError, "Unexpected review plot output"):
                audit_plot_files(files + [extra])
            files[0].write_text("M02*\n", encoding="ascii")
            with self.assertRaisesRegex(ValueError, "Missing Gerber function"):
                audit_plot_files(files)

    def test_via_expectations(self):
        via = {"x": 1, "y": -2, "drill": .3}
        self.assertEqual(validate_vias({"vias": 1, "expectedViaDrills": [via]}), [via])
        for bad in ([], [dict(via, drill=0)], [dict(via, x=float("nan"))],
                    [dict(via, y=True)], [dict(via, other=1)], [via, via]):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                validate_vias({"vias": 1, "expectedViaDrills": bad})


    def test_via_free_expectations_and_drill_export(self):
        self.assertEqual(validate_vias({"vias": 0, "expectedViaDrills": []}), [])
        for count in (-1, False, 0.0, "0"):
            with self.subTest(count=count), self.assertRaises(ValueError):
                validate_vias({"vias": count, "expectedViaDrills": []})
        with TemporaryDirectory() as d:
            root = Path(d)
            self.assertEqual(audit_probe_drills([], [])["platedViaHoles"], 0)
            self.assertTrue(audit_probe_drills([], [])["noDrillFileEmitted"])
            via = {"x": 1, "y": -2, "drill": .3}
            with self.assertRaises(ValueError):
                audit_probe_drills([], [via])
            drill = root / "board.drl"
            header = ("M48\n; FORMAT={-:-/ absolute / metric / decimal}\n"
                      "; #@! TF.FileFunction,MixedPlating,1,2\nFMAT,2\nMETRIC\n")
            drill.write_text(header + "%\nG90\nG05\nM30\n", encoding="ascii")
            self.assertEqual(audit_probe_drills([drill], [])["platedViaHoles"], 0)
            drill.write_text(header + "; #@! TA.AperFunction,Plated,PTH,ViaDrill\n"
                             "T1C0.3\n%\nG90\nG05\nT1\nX101Y-102\nM30\n", encoding="ascii")
            self.assertEqual(audit_probe_drills([drill], [via])["platedViaHoles"], 1)
            with self.assertRaises(ValueError):
                audit_probe_drills([drill], [])
            drill.write_text("invalid", encoding="ascii")
            with self.assertRaises(ValueError):
                audit_probe_drills([drill], [])
