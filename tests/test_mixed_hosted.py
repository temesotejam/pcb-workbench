import hashlib
import io
import json
from http.server import HTTPServer
from pathlib import Path
import tempfile
import threading
import unittest
from urllib.request import Request, urlopen
from urllib.error import HTTPError
import zipfile
from scripts.manufacturing_server import (MIXED_API, MIXED_FILENAME, Rejected,
    make_handler, mixed_review_input, mixed_review_bundle)


class MixedHostedTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.doc = {"format": "pcbwb-persistent-mixed-review", "version": 1,
                    "project": {"schemaVersion": 3}, "evidence": []}
        self.source = json.dumps(self.doc).encode()

    def fixture(self):
        out = self.root / "review"
        out.mkdir()
        (out / "plots").mkdir()
        files = {"design.json": self.source, "reference.kicad_pcb": b"board",
                 "reference.kicad_dru": b"rules",
                 "drc.json": b'{"violations":[],"unconnected_items":[]}'}
        names = ["reference-" + k for k in ("top.gtl", "bottom.gbl", "edge.gm1",
                 "paste.gtp", "front.gts", "back.gbs", "holes.drl")]
        for n in names:
            files["plots/" + n] = n.encode()
        for n, data in files.items():
            (out / n).write_bytes(data)
        records = {n: {"bytes": len(b), "sha256": hashlib.sha256(b).hexdigest()}
                   for n, b in files.items()}
        def audit(i):
            return {"file": names[i], "sha256": records["plots/" + names[i]]["sha256"]}
        manifest = {"format": "pcbwb-mixed-fabrication-review", "version": 1,
                    "status": "review-only", "orderReady": False, "manufacturingQualified": False,
                    "files": records, "drc": {"findings": 0, "errors": 0, "unconnected": 0},
                    "drill": {**audit(6), "orderReady": False, "platingQualified": False,
                              "platedComponentHoles": 2, "platedViaHoles": 0},
                    "gerber": {"layers": {k: dict(audit(i), platedPadFlashes=2, viaFlashes=0)
                                          for k, i in (("F.Cu", 0), ("B.Cu", 1))},
                               "outlineIdentity": audit(2), "frontPasteGeometry": audit(3),
                               "maskGeometry": {k: dict(audit(i), platedPadOpenings=2, viaOpenings=0)
                                                for k, i in (("F.Mask", 4), ("B.Mask", 5))},
                               "outlineGeometryVerified": True, "orderReady": False}}
        def save():
            (out / "review-manifest.json").write_text(json.dumps(manifest))
        save()
        return out, manifest, files, save

    def test_input_envelope(self):
        self.assertEqual(mixed_review_input(self.source), self.doc)
        for doc in ({}, [], dict(self.doc, version=True), dict(self.doc, path="/tmp"),
                    dict(self.doc, project={"schemaVersion": 1}), dict(self.doc, evidence={})):
            with self.subTest(doc=doc), self.assertRaises(Rejected):
                mixed_review_input(json.dumps(doc).encode())

    def test_bundle_and_rejections(self):
        out, manifest, files, save = self.fixture()
        with zipfile.ZipFile(io.BytesIO(mixed_review_bundle(out, self.source))) as z:
            self.assertEqual(set(z.namelist()), set(files) | {"review-manifest.json", "submitted-design.json", "DO_NOT_ORDER.txt"})
            self.assertEqual(z.read("submitted-design.json"), self.source)
            for n, data in files.items():
                self.assertEqual(z.read(n), data)
        for key in ("orderReady", "manufacturingQualified"):
            manifest[key] = True
            save()
            with self.assertRaises(Rejected):
                mixed_review_bundle(out, self.source)
            manifest[key] = False
        save()
        with self.assertRaises(Rejected):
            mixed_review_bundle(out, json.dumps(dict(self.doc, evidence=[{}])).encode())
        path = out / "plots/reference-top.gtl"
        path.write_bytes(b"tampered")
        with self.assertRaises(Rejected):
            mixed_review_bundle(out, self.source)
        path.write_bytes(files["plots/reference-top.gtl"])
        original = manifest["gerber"]["layers"]["F.Cu"]["sha256"]
        manifest["gerber"]["layers"]["F.Cu"]["sha256"] = "0" * 64
        save()
        with self.assertRaises(Rejected):
            mixed_review_bundle(out, self.source)
        manifest["gerber"]["layers"]["F.Cu"]["sha256"] = original
        save()
        for record, key, wrong in (
                (manifest["drill"], "sha256", "0" * 64),
                (manifest["drill"], "platedViaHoles", 1),
                (manifest["drill"], "platedComponentHoles", True),
                (manifest["gerber"]["layers"]["B.Cu"], "platedPadFlashes", 3),
                (manifest["gerber"]["maskGeometry"]["F.Mask"], "viaOpenings", 1)):
            original = record[key]
            record[key] = wrong
            save()
            with self.assertRaises(Rejected):
                mixed_review_bundle(out, self.source)
            record[key] = original
        save()
        (out / "plots/extra").write_bytes(b"extra")
        with self.assertRaises(Rejected):
            mixed_review_bundle(out, self.source)
        (out / "plots/extra").unlink()
        path.unlink()
        path.symlink_to(out / "design.json")
        with self.assertRaises(Rejected):
            mixed_review_bundle(out, self.source)

    def test_http_dispatch_and_hashes(self):
        calls = []
        def runner(source):
            calls.append(source)
            if source != self.source:
                raise Rejected("invalid")
            return b"test zip"
        with HTTPServer(("127.0.0.1", 0), make_handler("http://127.0.0.1:0", self.root)) as server:
            origin = "http://127.0.0.1:" + str(server.server_port)
            server.RequestHandlerClass = make_handler(origin, self.root, mixed_runner=runner)
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            try:
                with urlopen(origin + MIXED_API, timeout=3) as response:
                    self.assertEqual(json.load(response)["service"], "pcbwb-mixed-review-fabrication-v1")
                with urlopen(Request(origin + MIXED_API, method="HEAD"), timeout=3) as response:
                    self.assertEqual(response.read(), b"")
                def post(data, sender=origin):
                    return urlopen(Request(origin + MIXED_API, data, {"Origin": sender,
                                   "Content-Type": "application/json"}), timeout=3)
                with post(self.source) as response:
                    self.assertEqual(response.read(), b"test zip")
                    self.assertEqual(response.headers["Content-Disposition"], 'attachment; filename="' + MIXED_FILENAME + '"')
                    self.assertEqual(response.headers["X-PCBWB-Source-SHA256"], hashlib.sha256(self.source).hexdigest())
                    self.assertEqual(response.headers["X-PCBWB-Bundle-SHA256"], hashlib.sha256(b"test zip").hexdigest())
                for data, sender, status in ((self.source, "https://other.test", 403), (b"{}", origin, 422)):
                    with self.assertRaises(HTTPError) as error:
                        post(data, sender)
                    self.assertEqual(error.exception.code, status)
                self.assertEqual(calls, [self.source, b"{}"])
            finally:
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    unittest.main()
