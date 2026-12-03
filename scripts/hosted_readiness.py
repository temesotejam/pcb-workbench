"""Authenticated, lightweight deployment readiness probe; never runs fabrication."""
import base64
import http.client
import json
import os
import sys

CAPABILITIES = {
    "/api/manufacture": {"service": "pcbwb-manufacturing-v1", "orderReady": False, "qualifiedWorkspace": True},
    "/api/reference-drc": {"service": "pcbwb-reference-drc-v1", "orderReady": False},
    "/api/reference-plots": {"service": "pcbwb-reference-plots-v1", "orderReady": False, "layers": 8},
}


def ready(host, password, port=8765):
    if not host or not password:
        return False
    auth = base64.b64encode(("pcbwb:" + password).encode("ascii")).decode("ascii")
    headers = {"Host": host, "Authorization": "Basic " + auth}
    for path, expected in CAPABILITIES.items():
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
        try:
            conn.request("GET", path, headers=headers)
            res = conn.getresponse()
            if res.status != 200 or res.getheader("Content-Type") != "application/json":
                return False
            body = json.loads(res.read(4097))
            if body != expected or body.get("orderReady") is not False:
                return False
        finally:
            conn.close()
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
    try:
        conn.request("HEAD", "/editor.html", headers=headers)
        return conn.getresponse().status == 200
    finally:
        conn.close()


def main():
    try:
        ok = ready(os.environ.get("PCBWB_DOMAIN"), os.environ.get("PCBWB_HOSTED_PASSWORD"))
    except (OSError, ValueError, http.client.HTTPException):
        ok = False
    # Do not print the credentials, response, or exception details.
    if not ok:
        print("Hosted editor or review API not ready", file=sys.stderr)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
