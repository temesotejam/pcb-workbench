"""Test the packaged service via loopback with the exact external Host/Origin.

Does not claim that DNS, TLS issuance or a public reverse proxy was tested.
"""
import base64
import hashlib
import http.client
import io
import json
import os
from pathlib import Path
import time
import zipfile

ROOT = Path(__file__).resolve().parents[1]
HOST = "pcbwb.example.test"
ORIGIN = "https://" + HOST


def run():
    auth = "Basic " + base64.b64encode(
        ("pcbwb:" + os.environ["PCBWB_HOSTED_PASSWORD"]).encode("ascii")
    ).decode("ascii")

    def request(path, body=None, *, authorized=True, origin=ORIGIN, host=HOST):
        headers = {"Host": host}
        if authorized:
            headers["Authorization"] = auth
        if body is not None:
            headers.update({"Origin": origin, "Content-Type": "application/json"})
        conn = http.client.HTTPConnection("127.0.0.1", 8765, timeout=400)
        try:
            conn.request("GET" if body is None else "POST", path, body, headers)
            res = conn.getresponse()
            return res.status, dict(res.getheaders()), res.read()
        finally:
            conn.close()

    for attempt in range(30):
        try:
            status, _, _ = request("/api/reference-drc")
            if status == 200:
                break
        except OSError:
            pass
        time.sleep(1)
    else:
        raise AssertionError("Packaged server did not become ready")

    assert request("/editor.html", authorized=False)[0] == 401
    assert request("/editor.html", host="wrong.example.test")[0] == 403
    assert request("/editor.html")[0] == 200
    assert request("/api/reference-drc", b"{}", origin="https://wrong.example.test")[0] == 403
    assert request("/api/reference-drc", b"{}")[0] == 422
    for name, vias in (("native-resistors-manual", 0), ("native-resistors-vias", 2)):
        project = json.loads((ROOT / "projects" / name / "native.json").read_bytes())
        source = json.dumps({"workspace": project}).encode()
        status, _, data = request("/api/reference-drc", source)
        assert status == 200, (name, status, data[:1000])
        report = json.loads(data)
        assert report["independentDrcExecuted"] is True
        assert report["orderReady"] is False
        assert report["vias"] == vias
        status, headers, data = request("/api/reference-plots", source)
        assert status == 200, (name, status, data[:1000])
        assert headers["X-PCBWB-Source-SHA256"] == hashlib.sha256(source).hexdigest()
        assert headers["X-PCBWB-Bundle-SHA256"] == hashlib.sha256(data).hexdigest()
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            assert archive.testzip() is None
            assert archive.read("source-request.json") == source
            manifest = json.loads(archive.read("review/manifest.json"))
            verification = json.loads(archive.read("verification.json"))
            assert manifest["orderReady"] is False
            assert manifest["drillParity"]["platedViaHoles"] == vias
            assert verification["layers"] == 8
            assert verification["drillParityRechecked"] is True
        print(name + ": real KiCad DRC and eight-layer plot ZIP passed", flush=True)


if __name__ == "__main__":
    run()
