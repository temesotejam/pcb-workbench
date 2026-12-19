"""Real hosted common-side smoke, invoked by common-side-model-kicad.mjs."""
import base64
import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
import threading
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import zipfile

from scripts.manufacturing_server import (
    BoundedHTTPServer, make_handler, COMMON_SIDE_MODEL_PLOT_API,
    detached_side_bundle, Rejected,
)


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
            finally:
                server.shutdown()
                thread.join()
    print("Authenticated common side plot delivery and tamper rejection passed")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
