"""Transport gate regression; real KiCad output is exercised separately."""
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
import zipfile
from scripts.manufacturing_server import detached_side_bundle, detached_side_plots, Rejected

class DetachedSideBundleTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.review = root / "review"
        self.review.mkdir()
        (self.review / "plots").mkdir()
        self.catalog = root / "catalog.json"
        self.pads = root / "pads.json"
        self.source = b'{"schemaVersion":2,"board":{"copperLayerCount":4}}'
        self.catalog.write_text('{"parts":[]}')
        self.pads.write_text('{"parts":{}}')
        self.inputs = {"model.json":self.source, "catalog.json":self.catalog.read_bytes(),
                       "footprints.json":self.pads.read_bytes(), "reference-4layer.kicad_pcb":b"board",
                       "reference-4layer.kicad_dru":b"rules"}
        for name, value in self.inputs.items():
            (self.review / name).write_bytes(value)
        (self.review / "DO_NOT_ORDER.txt").write_text("REVIEW ONLY")
        (self.review / "drc.json").write_text("{}")
        layers = {}
        files = {}
        for layer in ("F.Cu", "In1.Cu", "In2.Cu", "B.Cu", "F.Mask", "B.Mask",
                      "F.Paste", "B.Paste", "F.SilkS", "B.SilkS", "Edge.Cuts"):
            name = layer + ".gbr"
            (self.review / "plots" / name).write_text(layer)
            files[name] = self.digest(self.review / "plots" / name)
            layers[layer] = {"file":name,"sha256":files[name]}
        self.report = {"format":"pcbwb-detached-four-layer-review",
                       "independentDrcExecuted":True,"orderReady":False,
                       "sourceModelParityVerified":False,"assemblyVerified":False,"stackupQualified":False,
                       "layers":layers,"files":files,
                       "inputSha256":{"board":self.digest(self.review / "reference-4layer.kicad_pcb"),
                                      "rules":self.digest(self.review / "reference-4layer.kicad_dru")},
                       "drcSha256":self.digest(self.review / "drc.json")}
        self.provenance = {"format":"pcbwb-detached-model-review","orderReady":False,
                           "sourceModelParityVerified":False,"assemblyVerified":False,
                           "inputs":{name:self.digest(self.review / name) for name in self.inputs}}
        self.seal()

    @staticmethod
    def digest(path):
        return hashlib.sha256(path.read_bytes()).hexdigest()

    def seal(self):
        manifest = self.review / "manifest.json"
        manifest.write_text(json.dumps(self.report))
        self.provenance["reviewManifestSha256"] = self.digest(manifest)
        (self.review / "model-provenance.json").write_text(json.dumps(self.provenance))

    def bundle(self):
        return detached_side_bundle(self.source,self.review,self.catalog,self.pads)

    def test_exact_inventory_and_raw_source(self):
        with zipfile.ZipFile(io.BytesIO(self.bundle())) as archive:
            self.assertIsNone(archive.testzip())
            self.assertEqual(archive.read("source-project.json"), self.source)
            self.assertEqual(set(archive.namelist()), {"source-project.json"} |
                {"review/"+p.relative_to(self.review).as_posix() for p in self.review.rglob("*") if p.is_file()})

    def test_changed_plot_rejected(self):
        (self.review / "plots/F.Cu.gbr").write_text("altered")
        with self.assertRaises(Rejected):
            self.bundle()

    def test_extra_file_rejected(self):
        (self.review / "unexpected.txt").write_text("x")
        with self.assertRaises(Rejected):
            self.bundle()

    def test_missing_layer_rejected_even_when_resealed(self):
        self.report["layers"].pop("B.Paste")
        self.seal()
        with self.assertRaises(Rejected):
            self.bundle()

    def test_false_approval_rejected_even_when_resealed(self):
        self.report["orderReady"] = True
        self.seal()
        with self.assertRaises(Rejected):
            self.bundle()

    def test_source_changed_rejected(self):
        self.source = b'{"schemaVersion":2,"board":{"copperLayerCount":4},"name":"other"}'
        with self.assertRaises(Rejected):
            self.bundle()

    def test_catalog_changed_rejected(self):
        self.catalog.write_text('{"parts":[{}]}')
        with self.assertRaises(Rejected):
            self.bundle()

    def test_symlink_rejected(self):
        plot = self.review / "plots/F.Cu.gbr"
        target = self.review.parent / "outside"
        target.write_bytes(plot.read_bytes())
        plot.unlink()
        plot.symlink_to(target)
        with self.assertRaises(Rejected):
            self.bundle()

    def test_invalid_requests_rejected_before_engine(self):
        for doc in ({}, [], {"schemaVersion":True}, {"schemaVersion":2,"board":{"copperLayerCount":4},"zones":[{}]}):
            with self.subTest(doc=doc), self.assertRaises(Rejected):
                detached_side_plots(json.dumps(doc).encode())
