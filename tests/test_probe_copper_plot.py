import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from scripts.probe_copper_plot import audit_plot_files, validate_vias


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

    def test_via_expectations(self):
        via = {"x": 1, "y": -2, "drill": .3}
        self.assertEqual(validate_vias({"vias": 1, "expectedViaDrills": [via]}), [via])
        for bad in ([], [dict(via, drill=0)], [dict(via, x=float("nan"))],
                    [dict(via, y=True)], [dict(via, other=1)], [via, via]):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                validate_vias({"vias": 1, "expectedViaDrills": bad})
