import json
import pathlib
import tempfile
import unittest
from unittest.mock import patch

from scripts.fabricate import fabrication_layers, process
from scripts.probe_copper_plot import audit_fabrication_plot_files


LAYERS = ["F.Cu", "B.Cu", "F.Paste", "B.Paste", "F.Mask", "B.Mask",
          "F.SilkS", "B.SilkS", "Edge.Cuts"]


class FabricationLayerTests(unittest.TestCase):
    def test_generated_profile_is_authoritative(self):
        self.assertEqual(fabrication_layers({"fabricationLayers": LAYERS}, {"id": "native"}), LAYERS)
        self.assertEqual(fabrication_layers({"fabricationLayers": LAYERS}, {"layers": ["F.Cu"]}), LAYERS)
        self.assertEqual(fabrication_layers({}, {"layers": LAYERS}), LAYERS)

    def test_invalid_profile_never_falls_back(self):
        for invalid in (None, [], "F.Cu", ["F.Cu", "F.Cu"], ["F.Cu,B.Cu"], [" F.Cu"], [1]):
            with self.subTest(invalid=invalid):
                with self.assertRaisesRegex(ValueError, "layer profile"):
                    fabrication_layers({"fabricationLayers": invalid}, {"layers": LAYERS})
        with self.assertRaisesRegex(ValueError, "layer profile"):
            fabrication_layers({}, {})

    def test_missing_profile_blocks_and_removes_stale_export(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            dest = root / "projects" / "native"
            dest.mkdir(parents=True)
            meta = root / "input.json"
            meta.write_text(json.dumps({"id": "native"}))
            summary = dest / "project.json"
            summary.write_text(json.dumps({"status": "preview", "errors": [],
                                           "files": [], "draftFiles": ["draft/Gerber.zip"]}))
            draft = dest / "draft"
            draft.mkdir()
            (draft / "Gerber.zip").write_text("stale")
            with patch("scripts.fabricate.run") as run:
                self.assertFalse(process(root, meta))
                run.assert_not_called()
            self.assertFalse(draft.exists())
            output = json.loads(summary.read_text())
            self.assertEqual(output["status"], "blocked")
            self.assertFalse(output["orderReady"])
            self.assertNotIn("draftFiles", output)
            self.assertIn("Missing or invalid fabrication layer profile",
                          json.loads((dest / "validation.json").read_text())["blockers"])


class FabricationPlotTests(unittest.TestCase):
    # Synthetic X2 headers exercise the gate, not real copper geometry.
    FILES = {
        "F.Cu": ("board-F_Cu.gtl", "Copper,L1,Top,Signal"),
        "B.Cu": ("board-B_Cu.gbl", "Copper,L2,Bot,Signal"),
        "F.Paste": ("board-F_Paste.gtp", "Paste,Top"),
        "B.Paste": ("board-B_Paste.gbp", "Paste,Bot"),
        "F.Mask": ("board-F_Mask.gts", "Soldermask,Top"),
        "B.Mask": ("board-B_Mask.gbs", "Soldermask,Bot"),
        "F.SilkS": ("board-F_Silkscreen.gto", "Legend,Top"),
        "B.SilkS": ("board-B_Silkscreen.gbo", "Legend,Bot"),
        "Edge.Cuts": ("board-Edge_Cuts.gm1", "Profile,NP"),
    }

    def write_plots(self, root):
        for name, tag in self.FILES.values():
            (root / name).write_text("%TF.FileFunction," + tag + "*%\nM02*\n", encoding="ascii")
        (root / "board.drl").write_text("M30\n")
        (root / "board-job.gbrjob").write_text("{}")

    def test_complete_and_generic_suffix(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            self.write_plots(root)
            result = audit_fabrication_plot_files(sorted(root.iterdir()), LAYERS)
            self.assertEqual(set(result), set(LAYERS))
            self.assertEqual(result["B.Paste"]["file"], "board-B_Paste.gbp")
            self.assertRegex(result["F.Cu"]["sha256"], r"^[0-9a-f]{64}$")
            (root / "board-F_Cu.gtl").rename(root / "top.gbr")
            self.assertEqual(audit_fabrication_plot_files(list(root.iterdir()), LAYERS)["F.Cu"]["file"], "top.gbr")

    def test_missing_each_layer(self):
        for layer, (name, _) in self.FILES.items():
            with self.subTest(layer=layer), tempfile.TemporaryDirectory() as td:
                root = pathlib.Path(td)
                self.write_plots(root)
                (root / name).unlink()
                with self.assertRaisesRegex(ValueError, "Incomplete fabrication"):
                    audit_fabrication_plot_files(list(root.iterdir()), LAYERS)

    def test_swapped_duplicate_truncated_and_unknown_stackup(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            self.write_plots(root)
            top = root / "board-F_Cu.gtl"
            original = top.read_text()
            top.write_text(original.replace("L1,Top", "L2,Bot"))
            with self.assertRaises(ValueError):
                audit_fabrication_plot_files([top], LAYERS)
            top.write_text(original.replace("M02*", ""))
            with self.assertRaisesRegex(ValueError, "terminator"):
                audit_fabrication_plot_files(list(root.iterdir()), LAYERS)
            top.write_text(original)
            (root / "duplicate.gbr").write_text(original)
            with self.assertRaisesRegex(ValueError, "duplicate"):
                audit_fabrication_plot_files(list(root.iterdir()), LAYERS)
            with self.assertRaisesRegex(ValueError, "layer profile"):
                audit_fabrication_plot_files([], LAYERS + ["In1.Cu"])

    def test_missing_bottom_paste_blocks_bundle(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            dest = root / "projects" / "native"
            dest.mkdir(parents=True)
            meta = root / "input.json"
            meta.write_text(json.dumps({"id": "native", "layers": LAYERS}))
            (dest / "project.json").write_text(json.dumps({
                "status": "preview", "errors": [], "files": [], "parts": [],
                "gerberLayerParity": {"stale": True}
            }))
            def fake_run(cmd, log):
                out = pathlib.Path(cmd[cmd.index("-o") + 1])
                if cmd[1] == "erc":
                    out.write_text('{"sheets":[{"violations":[]}]}')
                elif cmd[1] == "drc":
                    out.write_text('{"violations":[],"unconnected_items":[],"schematic_parity":[]}')
                elif cmd[2] == "gerbers":
                    self.write_plots(out)
                    (out / "board-B_Paste.gbp").unlink()
                elif cmd[2] == "pos":
                    out.write_text("Ref,PosX,PosY,Rot,Side\n")
                return 0
            with patch("scripts.fabricate.run", side_effect=fake_run):
                self.assertFalse(process(root, meta))
            result = json.loads((dest / "project.json").read_text())
            self.assertEqual(result["status"], "blocked")
            self.assertFalse(result["orderReady"])
            self.assertNotIn("gerberLayerParity", result)
            self.assertFalse((dest / "draft").exists())
            self.assertIn("Incomplete fabrication Gerber layer set", result["blockers"])


if __name__ == "__main__":
    unittest.main()
