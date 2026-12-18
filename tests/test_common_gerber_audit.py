import unittest
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory
from scripts.mixed_copper_audit import (
    expected_geometry, audit_mixed_paste, audit_mixed_copper, audit_explicit_side_paste,
)


class CommonGerberAuditTests(unittest.TestCase):
    def setUp(self):
        self.smd = dict(ref="R1", pin="1", x=0, y=0, rotation=0,
                        layer="top", shape="rect", width=1, height=2)
        self.tht = dict(ref="J1", pin="1", x=3, y=0, rotation=0,
                        layer="top", shape="circle", radius=1, drill=1)
        self.empty_paste = "%FSLAX46Y46*%\n%MOMM*%\n%LPD*%\nM02*\n"
        self.flash_paste = self.empty_paste.replace(
            "M02*", "%ADD10R,1X2*%\nD10*\nX100000000Y-100000000D03*\nM02*")

    def preview(self, *pads):
        return dict(pads=list(pads), segments=[], ratlines=[])

    def test_common_smd_only_and_legacy_rejection(self):
        p = self.preview(self.smd)
        with self.assertRaisesRegex(ValueError, "round plated pad"):
            expected_geometry(p)
        _, smd, tht, vias = expected_geometry(p, common_mount_review=True)
        self.assertEqual(sum(smd["top"].values()), 1)
        self.assertEqual(smd["bottom"], Counter())
        self.assertEqual(tht, Counter())
        self.assertEqual(vias, Counter())
        self.assertEqual(audit_mixed_paste(smd["top"], self.flash_paste)["padFlashes"], 1)
        with self.assertRaises(ValueError):
            audit_mixed_paste(smd["top"], self.empty_paste, common_mount_review=True)

    def test_tht_only_paste_must_be_present_and_empty(self):
        _, smd, tht, _ = expected_geometry(self.preview(self.tht), common_mount_review=True)
        self.assertEqual(sum(tht.values()), 1)
        self.assertEqual(smd["top"], Counter())
        with self.assertRaises(ValueError):
            audit_mixed_paste(smd["top"], self.empty_paste)
        audit = audit_mixed_paste(smd["top"], self.empty_paste, common_mount_review=True)
        self.assertEqual(audit["padFlashes"], 0)
        self.assertFalse(audit["stencilQualified"])
        self.assertFalse(audit["orderReady"])
        for invalid in (self.flash_paste, "", self.empty_paste.replace("%LPD*%", "%LPC*%")):
            with self.assertRaises(ValueError):
                audit_mixed_paste(smd["top"], invalid, common_mount_review=True)

    def test_mixed_geometry_unchanged(self):
        p = self.preview(self.smd, self.tht)
        self.assertEqual(expected_geometry(p), expected_geometry(p, common_mount_review=True))

    def test_fail_closed(self):
        with self.assertRaises(ValueError):
            expected_geometry(self.preview(), common_mount_review=True)
        with self.assertRaises(ValueError):
            expected_geometry(self.preview(self.smd, self.smd), common_mount_review=True)
        with self.assertRaises(ValueError):
            expected_geometry(self.preview(dict(self.smd, layer="bottom")), common_mount_review=True)
        with self.assertRaises(ValueError):
            expected_geometry(dict(self.preview(self.smd), ratlines=[{}]), common_mount_review=True)
        for options in ({}, {"verify_paste": True}, {"verify_mask": True},
                        {"verify_paste": True, "verify_mask": True}):
            with self.assertRaisesRegex(ValueError, "Common mount review requires"):
                audit_mixed_copper(self.preview(self.smd), [], common_mount_review=True, **options)

    def test_zone_connectivity_geometry_scope(self):
        preview = self.preview(self.smd, self.tht)
        pending = dict(preview, ratlines=[{"net": "GND"}])
        with self.assertRaisesRegex(ValueError, "Unrouted mixed preview"):
            expected_geometry(pending, common_mount_review=True)
        self.assertEqual(
            expected_geometry(pending, common_mount_review=True, filled_zone_nets={"GND"}),
            expected_geometry(preview, common_mount_review=True))
        for ratlines in ([{"net": "VCC"}], [{"net": "GND"}, {"net": "VCC"}], [{}], [None]):
            with self.assertRaisesRegex(ValueError, "Unrouted mixed preview"):
                expected_geometry(dict(preview, ratlines=ratlines),
                                  common_mount_review=True, filled_zone_nets={"GND"})

    def test_explicit_four_layer_geometry(self):
        p = self.preview(self.smd, self.tht)
        p["segments"] = [{"from": {"x": 1, "y": 0}, "to": {"x": 2, "y": 0},
                          "layer": "inner1", "width": .3}]
        p["vias"] = [{"x": 1, "y": 0, "diameter": .7, "drill": .3, "net": "GND"}]
        with self.assertRaisesRegex(ValueError, "Invalid mixed segment"):
            expected_geometry(p, common_mount_review=True)
        tracks, pads, tht, vias = expected_geometry(p, common_mount_review=True, four_layer=True)
        self.assertEqual(set(tracks), {"top", "inner1", "inner2", "bottom"})
        self.assertEqual(sum(tracks["inner1"].values()), 1)
        self.assertEqual(tracks["inner2"], Counter())
        self.assertEqual(pads["inner1"], Counter())
        self.assertEqual(pads["inner2"], Counter())
        self.assertEqual(sum(tht.values()), 1)
        self.assertEqual(sum(vias.values()), 1)
        with self.assertRaisesRegex(ValueError, "Explicit common four-layer"):
            audit_mixed_copper(p, [], four_layer=True)
        with self.assertRaisesRegex(ValueError, "Incomplete four-layer review Gerber set"):
            audit_mixed_copper(p, [], board={"width":30, "height":25},
                               verify_paste=True, verify_mask=True, common_mount_review=True,
                               filled_board="synthetic", four_layer=True)

    def test_full_inventory_cannot_omit_empty_paste(self):
        with self.assertRaisesRegex(ValueError, "Incomplete fabrication Gerber layer set"):
            audit_mixed_copper(self.preview(self.tht), [],
                               board={"width": 30, "height": 25},
                               verify_paste=True, verify_mask=True, common_mount_review=True)

    def test_explicit_bottom_smd_geometry(self):
        bottom = dict(self.smd, layer="bottom", rotation=90)
        for four in (False, True):
            with self.subTest(four=four):
                _, pads, through, _ = expected_geometry(
                    self.preview(bottom), common_mount_review=True,
                    four_layer=four, allow_bottom_smd=True)
                self.assertEqual(pads["top"], Counter())
                self.assertEqual(pads["bottom"], Counter({((100, -100), (2, 1)): 1}))
                self.assertEqual(through, Counter())
        for invalid in (dict(bottom, layer="inner1"), dict(self.tht, layer="bottom")):
            with self.assertRaises(ValueError):
                expected_geometry(self.preview(invalid), common_mount_review=True,
                                  allow_bottom_smd=True)
        with self.assertRaises(ValueError):
            expected_geometry(self.preview(bottom), allow_bottom_smd=True)

    def test_explicit_side_paste_identity(self):
        header = "%TF.FileFunction,Paste,Bot*%\n%TF.FilePolarity,Positive*%\n"
        plot = header + self.flash_paste
        _, pads, _, _ = expected_geometry(
            self.preview(dict(self.smd, layer="bottom")),
            common_mount_review=True, allow_bottom_smd=True)
        self.assertEqual(audit_explicit_side_paste(pads["bottom"], plot, side="Bot")["padFlashes"], 1)
        for invalid in (plot.replace("Paste,Bot", "Paste,Top"),
                        plot.replace("Positive", "Negative"),
                        plot.replace("%TF.FilePolarity,Positive*%\n", ""),
                        header + plot,
                        plot.replace("X100000000", "X101000000"),
                        plot.replace("%ADD10R,1X2", "%ADD10R,2X1")):
            with self.assertRaises(ValueError):
                audit_explicit_side_paste(pads["bottom"], invalid, side="Bot")

    def test_dual_side_full_plot_inventory_and_geometry(self):
        # Two different SMD centers/orientations, plus a round plated pad.
        # Synthetic X2 plots exercise the actual independent parser, not KiCad.
        bottom = dict(self.smd, ref="R2", layer="bottom", x=3, y=1, rotation=90)
        tht = dict(self.tht, x=-3)
        preview = self.preview(self.smd, bottom, tht)
        top_flash = "%ADD10R,1X2*%\nD10*\nX100000000Y-100000000D03*\n"
        bot_flash = "%ADD10R,2X1*%\nD10*\nX103000000Y-99000000D03*\n"
        plated = "%ADD11C,2*%\nD11*\nX97000000Y-100000000D03*\n"
        def with_plated(s):
            # All aperture definitions precede the first aperture selection.
            return s.replace("D10*\n", "%ADD11C,2*%\nD10*\n") + plated.split("\n", 1)[1]
        outline = ("%ADD10C,0.05*%\nD10*\nX85000000Y-87500000D02*\n"
                   "G01*\nX115000000Y-87500000D01*\nX115000000Y-112500000D01*\n"
                   "X85000000Y-112500000D01*\nX85000000Y-87500000D01*\n")
        def plot(tag, commands, polarity="Positive"):
            return ("%TF.FileFunction," + tag + "*%\n%TF.FilePolarity," + polarity + "*%\n"
                    + self.empty_paste.replace("M02*", commands + "M02*"))

        for four in (False, True):
            with self.subTest(four=four), TemporaryDirectory() as tmp:
                root = Path(tmp)
                files = {
                    "top.gtl": plot("Copper,L1,Top", with_plated(top_flash)),
                    "bottom.gbl": plot("Copper,L4,Bot" if four else "Copper,L2,Bot", with_plated(bot_flash)),
                    "outline.gm1": plot("Profile,NP", outline),
                    "top.gtp": plot("Paste,Top", top_flash),
                    "bottom.gbp": plot("Paste,Bot", bot_flash),
                    "top.gts": plot("Soldermask,Top", with_plated(top_flash), "Negative"),
                    "bottom.gbs": plot("Soldermask,Bot", with_plated(bot_flash), "Negative"),
                }
                if four:
                    files.update({"inner1.g1": plot("Copper,L2,Inr", plated),
                                  "inner2.g2": plot("Copper,L3,Inr", plated)})
                for name, content in files.items():
                    (root / name).write_text(content, encoding="ascii")
                options = dict(board={"width": 30, "height": 25}, verify_paste=True,
                               verify_mask=True, common_mount_review=True,
                               verify_back_paste=True, four_layer=four,
                               filled_board="(kicad_pcb)" if four else None)
                def audit():
                    return audit_mixed_copper(preview, list(root.iterdir()), **options)
                report = audit()
                self.assertEqual(report["mountClass"], "mixed")
                self.assertEqual(report["frontPasteGeometry"]["padFlashes"], 1)
                self.assertEqual(report["backPasteGeometry"]["padFlashes"], 1)
                self.assertEqual(report["maskGeometry"]["B.Mask"]["smdPadOpenings"], 1)
                self.assertFalse(report["orderReady"])
                self.assertFalse(report["backPasteGeometry"]["stencilQualified"])
                # Missing, swapped and wrong-size backside paste all fail closed.
                back = root / "bottom.gbp"
                back.unlink()
                with self.assertRaises(ValueError):
                    audit()
                for bad in (files["top.gtp"], plot("Paste,Bot", top_flash),
                            plot("Paste,Bot", bot_flash.replace("2X1", "1X2"))):
                    back.write_text(bad, encoding="ascii")
                    with self.assertRaises(ValueError):
                        audit()


if __name__ == "__main__":
    unittest.main()
