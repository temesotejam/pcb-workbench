import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from scripts import manufacturing_server as server


class HostedReferenceRouteTest(unittest.TestCase):
    def setUp(self):
        self.source = json.dumps({"workspace": {"schemaVersion": 1}}).encode()
        self.report = {"format": "pcbwb-reference-route-plan", "version": 2,
                       "scope": "untrusted-registered-preview-only",
                       "geometryReviewed": False, "independentDrc": False,
                       "orderReady": False}

    def test_fixed_command_and_report(self):
        def run(command, cwd, env, stdout):
            self.assertEqual(command[:3], ["bun", "run", str(server.ROOT / "scripts/workspace-reference-route.mjs")])
            self.assertEqual(command[3], str(server.ROOT / "dist/catalog.json"))
            self.assertEqual(command[5], str(server.ROOT / "dist/footprint-preview.json"))
            self.assertEqual(json.loads(Path(command[4]).read_text()), {"schemaVersion": 1})
            self.assertEqual(cwd, server.ROOT)
            stdout.write(json.dumps(self.report).encode())
            return 0
        with patch.object(server, "run_stage", side_effect=run):
            self.assertEqual(json.loads(server.reference_route(self.source)), self.report)

    def test_request_rejects_client_settings_and_library(self):
        for extra in ({"settings": {}}, {"catalog": {}}, {"footprints": {}}):
            with self.subTest(extra=extra), patch.object(server, "run_stage") as stage:
                with self.assertRaises(server.Rejected):
                    server.reference_route(json.dumps({"workspace": {"schemaVersion": 1}, **extra}).encode())
                stage.assert_not_called()

    def test_rejects_unsafe_report_and_engine_failure(self):
        for field in ("orderReady", "geometryReviewed", "independentDrc"):
            def run(*args, **kwargs):
                kwargs["stdout"].write(json.dumps({**self.report, field: True}).encode())
                return 0
            with self.subTest(field=field), patch.object(server, "run_stage", side_effect=run):
                with self.assertRaises(server.Rejected):
                    server.reference_route(self.source)
        with patch.object(server, "run_stage", return_value=1):
            with self.assertRaises(server.Rejected):
                server.reference_route(self.source)

    def test_real_engine_if_built(self):
        import shutil
        if not shutil.which("bun") or not (server.ROOT / "dist/footprint-preview.json").exists():
            self.skipTest("built solver and catalog required")
        for name in ("native-resistors-manual", "native-rc-manual"):
            project = json.loads((server.ROOT / "projects" / name / "native.json").read_text())
            project.pop("routes", None)
            source = json.dumps({"workspace": project}).encode()
            report = json.loads(server.reference_route(source))
            self.assertEqual(report["planned"], len(project["nets"]))
            self.assertEqual(report["scope"], "untrusted-registered-preview-only")
            self.assertFalse(report["orderReady"])
