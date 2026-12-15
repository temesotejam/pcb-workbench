import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from scripts.common_zone_preview import make_preview, FILES, FLAGS, sha
from scripts.zone_fill import audit_filled_zones


class CommonZonePreviewTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "review.zip"
        self.spec = {"id": "Z1", "net": "GND", "layer": "bottom", "clearance": .25,
                     "bounds": {"xMin": -1, "xMax": 2, "yMin": -2, "yMax": 1}}
        board = b'''(kicad_pcb (net 1 "GND")
          (zone (net 1) (net_name "GND") (layer "B.Cu") (name "Z1")
            (connect_pads (clearance 0.25))
            (polygon (pts (xy 99 99) (xy 102 99) (xy 102 102) (xy 99 102)))
            (filled_polygon (layer "B.Cu")
              (pts (xy 100 100) (xy 101 100) (xy 101 101) (xy 100 101)))))'''
        self.data = {n: b"fixture" for n in FILES}
        self.data.update({"design.json": json.dumps({"project": {"schemaVersion": 3, "zones": [self.spec]}}).encode(),
                          "reference.kicad_pcb": board,
                          "drc.json": b'{"violations":[],"unconnected_items":[]}'})
        self.manifest = {"format": "pcbwb-common-zone-fill-review", "version": 1,
                         "scope": "filled-board-review-only",
                         "zoneParity": audit_filled_zones(board.decode(), [self.spec], native_four_layer=True),
                         **dict.fromkeys(FLAGS, False)}

    def write(self, *, rehash=True, duplicate=False):
        if rehash:
            self.manifest["files"] = {n: {"bytes": len(v), "sha256": sha(v)} for n,v in self.data.items()}
        with zipfile.ZipFile(self.path, "w") as z:
            for n,v in self.data.items():
                z.writestr(n,v)
            z.writestr("review-manifest.json", json.dumps(self.manifest))
            if duplicate:
                z.writestr("design.json", self.data["design.json"])

    def test_bottom_layer_and_coordinate_conversion(self):
        self.write()
        result = make_preview(self.path)
        self.assertFalse(result["orderReady"])
        self.assertEqual(result["designSha256"], sha(self.data["design.json"]))
        self.assertEqual(result["zones"], [{"id": "Z1", "net": "GND", "layer": "bottom",
                         "contours": [[[0,0],[1,0],[1,-1],[0,-1]]]}])

    def test_hash_mismatch(self):
        self.write()
        self.data["reference.kicad_pcb"] += b" "
        self.write(rehash=False)
        with self.assertRaisesRegex(ValueError, "hash mismatch"):
            make_preview(self.path)

    def test_rehashed_wrong_polygon(self):
        self.data["reference.kicad_pcb"] = self.data["reference.kicad_pcb"].replace(b"(xy 101 101)", b"(xy 103 101)")
        self.write()
        with self.assertRaisesRegex(ValueError, "outside zone"):
            make_preview(self.path)

    def test_promoted_approval(self):
        self.manifest["orderReady"] = True
        self.write()
        with self.assertRaisesRegex(ValueError, "Explicit common"):
            make_preview(self.path)

    def test_drc_rejection(self):
        self.data["drc.json"] = b'{"violations":[],"unconnected_items":[{}]}'
        self.write()
        with self.assertRaisesRegex(ValueError, "Unconnected"):
            make_preview(self.path)

    def test_extra_entry(self):
        self.data["extra"] = b"unexpected"
        self.write()
        with self.assertRaisesRegex(ValueError, "inventory"):
            make_preview(self.path)
