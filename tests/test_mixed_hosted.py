import csv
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
    make_handler, mixed_review_input, mixed_review_bundle, MIXED_PARTS_API, MIXED_PARTS_FILENAME)
from scripts.workspace_assembly_position import BOM_HEADER, HEADER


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

    def test_parts_bundle_and_rejections(self):
        self.doc["project"]["components"] = [
            {"ref": "J1", "lcsc": "C158012", "pcb": {"x": -8, "y": 0, "rotation": 90}},
            {"ref": "R1", "lcsc": "C1", "pcb": {"x": 8, "y": 1, "rotation": 0}}]
        self.source = json.dumps(self.doc).encode()
        out, manifest, files, save = self.fixture()
        revision = hashlib.sha256(self.source).hexdigest()
        def table(header, records):
            stream = io.StringIO(newline="")
            writer = csv.writer(stream)
            writer.writerow(header)
            writer.writerows(records)
            return stream.getvalue().encode()
        def bind(name, data):
            (out / name).write_bytes(data)
            files[name] = data
            manifest["files"][name] = {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
        scope = "REVIEW_ONLY_DO_NOT_ORDER"
        bom, placement, audit = "REVIEW_ONLY-parts.csv", "REVIEW_ONLY-placement.csv", "REVIEW_ONLY-anchor-audit.json"
        bind(bom, table(BOM_HEADER, [[scope, revision, c["ref"], c["lcsc"], "test part", "test value", "test package", 1]
                                    for c in self.doc["project"]["components"]]))
        bind(placement, table(HEADER, [[scope, revision, c["ref"], c["lcsc"], c["pcb"]["x"], c["pcb"]["y"], c["pcb"]["rotation"], "Top"]
                                      for c in self.doc["project"]["components"]]))
        flags = {"anchorParity": True, "modelAngleParity": True, "centroidVerified": False,
                 "rotationVerified": False, "assemblyVerified": False, "orderReady": False}
        manifest["assemblyReview"] = dict(flags, scope="model-datum-only-not-jlcpcb-cpl",
                                         revisionSha256=revision, count=2, files=[bom, placement, audit])
        anchor = dict(flags, format="pcbwb-detached-review-anchor-audit", version=1,
                      revisionSha256=revision, reviewPartsCount=2, reviewPartsPlacementParity=True,
                      boardSha256=manifest["files"]["reference.kicad_pcb"]["sha256"],
                      reviewPartsSha256=manifest["files"][bom]["sha256"],
                      placementSha256=manifest["files"][placement]["sha256"],
                      placements=[{"ref": c["ref"], "modelXmm": c["pcb"]["x"], "modelYmm": c["pcb"]["y"],
                                   "modelRotationDeg": c["pcb"]["rotation"], "kiCadXmm": 100+c["pcb"]["x"],
                                   "kiCadYmm": c["pcb"]["y"]-100, "kiCadRotationDeg": c["pcb"]["rotation"],
                                   "side": "Top"} for c in self.doc["project"]["components"]])
        def publish():
            bind(audit, json.dumps(anchor).encode())
            save()
        publish()
        with zipfile.ZipFile(io.BytesIO(mixed_review_bundle(out, self.source, parts_review=True))) as z:
            self.assertEqual(len(z.namelist()), 17)
            self.assertEqual(z.read(bom), files[bom])
            self.assertEqual(z.read(audit), files[audit])
        with self.assertRaises(Rejected):
            mixed_review_bundle(out, self.source)
        for record, key, wrong in ((anchor, "reviewPartsCount", True), (anchor, "boardSha256", "0"*64),
                                    (anchor, "orderReady", True), (anchor["placements"][0], "kiCadXmm", 0),
                                    (anchor["placements"][0], "modelRotationDeg", 0),
                                    (manifest["assemblyReview"], "count", 1),
                                    (manifest["assemblyReview"], "centroidVerified", True)):
            old = record[key]
            record[key] = wrong
            publish()
            with self.subTest(key=key), self.assertRaises(Rejected):
                mixed_review_bundle(out, self.source, parts_review=True)
            record[key] = old
        publish()
        (out / bom).unlink()
        with self.assertRaises(Rejected):
            mixed_review_bundle(out, self.source, parts_review=True)

    def test_common_cli_option_order_and_scope(self):
        from unittest.mock import patch
        from scripts.manufacturing_server import common_review_fabrication, common_local_review_fabrication

        for local, invoke in ((False, common_review_fabrication), (True, common_local_review_fabrication)):
            with self.subTest(local=local):
                def stage(command, cwd, env):
                    self.assertEqual(command[0], "node")
                    self.assertTrue(command[1].endswith("/scripts/common-drill-review.mjs"))
                    self.assertEqual(Path(command[2]).read_bytes(), self.source)
                    options = ["--gerbers", "--drc", "--parts-review"]
                    if local:
                        options.append("--local-evidence")
                    self.assertEqual(command[3:-2], options)
                    self.assertEqual(command[-2], "--zip")
                    self.assertEqual(Path(command[-1]), cwd / "review.zip")
                    return 0

                def deliver(output, source, *, local_evidence=False):
                    self.assertEqual(output.name, "review.zip")
                    self.assertEqual(source, self.source)
                    self.assertIs(local_evidence, local)
                    return b"review-only"

                with patch("scripts.manufacturing_server.run_stage", side_effect=stage) as runner, \
                     patch("scripts.manufacturing_server.common_review_delivery", side_effect=deliver) as delivery:
                    self.assertEqual(invoke(self.source), b"review-only")
                    runner.assert_called_once()
                    delivery.assert_called_once()
                with patch("scripts.manufacturing_server.run_stage", return_value=1), \
                     patch("scripts.manufacturing_server.common_review_delivery") as delivery:
                    with self.assertRaises(Rejected):
                        invoke(self.source)
                    delivery.assert_not_called()

    def test_local_tht_hosted_review_delivery(self):
        from unittest.mock import patch
        from scripts.manufacturing_server import (local_tht_review_input, local_tht_review_fabrication,
            common_review_delivery)
        self.doc = {"format": "pcbwb-local-tht-common-review", "version": 1,
                    "project": {"schemaVersion": 3, "board": {}, "name": "test",
                                "components": [{"localPartId": "header"}], "nets": [], "routes": []},
                    "evidence": [], "localParts": [{"id": "header", "reference": {}}]}
        self.source = json.dumps(self.doc).encode()
        self.assertEqual(local_tht_review_input(self.source), self.doc)
        for bad in ({}, dict(self.doc, version=True), dict(self.doc, orderReady=True),
                    dict(self.doc, localParts=[]), dict(self.doc, localParts=self.doc["localParts"] * 2)):
            with self.subTest(bad=bad), self.assertRaises(Rejected):
                local_tht_review_input(json.dumps(bad).encode())
        with self.assertRaises(Rejected):
            local_tht_review_input(self.source.replace(b'"version": 1', b'"version": 1, "version": 1'))
        out, manifest, files, save = self.fixture()
        old = "plots/reference-holes.drl"
        files["plots/reference.drl"] = files.pop(old)
        manifest["files"]["plots/reference.drl"] = manifest["files"].pop(old)
        manifest.update(format="pcbwb-local-tht-fabrication-review", independentDrcExecuted=True,
                        documentSha256=manifest["files"]["design.json"]["sha256"],
                        boardSha256=manifest["files"]["reference.kicad_pcb"]["sha256"],
                        localThtReview={"partIds": ["header"], "sourceAuthenticityVerified": False,
                                        "partIdentityVerified": False, "assemblyVerified": False, "orderReady": False},
                        netAudit={"serializedNetAssignmentsVerified": True, "gerberNetAttributesVerified": False,
                                  "orderReady": False, "pads": 2, "tracks": 1, "vias": 0})
        manifest["drc"].update(sha256=manifest["files"]["drc.json"]["sha256"],
                               rulesSha256=manifest["files"]["reference.kicad_dru"]["sha256"])
        manifest["drill"].update(file="reference.drl", holeClass="component-only")
        gerber = manifest["gerber"]
        gerber.update(mountClass="tht-only")
        gerber["frontPasteGeometry"].update(padFlashes=0, stencilQualified=False, orderReady=False)
        for layer in gerber["layers"].values():
            layer.update(smdPadFlashes=0, tracks=0, regions=0)
        gerber["layers"]["F.Cu"]["tracks"] = 1
        for layer in gerber["maskGeometry"].values():
            layer.update(smdPadOpenings=0, maskQualified=False, orderReady=False)
        archive = self.root / "review.zip"
        def publish():
            with zipfile.ZipFile(archive, "w") as z:
                for name, data in files.items():
                    z.writestr(name, data)
                z.writestr("review-manifest.json", json.dumps(manifest))
        publish()
        self.assertEqual(common_review_delivery(archive, self.source, local_tht=True), archive.read_bytes())
        with self.assertRaises(Rejected):
            common_review_delivery(archive, self.source)
        for record, key, bad in (
                (manifest["localThtReview"], "partIds", ["other"]),
                (manifest["localThtReview"], "assemblyVerified", True),
                (manifest["netAudit"], "serializedNetAssignmentsVerified", False),
                (manifest["netAudit"], "tracks", 2),
                (gerber["layers"]["B.Cu"], "regions", 1),
                (gerber["layers"]["B.Cu"], "regions", None),
                (manifest, "orderReady", True)):
            previous = record[key]
            record[key] = bad
            publish()
            with self.subTest(key=key, bad=bad), self.assertRaises(Rejected):
                common_review_delivery(archive, self.source, local_tht=True)
            record[key] = previous
        publish()
        with self.assertRaises(Rejected):
            common_review_delivery(archive, json.dumps(dict(self.doc, evidence=[{}])).encode(), local_tht=True)
        def stage(command, cwd, env):
            self.assertEqual(Path(command[2]).read_bytes(), self.source)
            self.assertEqual(command[3:-1], ["--local-tht", "--gerbers", "--drc", "--zip"])
            Path(command[-1]).write_bytes(archive.read_bytes())
            return 0
        with patch("scripts.manufacturing_server.run_stage", side_effect=stage):
            self.assertEqual(local_tht_review_fabrication(self.source), archive.read_bytes())
        with patch("scripts.manufacturing_server.run_stage", return_value=1):
            with self.assertRaises(Rejected):
                local_tht_review_fabrication(self.source)

    def test_http_dispatch_and_hashes(self):
        calls = []
        def runner(source):
            calls.append(source)
            if source != self.source:
                raise Rejected("invalid")
            return b"test zip"
        with HTTPServer(("127.0.0.1", 0), make_handler("http://127.0.0.1:0", self.root)) as server:
            origin = "http://127.0.0.1:" + str(server.server_port)
            server.RequestHandlerClass = make_handler(origin, self.root, mixed_runner=runner, mixed_parts_runner=runner)
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            try:
                with urlopen(origin + MIXED_API, timeout=3) as response:
                    self.assertEqual(json.load(response)["service"], "pcbwb-mixed-review-fabrication-v1")
                with urlopen(Request(origin + MIXED_API, method="HEAD"), timeout=3) as response:
                    self.assertEqual(response.read(), b"")
                with urlopen(origin + MIXED_PARTS_API, timeout=3) as response:
                    self.assertEqual(json.load(response)["manifestFiles"], 14)
                def post(data, sender=origin, endpoint=MIXED_API):
                    return urlopen(Request(origin + endpoint, data, {"Origin": sender,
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
                with post(self.source, endpoint=MIXED_PARTS_API) as response:
                    self.assertEqual(response.headers["Content-Disposition"], 'attachment; filename="' + MIXED_PARTS_FILENAME + '"')
                    self.assertEqual(response.read(), b"test zip")
                with self.assertRaises(HTTPError) as error:
                    post(self.source, "https://other.test", MIXED_PARTS_API)
                self.assertEqual(error.exception.code, 403)
                self.assertEqual(calls, [self.source, b"{}", self.source])
            finally:
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    unittest.main()
