"""Exercise the real fill producer's delivery boundary without KiCad."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts import native_zone_fill as fill


class NativeZoneOutputTests(unittest.TestCase):
    def test_kicad_auxiliary_files_never_enter_review(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, out = root / "source", root / "out"
            source.mkdir()
            board = source / "reference-4layer.kicad_pcb"
            rules = source / "reference-4layer.kicad_dru"
            board.write_bytes(b"source board")
            rules.write_bytes(b"source rules")
            digest = lambda data: hashlib.sha256(data).hexdigest()
            (source / "review-manifest.json").write_text(json.dumps({
                "format": "pcbwb-native-four-layer-zone-fill-input",
                "boardSha256": digest(board.read_bytes()),
                "rulesSha256": digest(rules.read_bytes()),
                "expectedZones": [{}],
            }))
            def fake_kicad(args, **kwargs):
                target = Path(args[-1])
                target.write_bytes(b"filled board")
                Path(args[args.index("-o") + 1]).write_text("{}")
                target.with_suffix(".kicad_pro").write_text("auxiliary")
                target.with_suffix(".kicad_prl").write_text("auxiliary")
                (target.parent / "scratch").mkdir()
            parity = [{"layer": "F.Cu", "filledPolygons": 1}]
            with patch.object(fill, "validate_manifest"), patch.object(fill, "zone_specs"), \
                 patch.object(fill, "inject_zones", return_value="injected"), \
                 patch.object(fill, "check_drc"), \
                 patch.object(fill, "audit_filled_zones", return_value=parity), \
                 patch.object(fill.subprocess, "run", side_effect=fake_kicad):
                result = fill.fill_reference(source, out)
            self.assertEqual({p.name for p in out.iterdir()}, {
                "reference-4layer.kicad_pcb", "reference-4layer.kicad_dru",
                "drc.json", "zone-fill-review.json", "DO_NOT_ORDER.txt"})
            self.assertEqual((out / board.name).read_bytes(), b"filled board")
            self.assertEqual(result["filledBoardSha256"], digest(b"filled board"))
            self.assertEqual(result["drcSha256"], digest(b"{}"))
            self.assertEqual(result["zoneParity"], parity)
            self.assertEqual(board.read_bytes(), b"source board")
            self.assertFalse(result["orderReady"])
