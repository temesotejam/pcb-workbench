"""Test the packaged service directly or through the real TLS proxy.

The TLS mode trusts only the supplied CI local CA; no public DNS or issuance.
"""
import argparse
import base64
import hashlib
import http.client
import io
import json
import os
from pathlib import Path
import socket
import ssl
import time
import zipfile

ROOT = Path(__file__).resolve().parents[1]
HOST = "pcbwb.example.test"
ORIGIN = "https://" + HOST


class LoopbackTLS(http.client.HTTPSConnection):
    """Connect to the local published port but verify the real hostname/SNI."""
    def connect(self):
        raw = socket.create_connection(("127.0.0.1", self.port), self.timeout)
        try:
            self.sock = self._context.wrap_socket(raw, server_hostname=HOST)
        except BaseException:
            raw.close()
            raise


def run(tls_ca=None, *, http_port=80, https_port=443):
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT) if tls_ca else None
    if context:
        context.load_verify_locations(cafile=tls_ca)
    auth = "Basic " + base64.b64encode(
        ("pcbwb:" + os.environ["PCBWB_HOSTED_PASSWORD"]).encode("ascii")
    ).decode("ascii")

    def request(path, body=None, *, authorized=True, origin=ORIGIN, host=HOST):
        headers = {"Host": host}
        if authorized:
            headers["Authorization"] = auth
        if body is not None:
            headers.update({"Origin": origin, "Content-Type": "application/json"})
        conn = (LoopbackTLS(HOST, port=https_port, timeout=400, context=context) if context
                else http.client.HTTPConnection("127.0.0.1", 8765, timeout=400))
        try:
            conn.request("GET" if body is None else "POST", path, body, headers)
            res = conn.getresponse()
            return res.status, {key.lower(): value for key, value in res.getheaders()}, res.read()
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
    if not context:
        assert request("/editor.html", host="wrong.example.test")[0] == 403
    status, headers, _ = request("/editor.html")
    assert status == 200
    if context:
        assert headers.get("strict-transport-security") == "max-age=31536000"
        # Plain HTTP must redirect without supplying any credentials.
        conn = http.client.HTTPConnection("127.0.0.1", http_port, timeout=5)
        try:
            conn.request("GET", "/editor.html", headers={"Host": HOST})
            res = conn.getresponse()
            assert res.status in (301, 308)
            assert res.getheader("Location") == ORIGIN + "/editor.html"
        finally:
            conn.close()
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
        assert headers["x-pcbwb-source-sha256"] == hashlib.sha256(source).hexdigest()
        assert headers["x-pcbwb-bundle-sha256"] == hashlib.sha256(data).hexdigest()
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
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tls-ca", help="Local CI certificate authority PEM")
    parser.add_argument("--http-port", type=int, default=80, help="Local published HTTP port")
    parser.add_argument("--https-port", type=int, default=443, help="Local published HTTPS port")
    args = parser.parse_args()
    if not all(1 <= p <= 65535 for p in (args.http_port, args.https_port)):
        parser.error("Published ports must be in 1..65535")
    run(args.tls_ca, http_port=args.http_port, https_port=args.https_port)
