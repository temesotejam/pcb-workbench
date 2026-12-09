import copy
import unittest

from scripts.numbered_paste_audit import audit_rectangular_paste


def inventory():
    paste = [{"x": -8, "y": -3, "shape": "rect", "width": .77,
              "height": .42, "rotation": 0},
             {"x": 8, "y": 3, "shape": "rect", "width": .77,
              "height": .42, "rotation": 90}]
    return {"orderReady": False, "assemblyVerified": False, "issues": [],
            "components": [{"ref": "U1", "paste": paste,
                            "expectedPasteCenters": 2, "matchedPasteCenters": 2}]}


def plot():
    return "\n".join([
        "%TF.FileFunction,Paste,Top*%", "%TF.FilePolarity,Positive*%",
        "%FSLAX46Y46*%", "%MOMM*%", "%LPD*%",
        "%ADD10R,0.77X0.42*%", "%ADD11R,0.42X0.77*%",
        "D10*", "X92000000Y-103000000D03*",
        "D11*", "X108000000Y-97000000D03*", "M02*"])


class NumberedPasteAuditTest(unittest.TestCase):
    def test_two_rotations(self):
        source = inventory()
        before = copy.deepcopy(source)
        result = audit_rectangular_paste(source, plot())
        self.assertEqual(result["rectangularFlashes"], 2)
        self.assertEqual(result["maxCenterErrorMm"], 0)
        self.assertEqual(result["maxAxisSizeErrorMm"], 0)
        self.assertFalse(result["stencilQualified"])
        self.assertFalse(result["orderReady"])
        self.assertEqual(source, before)
        close = plot().replace("X92000000", "X92000500")
        self.assertAlmostEqual(audit_rectangular_paste(source, close)["maxCenterErrorMm"], .0005)

    def test_reject_plot_discrepancies(self):
        for bad in (
            plot().replace("0.42X0.77", "0.77X0.42"),
            plot().replace("X92000000", "X92002000"),
            plot().replace("X108000000Y-97000000D03*\n", ""),
            plot().replace("M02*", "X108000000Y-97000000D03*\nM02*"),
            plot().replace("Positive", "Negative"),
            plot().replace("Paste,Top", "Paste,Bot"),
            plot().replace("%ADD10R,0.77X0.42*%", "%ADD10C,0.77*%"),
            plot().replace("D11*", "D11*\nG01*\nX108000000Y-97000000D01*"),
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                audit_rectangular_paste(inventory(), bad)

    def test_reject_invalid_inventory(self):
        for key, value in (("rotation", 45), ("width", 0), ("x", float("nan")),
                           ("shape", "oval"), ("height", True)):
            source = inventory()
            source["components"][0]["paste"][0][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                audit_rectangular_paste(source, plot())
        source = inventory()
        source["issues"].append("incomplete")
        with self.assertRaises(ValueError):
            audit_rectangular_paste(source, plot())
        source = inventory()
        source["components"][0]["matchedPasteCenters"] = 1
        with self.assertRaises(ValueError):
            audit_rectangular_paste(source, plot())
