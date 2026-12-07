"""Private zoned review transport gate; physical KiCad checks run in integration."""
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile
from scripts import manufacturing_server as server


class DetachedZonedBundleTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.combined = root / "combined"
        self.fill, self.review = self.combined / "fill", self.combined / "review"
        self.fill.mkdir(parents=True)
        (self.review / "plots").mkdir(parents=True)
        self.assembly = root / "assembly"
        self.assembly.mkdir()
        self.catalog, self.pads = root / "catalog.json", root / "pads.json"
        self.source = b'{"schemaVersion":2,"board":{"copperLayerCount":4},"zones":[{}]}'
        self.catalog.write_bytes(b'{"parts":[]}')
        self.pads.write_bytes(b'{"parts":{}}')
        inputs = {"model.json":self.source, "catalog.json":self.catalog.read_bytes(),
                  "footprints.json":self.pads.read_bytes(), "unfilled-4layer.kicad_pcb":b"original",
                  "reference-4layer.kicad_dru":b"rules", "review-manifest.json":b"{}"}
        for name, value in inputs.items():
            (self.fill / name).write_bytes(value)
        for directory in (self.fill, self.review):
            (directory / "drc.json").write_text("{}")
            (directory / "DO_NOT_ORDER.txt").write_text("REVIEW ONLY")
        (self.fill / "zone-fill-review.json").write_text("{}")
        (self.fill / "reference-4layer.kicad_pcb").write_bytes(b"filled")
        (self.review / "filled-4layer.kicad_pcb").write_bytes(b"filled")
        flags = dict.fromkeys(("orderReady","sourceModelParityVerified","assemblyVerified","stackupQualified"),False)
        zones = [{"layer": "F.Cu", "filledPolygons":2}]
        self.f = {**flags,"format":"pcbwb-detached-zone-fill-review","version":1,"gerberVerified":False,
                  "inputs":{n:self.digest(self.fill / n) for n in inputs},
                  "filledBoardSha256":self.digest(self.fill / "reference-4layer.kicad_pcb"),
                  "drcSha256":self.digest(self.fill / "drc.json"),
                  "fillReportSha256":self.digest(self.fill / "zone-fill-review.json"),"zoneParity":zones}
        layers = {}
        for layer in ("F.Cu","In1.Cu","In2.Cu","B.Cu","F.Mask","B.Mask","F.Paste","B.Paste",
                      "F.SilkS","B.SilkS","Edge.Cuts"):
            file = self.review / "plots" / (layer + ".gbr")
            file.write_text(layer)
            layers[layer] = {"file":file.name,"sha256":self.digest(file)}
        self.m = {**flags,"format":"pcbwb-detached-filled-four-layer-review","version":1,
                  "independentDrcExecuted":True,"layers":layers,
                  "files":{v["file"]:v["sha256"] for v in layers.values()},
                  "filledBoardSha256":self.f["filledBoardSha256"],
                  "inputSha256":{"board":self.f["inputs"]["unfilled-4layer.kicad_pcb"],
                                 "rules":self.f["inputs"]["reference-4layer.kicad_dru"],
                                 "filledBoard":self.f["filledBoardSha256"]},
                  "drcSha256":self.digest(self.review / "drc.json"),
                  "stackParity":{"zoneCopperParity":{l:{"regions":2 if l=="F.Cu" else 0}
                                                      for l in ("F.Cu","In1.Cu","In2.Cu","B.Cu")}}}
        self.e = {**flags,"format":"pcbwb-detached-zone-model-review","version":1,"gerberVerified":True,
                  "inputs":self.f["inputs"],"filledBoardSha256":self.f["filledBoardSha256"],"zoneParity":zones}
        (self.assembly / "review-parts.csv").write_text("ref,part\nR1,test\n")
        (self.assembly / "review-placement.csv").write_text("ref,x,y,side\nR1,1,2,Top\n")
        self.seal()

    @staticmethod
    def digest(path):
        return hashlib.sha256(path.read_bytes()).hexdigest()

    def seal(self):
        fp, mp = self.fill / "zone-provenance.json", self.review / "manifest.json"
        fp.write_text(json.dumps(self.f))
        mp.write_text(json.dumps(self.m))
        self.e.update(fillProvenanceSha256=self.digest(fp),reviewManifestSha256=self.digest(mp))
        ep = self.combined / "zone-model-review.json"
        ep.write_text(json.dumps(self.e))
        bindings = {"revisionSha256":self.fill / "model.json","boardSha256":self.review / "filled-4layer.kicad_pcb",
                    "catalogSha256":self.fill / "catalog.json","footprintsSha256":self.fill / "footprints.json",
                    "zoneModelReviewSha256":ep,"reviewManifestSha256":mp,
                    "reviewPartsSha256":self.assembly / "review-parts.csv",
                    "placementSha256":self.assembly / "review-placement.csv"}
        self.audit = {"format":"pcbwb-detached-zoned-review-anchor-audit","version":1,
                      **dict.fromkeys(("anchorParity","modelAngleParity","reviewPartsPlacementParity"),True),
                      **dict.fromkeys(("orderReady","assemblyVerified","centroidVerified",
                                       "rotationVerified","sourceModelParityVerified"),False),
                      **{k:self.digest(p) for k,p in bindings.items()}}
        (self.assembly / "anchor-audit.json").write_text(json.dumps(self.audit))

    def bundle(self):
        return server.detached_zoned_bundle(self.source,self.combined,self.catalog,self.pads,self.assembly)

    def test_exact_inventory_and_bytes(self):
        with zipfile.ZipFile(io.BytesIO(self.bundle())) as z:
            self.assertIsNone(z.testzip())
            expected = {"source-project.json":self.source}
            expected.update({p.relative_to(self.combined).as_posix():p.read_bytes()
                             for p in self.combined.rglob("*") if p.is_file()})
            expected.update({"assembly-review/"+p.name:p.read_bytes() for p in self.assembly.iterdir()})
            self.assertEqual(set(z.namelist()),set(expected))
            for name,data in expected.items():
                self.assertEqual(z.read(name),data)

    def test_mutation_rejected(self):
        for path in (self.review / "plots/F.Cu.gbr", self.review / "filled-4layer.kicad_pcb",
                     self.fill / "drc.json", self.fill / "zone-fill-review.json",
                     self.assembly / "review-parts.csv",self.assembly / "review-placement.csv"):
            with self.subTest(path=path):
                original = path.read_bytes()
                path.write_bytes(original+b"changed")
                with self.assertRaises(server.Rejected):
                    self.bundle()
                path.write_bytes(original)

    def test_resealed_approval_rejected(self):
        for obj in (self.e,self.f,self.m):
            obj["orderReady"] = True
            self.seal()
            with self.assertRaises(server.Rejected):
                self.bundle()
            obj["orderReady"] = False
        self.seal()

    def test_resealed_contour_mismatch_rejected(self):
        self.m["stackParity"]["zoneCopperParity"]["F.Cu"]["regions"] = 3
        self.seal()
        with self.assertRaises(server.Rejected):
            self.bundle()

    def test_extra_file_rejected(self):
        (self.fill / "unexpected.txt").write_text("extra")
        with self.assertRaises(server.Rejected):
            self.bundle()

    def test_symlink_rejected(self):
        p = self.review / "filled-4layer.kicad_pcb"
        p.unlink()
        p.symlink_to(self.fill / "reference-4layer.kicad_pcb")
        with self.assertRaises(server.Rejected):
            self.bundle()

    def test_size_cap_rejected(self):
        with patch.object(server,"MAX_RESULT",100):
            with self.assertRaises(server.Rejected):
                self.bundle()

    def test_source_and_catalog_binding(self):
        original = self.source
        self.source += b" "
        self.bundle()  # raw whitespace differs; parsed source identity remains exact.
        self.source = b"{}"
        with self.assertRaises(server.Rejected):
            self.bundle()
        self.source = original
        self.catalog.write_text('{"parts":[{}]}')
        with self.assertRaises(server.Rejected):
            self.bundle()

    def test_invalid_requests_do_not_start_engine(self):
        for body in (b"{}", b"[]",b'{"schemaVersion":2,"board":{"copperLayerCount":4},"zones":[]}'):
            with patch.object(server,"run_stage") as stage, self.assertRaises(server.Rejected):
                server.detached_zoned_plots(body)
                stage.assert_not_called()

    def test_failed_engine_blocks_zip(self):
        with patch.object(server,"run_stage",side_effect=[0,1]) as stage, \
                patch.object(server,"detached_zoned_bundle") as bundle:
            with self.assertRaises(server.Rejected):
                server.detached_zoned_plots(self.source)
            self.assertEqual(stage.call_count,2)
            bundle.assert_not_called()
