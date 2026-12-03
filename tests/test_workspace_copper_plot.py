import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from scripts.workspace_copper_plot import check_findings, plot, sha
from scripts.probe_copper_plot import audit_plot_files


WARNING = {"severity": "warning", "type": "lib_footprint_issues",
           "description": "The current configuration does not include the footprint library 'PCBWB'"}


class WorkspaceCopperPlotTest(unittest.TestCase):
    def test_drc_gate(self):
        check_findings({"violations": [], "unconnected_items": []})
        check_findings({"violations": [WARNING], "unconnected_items": []})
        for finding in (dict(WARNING, severity="error"), dict(WARNING, severity="exclusion"),
                        dict(WARNING, type="clearance"), dict(WARNING, description="other"), None):
            with self.subTest(finding=finding), self.assertRaises(ValueError):
                check_findings({"violations": [finding], "unconnected_items": []})
        for drc in ({"violations": [], "unconnected_items": [{}]}, {"violations": []}):
            with self.assertRaises(ValueError):
                check_findings(drc)

    def test_plot_transaction(self):
        for count, mask_paste, silk in ((0, False, False), (1, False, False), (0, True, False), (1, True, False), (0, True, True), (1, True, True)):
            with self.subTest(count=count, mask_paste=mask_paste, silk=silk), TemporaryDirectory() as tmp:
                root = Path(tmp)
                board = root / "reference.kicad_pcb"
                rules = root / "reference.kicad_dru"
                drc = root / "drc.json"
                board.write_text("board")
                rules.write_text("rules")
                drc.write_text(json.dumps({"violations": [WARNING], "unconnected_items": []}))
                request = {"boardSha256": sha(board), "rulesSha256": sha(rules),
                           "drcSha256": sha(drc), "vias": count, "maskPaste": mask_paste, "silkscreen": silk,
                           "expectedViaDrills": [{"x": 1, "y": 2, "drill": .3}] if count else []}
                (root / "plot-request.json").write_text(json.dumps(request))
                def fake_run(args, **kwargs):
                    out = Path(args[args.index("-o") + 1])
                    if "gerbers" in args:
                        layers = [("reference-F_Cu.gtl", "Copper,L1,Top"),
                                  ("reference-B_Cu.gbl", "Copper,L2,Bot"),
                                  ("reference-Edge_Cuts.gm1", "Profile,NP")]
                        expected = "F.Cu,B.Cu,Edge.Cuts"
                        if mask_paste:
                            layers += [("reference-F_Mask.gts", "Soldermask,Top"),
                                       ("reference-B_Mask.gbs", "Soldermask,Bot"),
                                       ("reference-F_Paste.gtp", "Paste,Top")]
                            expected += ",F.Mask,B.Mask,F.Paste"
                        if silk:
                            layers += [("reference-F_Silkscreen.gto", "Legend,Top"),
                                       ("reference-B_Silkscreen.gbo", "Legend,Bot")]
                            expected += ",F.SilkS,B.SilkS"
                        self.assertEqual(args[args.index("--layers") + 1], expected)
                        for name, function in layers:
                            (out / name).write_text("%TF.FileFunction," + function + "*%\nM02*\n")
                    else:
                        text = ("M48\n; FORMAT={-:-/ absolute / metric / decimal}\n"
                                "; #@! TF.FileFunction,MixedPlating,1,2\nFMAT,2\nMETRIC\n")
                        if count:
                            text += "; #@! TA.AperFunction,Plated,PTH,ViaDrill\nT1C0.3\n"
                        text += "%\nG90\nG05\n"
                        if count:
                            text += "T1\nX101Y-98\n"
                        (out / "reference.drl").write_text(text + "M30\n")
                with patch("scripts.workspace_copper_plot.subprocess.run", side_effect=fake_run) as run:
                    result = plot(root)
                    self.assertEqual(run.call_count, 2)
                    self.assertEqual(result["drillParity"]["platedViaHoles"], count)
                    keys = {"top", "bottom", "outline"}
                    if mask_paste:
                        keys.update({"topMask", "bottomMask", "topPaste"})
                    if silk:
                        keys.update({"topSilk", "bottomSilk"})
                    self.assertEqual(set(result["layers"]), keys)
                    for name, digest in result["files"].items():
                        self.assertEqual(sha(root / "plots" / name), digest)
                board.write_text("tampered")
                with patch("scripts.workspace_copper_plot.subprocess.run") as run:
                    with self.assertRaisesRegex(ValueError, "changed after DRC"):
                        plot(root)
                    run.assert_not_called()

    def test_mask_paste_layer_rejections(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            names = {"top.gtl": "Copper,L1,Top", "bottom.gbl": "Copper,L2,Bot",
                     "outline.gm1": "Profile,NP", "top.gts": "Soldermask,Top",
                     "bottom.gbs": "Soldermask,Bot", "top.gtp": "Paste,Top"}
            def write(name, function):
                (root / name).write_text("%TF.FileFunction," + function + "*%\nM02*\n")
            for name, function in names.items():
                write(name, function)
            paths = sorted(root.iterdir())
            self.assertEqual(len(audit_plot_files(paths, mask_paste=True)), 6)
            with self.assertRaises(ValueError):
                audit_plot_files(paths)
            for name in ("top.gts", "bottom.gbs", "top.gtp"):
                with self.subTest(missing=name), self.assertRaises(ValueError):
                    audit_plot_files([p for p in paths if p.name != name], mask_paste=True)
            write("top.gts", "Soldermask,Bot")
            with self.assertRaises(ValueError):
                audit_plot_files(paths, mask_paste=True)
            write("top.gts", names["top.gts"])
            write("duplicate.gbr", "Paste,Top")
            with self.assertRaises(ValueError):
                audit_plot_files(sorted(root.iterdir()), mask_paste=True)
            (root / "duplicate.gbr").unlink()
            (root / "top.gtp").write_text("%TF.FileFunction,Paste,Top*%\n")
            with self.assertRaises(ValueError):
                audit_plot_files(paths, mask_paste=True)
