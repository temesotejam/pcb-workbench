"""Real hosted common-side smoke, invoked by common-side-model-kicad.mjs."""
import base64
import hashlib
import io
import json
import os
import signal
import subprocess
import time
import unittest
from pathlib import Path
import sys
import tempfile
import threading
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import zipfile

from scripts.manufacturing_server import (
    BoundedHTTPServer, make_handler, COMMON_SIDE_MODEL_PLOT_API, COMMON_SIDE_ASSEMBLY_API,
    detached_side_bundle, combine_common_side_review, COMMON_SIDE_COMBINED_API, Rejected, run_stage,
    CommonSideTiming, emit_common_side_timing, common_side_assembly_preview,
)


class StageBudgetTests(unittest.TestCase):
    def test_expired(self):
        with patch("subprocess.Popen") as p:
            with self.assertRaises(Rejected):
                run_stage(["never"], ".", {}, deadline=time.monotonic()-1)
            p.assert_not_called()

    def test_real_ok(self):
        self.assertEqual(run_stage([sys.executable, "-c", "pass"], ".", os.environ,
                                   deadline=time.monotonic()+5), 0)

    def test_real_nonzero(self):
        self.assertEqual(run_stage([sys.executable, "-c", "raise SystemExit(7)"],
                                   ".", os.environ), 7)

    def test_real_timeout(self):
        t = time.monotonic()
        with self.assertRaisesRegex(Rejected, "timed out"):
            run_stage([sys.executable, "-c", "import time; time.sleep(30)"],
                      ".", os.environ, deadline=t+.15)
        self.assertLess(time.monotonic()-t, 5)

    def test_cap_and_shared_budget(self):
        with patch("subprocess.Popen") as p, patch("time.monotonic", side_effect=[0,1,2,160,161,162]):
            proc = p.return_value.__enter__.return_value
            proc.wait.return_value = 0
            run_stage(["x"], ".", {}, deadline=200)
            proc.wait.assert_called_with(timeout=180)
            run_stage(["y"], ".", {}, deadline=200)
            proc.wait.assert_called_with(timeout=39)

    def test_expired_during_spawn(self):
        with patch("subprocess.Popen") as p, patch("time.monotonic", side_effect=[0,2]), patch("os.killpg") as kill:
            proc = p.return_value.__enter__.return_value
            with self.assertRaises(Rejected):
                run_stage(["x"], ".", {}, deadline=1)
            kill.assert_called_once_with(proc.pid, signal.SIGKILL)
            proc.wait.assert_called_once_with()

    def test_expired_after_wait(self):
        with patch("subprocess.Popen"), patch("time.monotonic", side_effect=[0,.1,2]):
            with self.assertRaisesRegex(Rejected, "deadline exceeded"):
                run_stage(["x"], ".", {}, deadline=1)


    def test_timing_success_and_privacy(self):
        with patch("time.monotonic", side_effect=[10, 11, 12.5, 13, 14, 15]):
            timing = CommonSideTiming(True)
            with timing.phase("model"):
                pass
            with timing.phase("package"):
                pass
            report = timing.report("ok")
        self.assertEqual(report, {"event": "common-side-review-timing", "mode": "combined",
                                  "outcome": "ok", "totalMs": 5000,
                                  "phaseMs": {"model": 1500, "package": 1000}})
        with patch("sys.stderr", io.StringIO()) as sink:
            emit_common_side_timing(report)
            self.assertEqual(json.loads(sink.getvalue()), report)

    def test_timing_rejection_and_isolation(self):
        first = CommonSideTiming(False)
        second = CommonSideTiming(False)
        with self.assertRaises(Rejected):
            with first.phase("model"):
                raise Rejected("private request text")
        report = first.report("rejected")
        self.assertEqual(set(report["phaseMs"]), {"model"})
        self.assertGreaterEqual(report["phaseMs"]["model"], 0)
        self.assertEqual(second.report("ok")["phaseMs"], {})
        self.assertNotIn("private request text", json.dumps(report))

    def test_timing_log_sink_failure(self):
        with patch("sys.stderr") as sink:
            sink.write.side_effect = OSError("closed sink")
            emit_common_side_timing(CommonSideTiming(False).report("ok"))

    def test_cleanup_deadline_and_rejected_timing(self):
        with patch("scripts.manufacturing_server._common_side_assembly_preview", return_value=b"zip"), \
                patch("time.monotonic", side_effect=[0, 331, 331]), \
                patch("scripts.manufacturing_server.emit_common_side_timing") as emit:
            with self.assertRaisesRegex(Rejected, "deadline exceeded"):
                common_side_assembly_preview(b"private", combined=True)
            emit.assert_called_once()
            report = emit.call_args.args[0]
            self.assertEqual(report["outcome"], "rejected")
            self.assertEqual(report["totalMs"], 331000)
            self.assertNotIn("private", json.dumps(report))


def assert_timing(emit, mode, phases, outcome="ok"):
    emit.assert_called_once()
    report = emit.call_args.args[0]
    assert set(report) == {"event", "mode", "outcome", "totalMs", "phaseMs"}
    assert report["event"] == "common-side-review-timing"
    assert report["mode"] == mode and report["outcome"] == outcome
    assert list(report["phaseMs"]) == phases, report
    assert all(type(v) is int and v >= 0 for v in report["phaseMs"].values())
    assert type(report["totalMs"]) is int and report["totalMs"] >= 0
    # Rounding independent intervals can add at most one ms per phase.
    assert sum(report["phaseMs"].values()) <= report["totalMs"] + len(phases)


def main(input_path, review):
    doc = json.loads(input_path.read_bytes())
    source = json.dumps({"document": doc, "localEvidence": False}).encode()
    digest = lambda data: hashlib.sha256(data).hexdigest()
    # Exercise the delivery boundary against real independent KiCad output.
    def bundle():
        return detached_side_bundle(source, review, None, None, None,
                                    audit_model=True, common_document=doc)

    def check(body):
        with zipfile.ZipFile(io.BytesIO(body)) as z:
            assert z.read("source-request.json") == source
            assert json.loads(z.read("review/common-design.json")) == doc
            p = json.loads(z.read("review/model-provenance.json"))
            m = json.loads(z.read("review/manifest.json"))
            a = json.loads(z.read("review/model-gerber-audit.json"))
            assert all(x["orderReady"] is False for x in (p, m, a))
            assert p["commonDocumentSha256"] == digest(z.read("review/common-design.json"))
            assert all(p["inputs"][name] == digest(z.read("review/" + name)) for name in p["inputs"])
            assert len(m["layers"]) == 11
            assert all(m["files"][name] == digest(z.read("review/plots/" + name)) for name in m["files"])
            assert p["modelGerberAuditSha256"] == digest(z.read("review/model-gerber-audit.json"))
            assert not any(n.startswith("assembly-review/") for n in z.namelist())

    check(bundle())
    # Even rehashing a different document must not make it deliverable.
    doc_path, prov_path = review / "common-design.json", review / "model-provenance.json"
    original_doc, original_prov = doc_path.read_bytes(), prov_path.read_bytes()
    try:
        changed = json.loads(original_doc)
        changed["project"]["name"] += " modified"
        doc_path.write_text(json.dumps(changed))
        p = json.loads(original_prov)
        p["commonDocumentSha256"] = p["inputs"]["common-design.json"] = digest(doc_path.read_bytes())
        prov_path.write_text(json.dumps(p))
        try:
            bundle()
        except Rejected:
            pass
        else:
            raise AssertionError("Rehashed different document accepted")
    finally:
        doc_path.write_bytes(original_doc)
        prov_path.write_bytes(original_prov)

    password = "x" * 32
    auth = "Basic " + base64.b64encode(("pcbwb:" + password).encode()).decode()
    with tempfile.TemporaryDirectory() as static:
        with BoundedHTTPServer(("127.0.0.1", 0), make_handler("http://unused", static)) as server:
            origin = "http://127.0.0.1:" + str(server.server_port)
            server.RequestHandlerClass = make_handler(origin, static, password=password)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            url = origin + COMMON_SIDE_MODEL_PLOT_API
            headers = {"Origin": origin, "Content-Type": "application/json", "Authorization": auth}
            try:
                for method in ("GET", "HEAD"):
                    with urlopen(Request(url, headers={"Authorization": auth}, method=method), timeout=10) as r:
                        assert r.status == 200
                        if method == "GET":
                            assert json.load(r)["service"] == "pcbwb-common-side-model-plots-v1"
                for raw, h, status in (
                    (source, {k:v for k,v in headers.items() if k != "Authorization"}, 401),
                    (source, {**headers, "Origin": "https://other.test"}, 403),
                    (json.dumps({"document":doc,"localEvidence":1}).encode(), headers, 422),
                ):
                    try:
                        urlopen(Request(url, raw, h), timeout=10)
                    except HTTPError as e:
                        assert e.code == status, e.code
                    else:
                        raise AssertionError("Invalid request accepted")
                with urlopen(Request(url, source, headers), timeout=240) as r:
                    body = r.read()
                    assert r.headers.get_content_type() == "application/zip"
                    assert r.headers["X-PCBWB-Source-SHA256"] == digest(source)
                    assert r.headers["X-PCBWB-Bundle-SHA256"] == digest(body)
                    assert "DO-NOT-ORDER" in r.headers["Content-Disposition"]
                    check(body)
                    # Hand exact HTTP bytes to the browser ZIP verifier regression.
                    (input_path.parent / (input_path.stem + "-hosted.zip")).write_bytes(body)
                    (input_path.parent / (input_path.stem + "-request.json")).write_bytes(source)
                assembly_url = origin + COMMON_SIDE_ASSEMBLY_API
                for method in ("GET", "HEAD"):
                    with urlopen(Request(assembly_url, headers={"Authorization": auth}, method=method), timeout=10) as r:
                        assert r.status == 200
                        if method == "GET":
                            assert json.load(r)["service"] == "pcbwb-common-side-assembly-preview-v1"

                def assembly_request(corrections, document=doc, local=False, request_headers=headers, status=200):
                    raw = json.dumps({"document": document, "localEvidence": local, "corrections": corrections}).encode()
                    try:
                        with urlopen(Request(assembly_url, raw, request_headers), timeout=540) as r:
                            assert status == 200
                            body = r.read()
                            assert r.headers.get_content_type() == "application/zip"
                            assert r.headers["X-PCBWB-Source-SHA256"] == digest(raw)
                            assert r.headers["X-PCBWB-Bundle-SHA256"] == digest(body)
                            assert "DO-NOT-ORDER" in r.headers["Content-Disposition"]
                            with zipfile.ZipFile(io.BytesIO(body)) as archive:
                                assert archive.read("source-request.json") == raw
                                phase = "template" if corrections is None else "assembly"
                                (input_path.parent / (input_path.stem + "-" + phase + "-hosted.zip")).write_bytes(body)
                                (input_path.parent / (input_path.stem + "-" + phase + "-request.json")).write_bytes(raw)
                                return {n: archive.read(n) for n in archive.namelist() if n != "source-request.json"}
                    except HTTPError as exc:
                        assert exc.code == status and status != 200, exc.code
                        if status != 401:
                            assert json.load(exc)["orderReady"] is False

                assembly_request(None, request_headers={**headers, "Origin": "https://other.test"}, status=403)
                assembly_request(None, request_headers={k: v for k, v in headers.items() if k != "Authorization"}, status=401)
                with patch("scripts.manufacturing_server.emit_common_side_timing", wraps=emit_common_side_timing) as timing:
                    template_files = assembly_request(None)
                assert_timing(timing, "assembly-preview", ["model", "template", "package"])
                assert set(template_files) == {"corrections-template.json"}
                template = json.loads(template_files["corrections-template.json"])
                assert template["orderReady"] is False and template["localEvidence"] is False
                assert len(template["placements"]) == 2
                for p in template["placements"]:
                    assert all(p[k] is None for k in ("offsetXmm", "offsetYmm", "angleOffsetDeg", "datumSource", "orientationSource"))
                    p.update(offsetXmm=.3, offsetYmm=-.2, angleOffsetDeg=15,
                             datumSource="Synthetic test datum", orientationSource="Synthetic test angle")
                changed = json.loads(json.dumps(doc))
                changed["project"]["name"] += " changed"
                assembly_request(template, document=changed, status=422)
                assembly_request(template, local=True, status=422)
                with patch("scripts.manufacturing_server.emit_common_side_timing", wraps=emit_common_side_timing) as timing:
                    result = assembly_request(template)
                assert_timing(timing, "assembly-preview", ["model", "template", "correction", "package"])
                assert set(result) == {"REVIEW_ONLY-JLCPCB-BOM.csv", "REVIEW_ONLY-JLCPCB-CPL.csv",
                                       "corrections-review.json", "preview-manifest.json"}
                manifest = json.loads(result["preview-manifest.json"])
                assert manifest["referenceCount"] == 2
                assert manifest["commonDocumentSha256"] == template["commonDocumentSha256"]
                assert manifest["footprintsSha256"] == template["footprintsSha256"]
                assert all(manifest[k] is False for k in ("orderReady", "assemblyVerified", "factoryOriginVerified",
                                                           "partIdentityVerified", "stockVerified"))
                assert manifest["files"] == {n: digest(data) for n, data in result.items() if n != "preview-manifest.json"}
                report = json.loads(result["corrections-review.json"])
                assert report["freshIndependentPosAudit"] is True
                assert report["freshGerberOutlineAudit"] is True
                assert {p["side"] for p in report["placements"]} == {"Top", "Bottom"}
                assert b",100.3,-106.2,Top,15" in result["REVIEW_ONLY-JLCPCB-CPL.csv"]
                assert b",100.3,-93.8,Bottom,195" in result["REVIEW_ONLY-JLCPCB-CPL.csv"]
                print("Authenticated common side assembly template and JLCPCB CSV delivery passed")
                combined_url = origin + COMMON_SIDE_COMBINED_API
                for method in ("GET", "HEAD"):
                    with urlopen(Request(combined_url, headers={"Authorization": auth}, method=method), timeout=10) as r:
                        assert r.status == 200
                        if method == "GET":
                            assert json.load(r)["service"] == "pcbwb-common-side-combined-review-v1"
                raw = json.dumps({"document": doc, "localEvidence": False, "corrections": template}).encode()
                for payload, h, status in (
                    (raw, {k:v for k,v in headers.items() if k != "Authorization"}, 401),
                    (raw, {**headers, "Origin":"https://other.test"}, 403),
                    (json.dumps({"document":doc,"localEvidence":False,"corrections":None}).encode(), headers, 422),
                    (json.dumps({"document":changed,"localEvidence":False,"corrections":template}).encode(), headers, 422),
                ):
                    try:
                        urlopen(Request(combined_url, payload, h), timeout=10)
                    except HTTPError as exc:
                        assert exc.code == status, exc.code
                    else:
                        raise AssertionError("Invalid combined request accepted")
                # A deadline failure must not deliver a partial archive or hold the job slot.
                # Valid input, but no budget: reject before the first engine starts.
                with patch("scripts.manufacturing_server.COMMON_SIDE_ASSEMBLY_BUDGET", 0), \
                        patch("scripts.manufacturing_server.emit_common_side_timing", wraps=emit_common_side_timing) as timing:
                    try:
                        urlopen(Request(combined_url, raw, headers), timeout=10)
                    except HTTPError as exc:
                        assert exc.code == 422
                        assert exc.headers.get_content_type() == "application/json"
                        assert json.load(exc)["orderReady"] is False
                    else:
                        raise AssertionError("Expired review budget returned a result")
                assert_timing(timing, "combined", ["model"], outcome="rejected")
                # The same request must work once the normal budget is restored.
                with patch("scripts.manufacturing_server.emit_common_side_timing", wraps=emit_common_side_timing) as timing, \
                        urlopen(Request(combined_url, raw, headers), timeout=390) as r:
                    body = r.read()
                    assert r.headers.get_content_type() == "application/zip"
                    assert r.headers["X-PCBWB-Source-SHA256"] == digest(raw)
                    assert r.headers["X-PCBWB-Bundle-SHA256"] == digest(body)
                    assert "COMBINED-DO-NOT-ORDER" in r.headers["Content-Disposition"]
                assert_timing(timing, "combined", ["model", "template", "correction", "package"])
                (input_path.parent / (input_path.stem + "-combined-hosted.zip")).write_bytes(body)
                (input_path.parent / (input_path.stem + "-combined-request.json")).write_bytes(raw)
                with zipfile.ZipFile(io.BytesIO(body)) as archive:
                    assert archive.testzip() is None
                    assert len(archive.namelist()) == len(set(archive.namelist()))
                    files = {n: archive.read(n) for n in archive.namelist()}
                summary = json.loads(files.pop("combined-manifest.json"))
                assert summary["format"] == "pcbwb-common-side-combined-review"
                assert all(summary[k] is False for k in ("orderReady", "assemblyVerified",
                           "factoryOriginVerified", "partIdentityVerified", "stockVerified"))
                assert summary["files"] == {n:digest(data) for n,data in files.items()}
                assert files["source-request.json"] == raw
                assert json.loads(files["review/common-design.json"]) == doc
                pm = json.loads(files["review/manifest.json"])
                assert len(pm["layers"]) == 11
                assert all(digest(files["review/plots/" + n]) == h for n,h in pm["files"].items())
                assert any(n.endswith(".drl") for n in pm["files"])
                assert files["assembly-preview/REVIEW_ONLY-JLCPCB-BOM.csv"] == result["REVIEW_ONLY-JLCPCB-BOM.csv"]
                assert files["assembly-preview/REVIEW_ONLY-JLCPCB-CPL.csv"] == result["REVIEW_ONLY-JLCPCB-CPL.csv"]
                preview = {n.removeprefix("assembly-preview/"):v for n,v in files.items()
                           if n.startswith("assembly-preview/")}
                assert set(preview) == set(result)
                correction = json.loads(preview["corrections-review.json"])
                assert correction["boardSha256"] == digest(files["review/reference-4layer.kicad_pcb"])
                assert correction["bomSha256"] == digest(files["assembly-review/review-parts.csv"])
                assert correction["placementSha256"] == digest(files["assembly-review/review-placement.csv"])
                # Rehash a swapped board identity in the assembly manifest: the
                # independently audited plot snapshot must still reject it.
                correction["boardSha256"] = "0" * 64
                preview["corrections-review.json"] = json.dumps(correction).encode()
                manifest = json.loads(preview["preview-manifest.json"])
                manifest["files"]["corrections-review.json"] = digest(preview["corrections-review.json"])
                preview["preview-manifest.json"] = json.dumps(manifest).encode()
                buffer = io.BytesIO()
                with zipfile.ZipFile(buffer, "w") as archive:
                    for n,v in files.items():
                        if not n.startswith("assembly-preview/"):
                            archive.writestr(n,v)
                try:
                    combine_common_side_review(raw, buffer.getvalue(), preview)
                except ValueError:
                    pass
                else:
                    raise AssertionError("Rehashed different board accepted in combined review")
                print("Authenticated combined common side plot/assembly delivery and cross-snapshot rejection passed")

            finally:
                server.shutdown()
                thread.join()
    print("Authenticated common side plot delivery and tamper rejection passed")


if __name__ == "__main__":
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(StageBudgetTests))
    if not result.wasSuccessful():
        raise SystemExit(1)
    main(Path(sys.argv[1]), Path(sys.argv[2]))
