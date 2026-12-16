import unittest
from collections import Counter
from scripts.mixed_copper_audit import (
    expected_geometry, audit_mixed_paste, audit_mixed_copper,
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


if __name__ == "__main__":
    unittest.main()
