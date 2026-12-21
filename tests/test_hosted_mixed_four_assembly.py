import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from scripts.hosted_mixed_four_assembly import parse_request, package_review, BOM_NAME, CPL_NAME


class MixedHostedAssemblyTests(unittest.TestCase):
    def setUp(self):
        self.request = {"document": {}, "localEvidence": False, "corrections": None}
        self.source = json.dumps(self.request).encode()
        self.base = {"design.json": b"design", "catalog.json": b"catalog",
                     "reference.kicad_pcb": b"board", "plots/reference.gm1": b"outline",
                     **{f"fixture-{i}": b"test" for i in range(15)}}
        self.flags = dict.fromkeys(("orderReady", "assemblyVerified", "centroidVerified",
                                    "rotationVerified", "sourceAuthenticated", "partIdentityVerified",
                                    "stockVerified", "factoryOriginVerified"), False)
        self.sha = lambda raw: hashlib.sha256(raw).hexdigest()

    def archive(self, files=None):
        output = io.BytesIO()
        with zipfile.ZipFile(output, "w") as z:
            for name, data in (self.base if files is None else files).items():
                z.writestr(name, data)
        return output.getvalue()

    def fake_calculate(self, review, corrections=None, *, preview_directory=None):
        if corrections is None:
            return {"placements": [{"offsetXmm": None}]}
        files = {BOM_NAME: b"bom", CPL_NAME: b"cpl", "corrections-review.json": b"report"}
        manifest = {**self.flags, "files": {n: self.sha(v) for n, v in files.items()},
                    "commonDocumentSha256": self.sha(self.base["design.json"]),
                    "catalogSha256": self.sha(self.base["catalog.json"]),
                    "boardSha256": self.sha(self.base["reference.kicad_pcb"]),
                    "outlineSha256": self.sha(self.base["plots/reference.gm1"])}
        preview_directory.mkdir()
        for n, v in files.items():
            (preview_directory / n).write_bytes(v)
        (preview_directory / "preview-manifest.json").write_text(json.dumps(manifest))
        return {"jlcpcbCsvPreview": manifest, "gerberOutlineFrame": {"file": "reference.gm1"}}

    def package(self, corrections=None, base=None, limit=100000):
        with tempfile.TemporaryDirectory() as tmp, patch(
                "scripts.hosted_mixed_four_assembly.calculate", side_effect=self.fake_calculate):
            return package_review(self.source, Path(tmp) / "review",
                                  self.archive(base), corrections, limit)

    def test_request(self):
        self.assertEqual(parse_request(self.source), self.request)
        self.assertEqual(parse_request(json.dumps({**self.request, "corrections": {}}))["corrections"], {})

    def test_request_rejection(self):
        for raw in (b"[]", b"{}", json.dumps({**self.request, "localEvidence": 0}),
                    json.dumps({**self.request, "localEvidence": True}),
                    json.dumps({**self.request, "archive": "untrusted"}),
                    json.dumps({**self.request, "corrections": []}),
                    json.dumps({**self.request, "corrections": {"x": float("inf")}}),
                    self.source.replace(b'"corrections": null', b'"corrections": null, "corrections": null')):
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                parse_request(raw)

    def test_template_zip(self):
        with zipfile.ZipFile(io.BytesIO(self.package())) as z:
            self.assertEqual(set(z.namelist()), {"source-request.json", "corrections-template.json"})
            self.assertEqual(z.read("source-request.json"), self.source)
            self.assertIsNone(json.loads(z.read("corrections-template.json"))["placements"][0]["offsetXmm"])

    def test_combined_zip(self):
        with zipfile.ZipFile(io.BytesIO(self.package({}))) as z:
            self.assertEqual(len(z.namelist()), 24)
            self.assertEqual(z.read("source-request.json"), self.source)
            for n, v in self.base.items():
                self.assertEqual(z.read(n), v)
            m = json.loads(z.read("assembly-preview/preview-manifest.json"))
            for n, digest in m["files"].items():
                self.assertEqual(self.sha(z.read("assembly-preview/" + n)), digest)

    def test_mismatched_fabrication(self):
        for name in ("design.json", "catalog.json", "reference.kicad_pcb", "plots/reference.gm1"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.package({}, {**self.base, name: b"changed"})

    def test_promoted_preview(self):
        self.flags["orderReady"] = True
        with self.assertRaises(ValueError):
            self.package({})

    def test_archive_inventory_and_limits(self):
        with self.assertRaises(ValueError):
            self.package({}, {**self.base, "extra": b"extra"})
        base = dict(self.base)
        del base["fixture-0"]
        base["source-request.json"] = b"collision"
        with self.assertRaises(ValueError):
            self.package({}, base)
        for corrections in (None, {}):
            with self.assertRaises(ValueError):
                self.package(corrections, limit=1)


if __name__ == "__main__":
    unittest.main()
