import hashlib
import http.client
import json
import tempfile
import threading
import unittest
from pathlib import Path
from http.server import HTTPServer
from scripts import manufacturing_server as server


class ManufacturingCapabilitiesTest(unittest.TestCase):
    def setUp(self):
        self.static = tempfile.TemporaryDirectory()
        Path(self.static.name, "index.html").write_text("static")
        self.http = HTTPServer(("127.0.0.1", 0), server.SimpleHTTPRequestHandler)
        self.origin = "http://127.0.0.1:" + str(self.http.server_port)
        self.calls = []

        def runner(name, payload):
            def run(source):
                self.calls.append((name, source))
                return payload
            return run

        self.http.RequestHandlerClass = server.make_handler(
            self.origin, self.static.name,
            common_single_four_runner=runner("single", b"single"),
            common_single_four_combined_runner=runner("combined", b"combined"),
            common_mixed_four_runner=runner("mixed", b"mixed"),
            local_tht_runner=runner("local-tht", b"local-tht"),
            local_tht_parts_runner=runner("local-tht-parts", b"local-tht-parts"),
            local_tht_four_runner=runner("local-tht-four", b"local-tht-four"),
            local_tht_four_parts_runner=runner("local-tht-four-parts", b"local-tht-four-parts"),
            local_tht_zone_runner=runner("local-tht-zone", b"local-tht-zone"),
            local_tht_four_zone_runner=runner("local-tht-four-zone", b"local-tht-four-zone"),
            shaped_diagnostic_runner=runner("shaped-diagnostic", b'{"orderReady":false}'),
            shaped_review_runner=runner("shaped", b"shaped"),
            shaped_assembly_runner=runner("shaped-assembly", b"shaped-assembly"),
            shaped_electrical_export_runner=runner("shaped-electrical", b"shaped-electrical"),
            shaped_tht_export_runner=runner("shaped-tht", b"shaped-tht"),
            shaped_zone_runner=runner("shaped-zone", b"shaped-zone"),
            shaped_zone_assembly_runner=runner("shaped-zone-assembly", b"shaped-zone-assembly"),
            reference_runner=runner("reference", b'{"orderReady":false}'))
        self.thread = threading.Thread(target=self.http.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.static.cleanup)
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.thread.join, 5)
        self.addCleanup(self.http.shutdown)

    def request(self, method, path, body=None, headers=None):
        with_connection = http.client.HTTPConnection("127.0.0.1", self.http.server_port, timeout=5)
        try:
            with_connection.request(method, path, body=body, headers=headers or {})
            reply = with_connection.getresponse()
            return reply.status, dict(reply.getheaders()), reply.read()
        finally:
            with_connection.close()

    def test_explicit_tht_envelope(self):
        from unittest.mock import patch
        design = '{"version":1, "note":"日本語"}'
        bindings = '{"bindings":[]}'
        body = json.dumps({"designJson": design, "bindingsJson": bindings}).encode()
        with patch.object(server, "shaped_plated_review", return_value=b"zip") as run:
            self.assertEqual(server.shaped_tht_export(body), b"zip")
            run.assert_called_once_with(design.encode(), assembly_reference=True,
                                        electrical_export=True, binding_source=bindings.encode())
            run.reset_mock()
            for request in (None, {}, {"designJson": {}, "bindingsJson": bindings},
                            {"designJson": design, "bindingsJson": "x" * 65537},
                            {"designJson": design, "bindingsJson": bindings, "catalog": {}},
                            {"designJson": "", "bindingsJson": bindings}):
                with self.subTest(request=type(request)):
                    with self.assertRaises(server.Rejected):
                        server.shaped_tht_export(json.dumps(request).encode())
            run.assert_not_called()

    def test_all_legacy_capabilities_match_get_and_head(self):
        status, headers, raw = self.request("GET", server.CAPABILITIES_API)
        self.assertEqual(status, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        data = json.loads(raw)
        self.assertIs(data["orderReady"], False)
        expected = {
            server.API: "zip",
            server.CATALOG_VERIFY_API: "json",
            server.SHAPED_DIAGNOSTIC_API: "json",
            server.SHAPED_REVIEW_API: "zip",
            server.SHAPED_ASSEMBLY_API: "zip",
            server.SHAPED_ELECTRICAL_EXPORT_API: "zip",
            server.SHAPED_THT_EXPORT_API: "zip",
            server.SHAPED_ZONE_API: "zip",
            server.SHAPED_ZONE_ASSEMBLY_API: "zip",
            server.COMMON_MIXED_FOUR_ZONED_SILK_PREVIEW_API: "json",
            server.COMMON_MIXED_FOUR_ZONE_API: "json",
            server.COMMON_FOUR_ZONE_API: "json",
            server.COMMON_ARTWORK_EDIT_API: "json",
            server.COMMON_ARTWORK_PARTS_API: "zip",
            server.COMMON_MIXED_FOUR_ZONED_SILK_CORRECTION_API: "zip",
            server.COMMON_MIXED_FOUR_ZONED_COMBINED_API: "zip",
            server.COMMON_ARTWORK_CORRECTION_API: "zip",
            server.COMMON_ARTWORK_VARIANT_API: "zip",
            server.COMMON_ZONED_SILK_API: "zip",
            server.COMMON_MIXED_FOUR_ZONE_PLOT_API: "zip",
            server.COMMON_MIXED_FOUR_ZONED_SILK_PARTS_API: "zip",
            server.COMMON_MIXED_FOUR_ZONED_SILK_API: "zip",
            server.COMMON_FOUR_ZONE_PLOT_API: "zip",
            server.COMMON_ZONE_PLOT_API: "zip",
            server.COMMON_ZONE_API: "json",
            server.COMMON_SINGLE_FOUR_CORRECTION_API: "zip",
            server.COMMON_SINGLE_FOUR_COMBINED_API: "zip",
            server.COMMON_SINGLE_FOUR_PARTS_API: "zip",
            server.COMMON_SINGLE_FOUR_API: "zip",
            server.COMMON_SINGLE_FOUR_ZONE_PLOT_API: "zip",
            server.COMMON_SINGLE_FOUR_ZONED_SILK_API: "zip",
            server.COMMON_SINGLE_FOUR_ZONED_SILK_PARTS_API: "zip",
            server.COMMON_API: "zip",
            server.COMMON_LOCAL_API: "zip",
            server.LOCAL_THT_API: "zip",
            server.LOCAL_THT_PARTS_API: "zip",
            server.LOCAL_THT_FOUR_API: "zip",
            server.LOCAL_THT_FOUR_PARTS_API: "zip",
            server.LOCAL_THT_ZONE_API: "zip",
            server.LOCAL_THT_FOUR_ZONE_API: "zip",
            server.MIXED_API: "zip",
            server.COMMON_FOUR_ROUTE_API: "json",
            server.MIXED_ROUTE_API: "json",
            server.MIXED_PARTS_API: "zip",
            server.REFERENCE_API: "json",
            server.INDEPENDENT_PROJECT_API: "zip",
            server.INDEPENDENT_APERTURE_API: "zip",
            server.INDEPENDENT_VIA_API: "zip",
            server.INDEPENDENT_SILK_API: "zip",
            server.INDEPENDENT_COPPER_API: "zip",
            server.INDEPENDENT_COMBINED_API: "zip",
            server.INDEPENDENT_CORRECTION_API: "json",
            server.INDEPENDENT_ANCHOR_API: "zip",
            server.PLOT_API: "zip",
            server.ROUTE_API: "json",
            server.NATIVE_ROUTE_API: "json",
            server.NATIVE_PLOT_API: "zip",
            server.DETACHED_ROUTE_API: "json",
            server.DETACHED_ZONE_API: "json",
            server.COMMON_SIDE_COMBINED_API: "zip",
            server.COMMON_SIDE_ASSEMBLY_API: "zip",
            server.COMMON_MIXED_FOUR_ASSEMBLY_API: "zip",
            server.COMMON_MIXED_FOUR_PARTS_API: "zip",
            server.COMMON_MIXED_FOUR_API: "zip",
            server.COMMON_SIDE_MODEL_PLOT_API: "zip",
            server.DETACHED_MODEL_PLOT_API: "zip",
            server.DETACHED_PLOT_API: "zip",
            server.DETACHED_ZONED_PLOT_API: "zip",
        }
        entries = data["endpoints"]
        self.assertEqual(len(entries), len(expected))
        self.assertEqual({e["path"]: e["response"] for e in entries}, expected)
        for item in entries:
            with self.subTest(path=item["path"]):
                status, get_headers, body = self.request("GET", item["path"])
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(body), item["capability"])
                self.assertIs(item["capability"]["orderReady"], False)
                status, head_headers, body = self.request("HEAD", item["path"])
                self.assertEqual((status, body), (200, b""))
                self.assertEqual(head_headers["Content-Length"], get_headers["Content-Length"])
        self.assertEqual(self.request("HEAD", server.CAPABILITIES_API)[2], b"")
        self.assertEqual(self.calls, [])

    def test_catalog_verify_dispatch_keeps_origin_and_response_scope(self):
        from unittest.mock import patch
        raw = b'{"combined":"YQ==","source":"Yg=="}'
        payload = b'{"orderReady":false,"archiveByteParity":true}'
        headers = {"Origin": self.origin, "Content-Type": "application/json"}
        with patch.object(server, "verify_upload", return_value=payload) as run:
            self.assertEqual(self.request("POST", server.CATALOG_VERIFY_API, raw,
                                         {"Content-Type": "application/json"})[0], 403)
            run.assert_not_called()
            status, response_headers, body = self.request(
                "POST", server.CATALOG_VERIFY_API, raw, headers)
            self.assertEqual((status, body), (200, payload))
            self.assertEqual(response_headers["Content-Type"], "application/json")
            self.assertNotIn("Content-Disposition", response_headers)
            self.assertNotIn("X-PCBWB-Bundle-SHA256", response_headers)
            run.assert_called_once_with(raw)
        with patch.object(server, "verify_upload", side_effect=ValueError("private input")):
            status, _, body = self.request("POST", server.CATALOG_VERIFY_API, raw, headers)
            self.assertEqual(status, 422)
            self.assertNotIn(b"private input", body)
        self.assertEqual(self.calls, [])

    def test_dispatch_keeps_response_type_hashes_and_origin_gate(self):
        source = b"{}"
        headers = {"Origin": self.origin, "Content-Type": "application/json"}
        cases = (
                (server.SHAPED_DIAGNOSTIC_API, "shaped-diagnostic", None),
                (server.SHAPED_REVIEW_API, "shaped", server.SHAPED_REVIEW_FILENAME),
                (server.SHAPED_ASSEMBLY_API, "shaped-assembly", server.SHAPED_ASSEMBLY_FILENAME),
                (server.SHAPED_ELECTRICAL_EXPORT_API, "shaped-electrical", server.SHAPED_ELECTRICAL_EXPORT_FILENAME),
                (server.SHAPED_THT_EXPORT_API, "shaped-tht", server.SHAPED_THT_EXPORT_FILENAME),
                (server.SHAPED_ZONE_API, "shaped-zone", server.SHAPED_ZONE_FILENAME),
                (server.SHAPED_ZONE_ASSEMBLY_API, "shaped-zone-assembly", server.SHAPED_ZONE_ASSEMBLY_FILENAME),
                (server.COMMON_SINGLE_FOUR_API, "single", server.COMMON_SINGLE_FOUR_FILENAME),
                (server.COMMON_SINGLE_FOUR_COMBINED_API, "combined", server.COMMON_SINGLE_FOUR_COMBINED_FILENAME),
                (server.COMMON_MIXED_FOUR_API, "mixed", server.COMMON_MIXED_FOUR_FILENAME),
                (server.LOCAL_THT_API, "local-tht", server.LOCAL_THT_FILENAME),
                (server.LOCAL_THT_PARTS_API, "local-tht-parts", server.LOCAL_THT_PARTS_FILENAME),
                (server.LOCAL_THT_FOUR_API, "local-tht-four", server.LOCAL_THT_FOUR_FILENAME),
                (server.LOCAL_THT_FOUR_PARTS_API, "local-tht-four-parts", server.LOCAL_THT_FOUR_PARTS_FILENAME),
                (server.LOCAL_THT_ZONE_API, "local-tht-zone", server.LOCAL_THT_ZONE_FILENAME),
                (server.LOCAL_THT_FOUR_ZONE_API, "local-tht-four-zone", server.LOCAL_THT_FOUR_ZONE_FILENAME),
                (server.REFERENCE_API, "reference", None))
        for path, name, filename in cases:
            with self.subTest(path=path):
                self.assertEqual(self.request("POST", path, source, {"Content-Type": "application/json"})[0], 403)
                status, result_headers, payload = self.request("POST", path, source, headers)
                self.assertEqual(status, 200)
                self.assertEqual(self.calls[-1], (name, source))
                if filename is None:
                    self.assertEqual(result_headers["Content-Type"], "application/json")
                    self.assertNotIn("Content-Disposition", result_headers)
                    if path == server.SHAPED_DIAGNOSTIC_API:
                        self.assertEqual(json.loads(payload), {"orderReady": False})
                        self.assertNotIn("X-PCBWB-Bundle-SHA256", result_headers)
                else:
                    self.assertEqual(result_headers["Content-Type"], "application/zip")
                    self.assertEqual(result_headers["Content-Disposition"], 'attachment; filename="' + filename + '"')
                    self.assertEqual(result_headers["X-PCBWB-Source-SHA256"], hashlib.sha256(source).hexdigest())
                    self.assertEqual(result_headers["X-PCBWB-Bundle-SHA256"], hashlib.sha256(payload).hexdigest())
        self.assertEqual(self.request("POST", server.CAPABILITIES_API, source, headers)[0], 404)
        self.assertEqual(self.request("GET", server.CAPABILITIES_API, headers={"Host": "invalid"})[0], 403)
        self.assertEqual(self.request("GET", "/index.html")[2], b"static")
        self.assertEqual(self.calls, [(name, source) for _, name, _ in cases])


if __name__ == "__main__":
    unittest.main()
