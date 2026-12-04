import unittest
from scripts.solder_mask_audit import audit_mask
from scripts.inner_copper_audit import parse_inner

BOARD = '''(kicad_pcb (version 20240108) (generator pcbwb_reference_review)
(setup (pad_to_mask_clearance 0))
(footprint "PCBWB:ReferenceOnly" (layer "F.Cu") (at 100 100) (uuid "ef") (attr smd)
(pad "1" smd rect (at 0 0 0) (size 1.2 0.6) (layers "F.Cu" "F.Paste" "F.Mask") (uuid "fa"))
)
(via (at 98 102) (size 0.8) (drill 0.4) (layers "F.Cu" "B.Cu") (net 1) (uuid "ab"))
)'''
PAD = "D11*\nX100000000Y-100000000D03*\n"
VIA = "D10*\nX98000000Y-102000000D03*\n"


def mask(side, body):
    return (f"%TF.FileFunction,Soldermask,{side}*%\n%TF.FilePolarity,Negative*%\n"
            "%FSLAX46Y46*%\n%MOMM*%\n%LPD*%\nG01*\n%ADD10C,0.8*%\n"
            "%ADD11R,1.2X0.6*%\n" + body + "M02*\n")


class MaskAuditTest(unittest.TestCase):
    def test_both_sides_and_policies(self):
        for side, policy, body in (("Top", "tented", PAD), ("Top", "open", PAD+VIA),
                                   ("Bot", "tented", ""), ("Bot", "open", VIA)):
            with self.subTest(side=side, policy=policy):
                self.assertEqual(audit_mask(BOARD, mask(side, body), side=side, via_policy=policy),
                                 {"side": side, "padOpenings": int(side == "Top"),
                                  "viaOpenings": int(policy == "open"), "viaPolicy": policy,
                                  "maskExpansionMm": 0, "maskQualified": False, "orderReady": False})

    def test_bad_geometry(self):
        good = mask("Top", PAD)
        for bad in (mask("Top", ""), mask("Top", PAD+PAD), mask("Top", PAD+VIA),
                    good.replace("1.2X0.6", "1.2X0.600001"),
                    good.replace("X100000000", "X100000001"),
                    good.replace("%LPD*%", "%LPC*%"),
                    good.replace("D03*", "D02*\nX100100000Y-100000000D01*")):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                audit_mask(BOARD, bad, side="Top", via_policy="tented")
        with self.assertRaises(ValueError):
            audit_mask(BOARD, mask("Bot", PAD), side="Bot", via_policy="tented")
        with self.assertRaises(ValueError):
            audit_mask(BOARD, mask("Bot", ""), side="Bot", via_policy="open")

    def test_bad_metadata(self):
        good = mask("Top", PAD)
        for bad in (good.replace("Negative", "Positive"),
                    good.replace("%TF.FilePolarity,Negative*%\n", ""),
                    good.replace("Soldermask,Top", "Soldermask,Bot"),
                    good.replace("Soldermask,Top", "Paste,Top"),
                    good.replace("%MOMM*%", "%MOMM*%\n%TF.FilePolarity,Negative*%"),
                    good.replace("%TF.FilePolarity,Negative*%\n", "").replace("M02*", "%TF.FilePolarity,Negative*%\nM02*")):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                audit_mask(BOARD, bad, side="Top", via_policy="tented")
        with self.assertRaises(ValueError):
            parse_inner(good, allow_rect=True)

    def test_board_overrides(self):
        for bad in (BOARD.replace("pad_to_mask_clearance 0", "pad_to_mask_clearance 0.1"),
                    BOARD.replace('(uuid "fa")', '(solder_mask_margin 0.1) (uuid "fa")'),
                    BOARD.replace('(uuid "ab")', '(tenting front) (uuid "ab")'),
                    BOARD.replace('(layer "F.Cu")', '(layer "B.Cu")'),
                    BOARD + '\n(gr_line (layer "B.Mask"))'):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                audit_mask(bad, mask("Top", PAD), side="Top", via_policy="tented")

    def test_requires_explicit_policy(self):
        with self.assertRaises(ValueError):
            audit_mask(BOARD, mask("Top", PAD), side="Top", via_policy="auto")
