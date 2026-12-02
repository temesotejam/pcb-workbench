import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from scripts.workspace_copper_plot import check_findings, plot, sha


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
        for count in (0, 1):
            with self.subTest(count=count), TemporaryDirectory() as tmp:
                root = Path(tmp)
                board = root / "reference.kicad_pcb"
                rules = root / "reference.kicad_dru"
                drc = root / "drc.json"
                board.write_text("board")
                rules.write_text("rules")
                drc.write_text(json.dumps({"violations": [WARNING], "unconnected_items": []}))
                request = {"boardSha256": sha(board), "rulesSha256": sha(rules),
                           "drcSha256": sha(drc), "vias": count,
                           "expectedViaDrills": [{"x": 1, "y": 2, "drill": .3}] if count else []}
                (root / "plot-request.json").write_text(json.dumps(request))
                def fake_run(args, **kwargs):
                    out = Path(args[args.index("-o") + 1])
                    if "gerbers" in args:
                        for name, function in (("reference-F_Cu.gtl", "Copper,L1,Top"),
                                               ("reference-B_Cu.gbl", "Copper,L2,Bot"),
                                               ("reference-Edge_Cuts.gm1", "Profile,NP")):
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
                    self.assertEqual(set(result["layers"]), {"top", "bottom", "outline"})
                    for name, digest in result["files"].items():
                        self.assertEqual(sha(root / "plots" / name), digest)
                board.write_text("tampered")
                with patch("scripts.workspace_copper_plot.subprocess.run") as run:
                    with self.assertRaisesRegex(ValueError, "changed after DRC"):
                        plot(root)
                    run.assert_not_called()
