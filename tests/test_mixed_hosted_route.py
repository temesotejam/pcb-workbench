import copy
import hashlib
import json
from http.server import HTTPServer
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from scripts import manufacturing_server as server


class MixedHostedRouteTests(unittest.TestCase):
    def setUp(self):
        def pin(ref, number):
            return {"ref": ref, "pin": number}
        self.doc = {"format": "pcbwb-persistent-mixed-review", "version": 1,
                    "evidence": [], "project": {"schemaVersion": 3,
                    "board": {"width": 30, "height": 25}, "components": [],
                    "nets": [{"name": "SIGNAL", "pins": [pin("J1", "1"), pin("R1", "1")]},
                             {"name": "RETURN", "pins": [pin("J1", "2"), pin("R1", "2")]}],
                    "routes": []}}
        def route(id, net):
            return {"id": id, "net": net["name"], "from": net["pins"][0],
                    "to": net["pins"][1], "width": .25, "layer": "top", "waypoints": []}
        self.doc["project"]["routes"].append(route("T1", self.doc["project"]["nets"][0]))
        self.candidate = copy.deepcopy(self.doc)
        self.candidate["project"]["routes"].append(route("T2", self.candidate["project"]["nets"][1]))
        self.source = json.dumps(self.doc).encode()

    def verify(self, candidate):
        return server.mixed_route_candidate(self.source, json.dumps(candidate).encode())

    def test_append_only_and_source_binding(self):
        result = self.verify(self.candidate)
        self.assertEqual(result["sourceSha256"], hashlib.sha256(self.source).hexdigest())
        self.assertEqual(result["candidate"], self.candidate)
        self.assertEqual(result["addedRoutes"], 1)
        self.assertIs(result["independentDrc"], False)
        self.assertIs(result["orderReady"], False)
        for mutate in (
            lambda d: d["project"]["board"].update(width=32),
            lambda d: d["project"]["routes"][0].update(width=.5),
            lambda d: d["project"]["routes"].pop(),
            lambda d: d["project"]["routes"][1].update(net="SIGNAL"),
            lambda d: d["project"]["routes"][1].update(id="T1"),
            lambda d: d["project"]["routes"][1].update(layer="bottom"),
            lambda d: d["project"]["routes"][1]["to"].update(pin="9"),
            lambda d: d["evidence"].append({}),
            lambda d: d.update(orderReady=True),
        ):
            candidate = copy.deepcopy(self.candidate)
            mutate(candidate)
            with self.subTest(candidate=candidate), self.assertRaises(server.Rejected):
                self.verify(candidate)

    def test_multi_terminal_append_only_forest(self):
        source = copy.deepcopy(self.doc)
        net = source["project"]["nets"][0]
        net["pins"].append({"ref": "R2", "pin": "1"})
        candidate = copy.deepcopy(source)
        candidate["project"]["routes"].extend([
            copy.deepcopy(self.candidate["project"]["routes"][1]),
            {"id": "T3", "net": "SIGNAL", "from": net["pins"][1],
             "to": net["pins"][2], "layer": "top", "width": .25, "waypoints": []},
        ])
        raw = json.dumps(source).encode()
        self.assertEqual(server.mixed_route_candidate(raw, json.dumps(candidate).encode())["addedRoutes"], 2)
        for mutate in (
            lambda d: d["project"]["routes"].pop(),
            lambda d: d["project"]["routes"][-1].update(to=net["pins"][0]),
            lambda d: d["project"]["routes"][-1].update(net="RETURN"),
            lambda d: d["project"]["routes"][-1].update(width=.3),
            lambda d: d["project"]["routes"].append(dict(d["project"]["routes"][-1], id="T4")),
        ):
            invalid = copy.deepcopy(candidate)
            mutate(invalid)
            with self.assertRaises(server.Rejected):
                server.mixed_route_candidate(raw, json.dumps(invalid).encode())

    def test_bounded_runner_and_error(self):
        def run(command, cwd, env, stdout):
            self.assertEqual(command[:3], ["bun", "run", str(server.ROOT / "scripts/workspace-mixed-route.mjs")])
            self.assertEqual(Path(command[3]).read_bytes(), self.source)
            stdout.write(json.dumps(self.candidate).encode())
            return 0
        with patch.object(server, "run_stage", side_effect=run):
            self.assertEqual(json.loads(server.mixed_review_route(self.source)), self.verify(self.candidate))
        with patch.object(server, "run_stage", return_value=1):
            with self.assertRaises(server.Rejected):
                server.mixed_review_route(self.source)
        with patch.object(server, "run_stage", return_value=0):
            with self.assertRaises(server.Rejected):
                server.mixed_review_route(self.source)

    def test_http_capability_origin_and_dispatch(self):
        result = json.dumps(self.verify(self.candidate)).encode()
        calls = []
        def runner(source):
            calls.append(source)
            return result
        with tempfile.TemporaryDirectory() as root:
            with HTTPServer(("127.0.0.1", 0), server.make_handler("http://127.0.0.1:0", Path(root))) as http:
                origin = "http://127.0.0.1:" + str(http.server_port)
                http.RequestHandlerClass = server.make_handler(origin, Path(root), mixed_route_runner=runner)
                thread = threading.Thread(target=http.serve_forever)
                thread.start()
                try:
                    endpoint = origin + server.MIXED_ROUTE_API
                    with urlopen(endpoint, timeout=3) as response:
                        capability = json.load(response)
                        self.assertIs(capability["candidateOnly"], True)
                        self.assertIs(capability["independentDrc"], False)
                    with urlopen(Request(endpoint, method="HEAD"), timeout=3) as response:
                        self.assertEqual(response.read(), b"")
                    for sender in (origin, "https://other.invalid"):
                        request = Request(endpoint, self.source, {"Origin": sender, "Content-Type": "application/json"})
                        if sender == origin:
                            with urlopen(request, timeout=3) as response:
                                self.assertEqual(response.read(), result)
                                self.assertEqual(response.headers.get_content_type(), "application/json")
                        else:
                            with self.assertRaises(HTTPError) as error:
                                urlopen(request, timeout=3)
                            self.assertEqual(error.exception.code, 403)
                    self.assertEqual(calls, [self.source])
                finally:
                    http.shutdown()
                    thread.join()
