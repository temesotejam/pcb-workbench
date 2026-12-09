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


    def test_mask_paste_review_plot_modes(self):
        import json
        from unittest.mock import patch
        from scripts.probe_copper_plot import plot_review

        spec = {
            "F.Cu": ("board-F_Cu.gtl", "Copper,L1,Top"),
            "B.Cu": ("board-B_Cu.gbl", "Copper,L2,Bot"),
            "Edge.Cuts": ("board-Edge_Cuts.gm1", "Profile,NP"),
            "F.Mask": ("board-F_Mask.gts", "Soldermask,Top"),
            "B.Mask": ("board-B_Mask.gbs", "Soldermask,Bot"),
            "F.Paste": ("board-F_Paste.gtp", "Paste,Top"),
        }
        for mode in (False, True):
            for omit in (None, "F.Paste" if mode else "F.Cu"):
                with self.subTest(mode=mode, omit=omit), TemporaryDirectory() as d:
                    root = Path(d)
                    source = root / "0-0"
                    source.mkdir()
                    (source / "board.kicad_pcb").write_text("fixture", encoding="ascii")
                    (source / "drc.json").write_text("{}", encoding="ascii")
                    (source / "parity.json").write_text(
                        json.dumps({"vias": 0, "expectedViaDrills": []}), encoding="ascii")
                    layouts = [{"rotations": [0, 0], "blockingFindings": 0}]

                    def export(command, **kwargs):
                        self.assertTrue(kwargs["check"])
                        if command[3] == "gerbers":
                            requested = command[command.index("--layers") + 1].split(",")
                            self.assertEqual(set(requested), set(spec) if mode else
                                             {"F.Cu", "B.Cu", "Edge.Cuts"})
                            out = Path(command[command.index("-o") + 1])
                            for layer in requested:
                                if layer != omit:
                                    filename, function = spec[layer]
                                    (out / filename).write_text(
                                        "%TF.FileFunction," + function + "*%\nM02*\n", encoding="ascii")
                        else:
                            self.assertEqual(command[3], "drill")

                    dest = root / ("MASK-PASTE-REVIEW-NOT-FOR-ORDER" if mode else
                                   "COPPER-REVIEW-NOT-FOR-ORDER")
                    with patch("scripts.probe_copper_plot.subprocess.run", side_effect=export) as run:
                        with self.assertRaisesRegex(ValueError, "Blocking"):
                            plot_review(root, [{"blockingFindings": 1}], mask_paste=mode)
                        run.assert_not_called()
                        if omit:
                            with self.assertRaisesRegex(ValueError, "Incomplete"):
                                plot_review(root, layouts, mask_paste=mode)
                            self.assertFalse(dest.exists())
                        else:
                            result = plot_review(root, layouts, mask_paste=mode)
                            self.assertFalse(result["orderReady"])
                            self.assertFalse(result["assemblyVerified"])
                            self.assertEqual(len(result["layouts"][0]["layers"]), 6 if mode else 3)
                            self.assertEqual(result["layouts"][0]["drillParity"]["platedViaHoles"], 0)
                            self.assertTrue((dest / "DO_NOT_ORDER.txt").is_file())
                            self.assertEqual(json.loads((dest / "manifest.json").read_text()), result)
                            with self.assertRaisesRegex(ValueError, "existing"):
                                plot_review(root, layouts, mask_paste=mode)
