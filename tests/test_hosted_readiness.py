"""Readiness regressions with an actual local HTTP listener, not KiCad."""
import base64
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import sys
import threading
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from hosted_readiness import CAPABILITIES, ready


class HostedReadinessTests(unittest.TestCase):
    def setUp(self):
        self.responses = {path: (200, json.dumps(value).encode()) for path, value in CAPABILITIES.items()}
        self.responses["/editor.html"] = (200, b"")
        self.requests = []
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def respond(self):
                owner.requests.append((self.command, self.path, self.headers.get("Host")))
                authorized = self.headers.get("Authorization") == "Basic " + base64.b64encode(b"pcbwb:secret").decode()
                status, body = owner.responses.get(self.path, (404, b""))
                self.send_response(status if authorized else 401)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(body)

            do_GET = do_HEAD = respond

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.thread.join)
        self.addCleanup(self.server.shutdown)

    def check(self, password="secret"):
        return ready("pcbwb.example.test", password, self.server.server_port)

    def test_exact_capabilities_and_editor(self):
        self.assertTrue(self.check())
        self.assertEqual(self.requests, [
            *(("GET", path, "pcbwb.example.test") for path in CAPABILITIES),
            ("HEAD", "/editor.html", "pcbwb.example.test"),
        ])

    def test_missing_credentials(self):
        self.assertFalse(self.check(""))
        self.assertEqual(self.requests, [])

    def test_wrong_credentials(self):
        self.assertFalse(self.check("wrong"))
        self.assertEqual(len(self.requests), 1)

    def test_missing_editor(self):
        self.responses["/editor.html"] = (404, b"")
        self.assertFalse(self.check())

    def test_changed_capability(self):
        self.responses["/api/reference-plots"] = (200, b'{"service":"pcbwb-reference-plots-v1","orderReady":false,"layers":6}')
        self.assertFalse(self.check())

    def test_server_unavailable(self):
        self.responses["/api/manufacture"] = (503, b"")
        self.assertFalse(self.check())


if __name__ == "__main__":
    unittest.main()
