import copy
import unittest

from scripts.numbered_mask_audit import audit_mask_plot


def inventory():
    mask = [{"pin": "1", "shape": "rect", "x": -8, "y": -3,
             "width": 1.1, "height": .6, "rotation": 0},
            {"pin": "2", "shape": "rect", "x": 8, "y": 3,
             "width": 1.1, "height": .6, "rotation": 90}]
    return {"orderReady": False, "assemblyVerified": False, "issues": [],
            "components": [{"ref": "U1", "mask": mask,
                            "maskPins": ["1", "2"], "missingMaskPins": []}]}


def plot(side="Top"):
    lines = ["%TF.FileFunction,Soldermask," + side + "*%",
             "%TF.FilePolarity,Negative*%", "%FSLAX46Y46*%", "%MOMM*%", "%LPD*%"]
    if side == "Top":
        lines += ["%ADD10R,1.1X0.6*%", "%ADD11R,0.6X1.1*%",
                  "D10*", "X92000000Y-103000000D03*",
                  "D11*", "X108000000Y-97000000D03*"]
    return "\n".join(lines + ["M02*"])


class NumberedMaskAuditTest(unittest.TestCase):
    def test_both_sides(self):
        source = inventory()
        before = copy.deepcopy(source)
        for side, count in (("Top", 2), ("Bot", 0)):
            result = audit_mask_plot(source, plot(side), side=side, vias=0)
            self.assertEqual(result["rectangularFlashes"], count)
            self.assertEqual(result["maxAxisSizeErrorMm"], 0)
            self.assertEqual(result["maxCenterErrorMm"], 0)
            self.assertFalse(result["maskQualified"])
            self.assertFalse(result["orderReady"])
        self.assertEqual(source, before)

    def test_bad_plot(self):
        for bad in (
            plot().replace("Negative", "Positive"),
            plot().replace("Soldermask,Top", "Soldermask,Bot"),
            plot().replace("0.6X1.1", "1.1X0.6"),
            plot().replace("1.1X0.6", "1.2X0.7"),
            plot().replace("X92000000", "X92002000"),
            plot().replace("X108000000Y-97000000D03*\n", ""),
            plot().replace("M02*", "X108000000Y-97000000D03*\nM02*"),
            plot().replace("M02*", "%LPC*%\nM02*"),
            plot().replace("D10*", "D10*\n%TF.FilePolarity,Negative*%"),
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                audit_mask_plot(inventory(), bad, side="Top", vias=0)
        with self.assertRaises(ValueError):
            audit_mask_plot(inventory(), plot().replace("Soldermask,Top", "Soldermask,Bot"),
                            side="Bot", vias=0)

    def test_bad_inventory(self):
        for key, value in (("pin", "3"), ("shape", "oval"), ("width", 0),
                           ("rotation", 45), ("x", float("nan"))):
            source = inventory()
            source["components"][0]["mask"][0][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                audit_mask_plot(source, plot(), side="Top", vias=0)
        for vias in (1, -1, False):
            with self.subTest(vias=vias), self.assertRaises(ValueError):
                audit_mask_plot(inventory(), plot(), side="Top", vias=vias)
        source = inventory()
        source["components"][0]["missingMaskPins"] = ["3"]
        with self.assertRaises(ValueError):
            audit_mask_plot(source, plot(), side="Top", vias=0)
