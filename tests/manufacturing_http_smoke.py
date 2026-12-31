"""Real HTTP integration with the independent manufacturing engines."""
import csv
import hashlib
import io
import json
import threading
import subprocess
from http.server import HTTPServer
from urllib.request import Request, urlopen
from urllib.error import HTTPError
import zipfile
from scripts.manufacturing_server import API, FILES, ROOT, SHAPED_DIAGNOSTIC_API, make_handler

def run():
    with HTTPServer(("127.0.0.1", 0), make_handler("http://unused", ROOT / "dist")) as server:
        origin = "http://127.0.0.1:" + str(server.server_port)
        server.RequestHandlerClass = make_handler(origin, ROOT / "dist")
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            def submit(source, label="invalid fixture"):
                try:
                    return urlopen(Request(origin + API, source, {"Origin":origin,"Content-Type":"application/json"}), timeout=380)
                except HTTPError as error:
                    if label != "invalid fixture":
                        print("HTTP manufacturing failed:", label, error.code,
                              error.read(4096).decode("utf-8", errors="replace"), flush=True)
                    raise
            # Same-origin combined diagnostics use the server-owned catalog and
            # exact request bytes. An unrouted draft must yield findings, not a ZIP.
            endpoint = origin + SHAPED_DIAGNOSTIC_API
            with urlopen(endpoint, timeout=10) as response:
                capability = json.load(response)
            assert capability["diagnosticOnly"] is True and capability["orderReady"] is False
            assert capability["serverCatalog"] is True
            fixture_code = """
import {readFileSync} from "node:fs";
import {functionalShapedFixtures} from "./tests/fixtures/shaped-functional-circuits.mjs";
const read=p=>JSON.parse(readFileSync(p,"utf8"));
console.log(JSON.stringify(functionalShapedFixtures(read("tests/fixtures/ti-independent-land-patterns.json"),read("tests/fixtures/uniroyal-independent-land-pattern.json"))));
"""
            shaped = json.loads(subprocess.check_output(
                ["node", "--input-type=module", "-e", fixture_code], cwd=ROOT))
            assert len(shaped) == 4
            draft = json.loads(json.dumps(shaped[0]["doc"]))
            draft["routes"] = []
            for case in shaped + [{"id": "unrouted", "doc": draft}]:
                raw = json.dumps(case["doc"]).encode()
                with urlopen(Request(endpoint, raw, {"Origin": origin,
                             "Content-Type": "application/json"}), timeout=200) as response:
                    assert response.headers.get_content_type() == "application/json"
                    diagnostic = json.load(response)
                assert diagnostic["requestSha256"] == hashlib.sha256(raw).hexdigest()
                assert diagnostic["serverCatalogFileSha256"] == hashlib.sha256(
                    (ROOT / "library/catalog.json").read_bytes()).hexdigest()
                assert diagnostic["copperLayers"] == (4 if case["doc"]["version"] == 2 else 2)
                assert diagnostic["schematicPcb"]["schematicPcbParity"] is True
                assert diagnostic["schematicPcb"]["erc"]["ercExecuted"] is True
                assert diagnostic["drc"]["executed"] is True
                assert diagnostic["drc"]["boardSha256"] == diagnostic["schematicPcb"]["boardSha256"]
                assert all(diagnostic[k] is False for k in ("orderReady", "ercPassed",
                    "drcPassed", "manufacturingQualified", "physicalContinuityVerified"))
                if case["id"] == "unrouted":
                    assert diagnostic["draftRatlines"] > 0
                    assert diagnostic["drc"]["counts"]["unconnected"] > 0 or diagnostic["drc"]["counts"]["error"] > 0
                print("HTTP shaped combined diagnostic:", case["id"], flush=True)
            for raw, request_origin, status in [(b"{}", origin, 422),
                                                (b"{}", "https://wrong.invalid", 403)]:
                try:
                    urlopen(Request(endpoint, raw, {"Origin": request_origin,
                                "Content-Type": "application/json"}), timeout=10)
                    raise AssertionError("Invalid diagnostic request accepted")
                except HTTPError as error:
                    assert error.code == status
                    assert json.load(error)["orderReady"] is False
            generated = json.loads(subprocess.check_output(["node", str(ROOT / "tests/transaction-fixtures.mjs")], cwd=ROOT))
            cases = [(fixture["id"], json.dumps(fixture["project"]).encode()) for fixture in generated]
            # Exercise the HTTP-specific automatic routing flags and zone fill.
            complex_project = json.loads((ROOT / "tests/fixtures/obstacle-two-layer-multi.json").read_bytes())
            def zone(id, net, layer, y_min, y_max):
                return {"id":id,"net":net,"layer":layer,"clearance":.25,
                        "bounds":{"xMin":-3.8,"xMax":3.8,"yMin":y_min,"yMax":y_max}}
            complex_project["zones"] = [
                zone("Z1","SUPPLY","top",-14.5,-1),
                zone("Z2","SUPPLY_B","top",1,14.5),
                zone("Z3","RETURN","bottom",-14.5,-1),
                zone("Z4","RETURN_B","bottom",1,14.5)]
            cases.append(("two-layer-multi-with-zones", json.dumps(complex_project).encode()))
            for name in ("qualified-chip-1", "qualified-chip-2", "qualified-ic-1", "qualified-ic-2"):
                cases.append((name, (ROOT / f"tests/fixtures/{name}.json").read_bytes()))
            manual = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-manual-coupons.mjs")], cwd=ROOT))
            for fixture in manual:
                cases.append((fixture["id"], json.dumps(fixture["project"]).encode()))
            for fixture in manual:
                mixed = json.loads(json.dumps(fixture["project"]))
                mixed["routes"].pop(0)
                mixed["name"] += "-mixed"
                cases.append((mixed["name"], json.dumps(mixed).encode()))
            via_cases = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-manual-coupons.mjs"), "--vias"], cwd=ROOT))
            for fixture in via_cases:
                cases.append((fixture["id"], json.dumps(fixture["project"]).encode()))
            mixed_via_cases = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-manual-coupons.mjs"), "--vias", "--mixed-vias"], cwd=ROOT))
            for fixture in mixed_via_cases:
                cases.append((fixture["id"], json.dumps(fixture["project"]).encode()))
            forced_cases = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-manual-coupons.mjs"), "--forced-auto-vias"], cwd=ROOT))
            for fixture in forced_cases:
                cases.append((fixture["id"], json.dumps(fixture["project"]).encode()))
            zoned_cases = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-manual-coupons.mjs"), "--zones"], cwd=ROOT))
            for fixture in zoned_cases:
                cases.append((fixture["id"], json.dumps(fixture["project"]).encode()))
            mixed_zone_cases = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-manual-coupons.mjs"), "--mixed-zones"], cwd=ROOT))
            for fixture in mixed_zone_cases:
                cases.append((fixture["id"], json.dumps(fixture["project"]).encode()))
            for mode in ("--zones", "--mixed-zones"):
                ic_zone_cases = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-ic-manual-coupons.mjs"), mode], cwd=ROOT))
                for fixture in ic_zone_cases:
                    cases.append((fixture["id"], json.dumps(fixture["project"]).encode()))
            for path, source in cases:
                with submit(source, path) as response:
                    body = response.read()
                    assert response.headers["X-PCBWB-Source-SHA256"] == hashlib.sha256(source).hexdigest()
                    assert response.headers["X-PCBWB-Bundle-SHA256"] == hashlib.sha256(body).hexdigest()
                    assert response.headers["Content-Type"] == "application/zip"
                with zipfile.ZipFile(io.BytesIO(body)) as archive:
                    assert set(archive.namelist()) == set(FILES) | {"source-project.json","source-sha256.txt"}
                    assert archive.read("source-project.json") == source
                    assert archive.read("source-sha256.txt").decode().strip() == hashlib.sha256(source).hexdigest()
                    validation = json.loads(archive.read("validation.json"))
                    assert validation["orderReady"] is False
                    expected_parts = {part["ref"]: part["lcsc"] for part in json.loads(source)["components"]}
                    expected_refs = set(expected_parts)
                    for name in ("BOM.csv","CPL.csv"):
                        rows = list(csv.DictReader(io.StringIO(archive.read(name).decode("utf-8"))))
                        assert len(rows) == len(expected_refs)
                        assert {row["Designator"] for row in rows} == expected_refs
                        if name == "BOM.csv":
                            assert {row["Designator"]: row["LCSC Part #"] for row in rows} == expected_parts
                    with zipfile.ZipFile(io.BytesIO(archive.read("Gerber.zip"))) as gerber:
                        names = gerber.namelist()
                        assert any(n.lower().endswith((".gbr",".gtl")) and
                                   b"TF.FileFunction,Copper,L1,Top" in gerber.read(n) for n in names), names
                        assert any(n.lower().endswith(".gko") or "edge_cuts" in n.lower() or
                                   "edge.cuts" in n.lower() for n in names), names
                        assert gerber.testzip() is None
                        if path == "two-layer-multi-with-zones":
                            assert validation["drillParity"]["platedViaHoles"] == 4
                            assert len(validation["zoneParity"]) == 4
                            assert all(z["polygonAreaMm2"] > 1 for z in validation["zoneParity"])
                            assert validation["drillParity"]["file"] in names
                            assert any(n.lower().endswith((".gbr",".gbl")) and
                                       b"TF.FileFunction,Copper,L2,Bot" in gerber.read(n) for n in names), names
                        if path.endswith(("-vias", "-vias-mixed")):
                            assert validation["drillParity"]["platedViaHoles"] == 2
                            assert validation["drillParity"]["file"] in names
                            assert any(n.lower().endswith((".gbr", ".gbl")) and
                                       b"TF.FileFunction,Copper,L2,Bot" in gerber.read(n) for n in names), names
                        if path.startswith("qualified-forced-auto-via-"):
                            assert validation["drillParity"]["platedViaHoles"] >= (2 if path.endswith("-1") else 6)
                            assert validation["drillParity"]["file"] in names
                        if path.startswith(("qualified-ic-zone-", "qualified-ic-mixed-zone-")):
                            spec = json.loads(source)["zones"][0]
                            assert len(validation["zoneParity"]) == 1
                            actual = validation["zoneParity"][0]
                            assert actual["net"] == "/" + spec["net"]
                            assert actual["layer"] == ("F.Cu" if spec["layer"] == "top" else "B.Cu")
                            assert actual["polygonAreaMm2"] > 1
                            vias = validation["drillParity"]["platedViaHoles"]
                            assert vias >= (2 if path.endswith("-2") else 0)
                            if vias:
                                assert validation["drillParity"]["file"] in names
                        if path.startswith("qualified-zone-"):
                            spec = json.loads(source)["zones"][0]
                            assert len(validation["zoneParity"]) == 1
                            assert validation["zoneParity"][0]["net"] == "/" + spec["net"]
                            assert validation["zoneParity"][0]["layer"] == ("F.Cu" if spec["layer"] == "top" else "B.Cu")
                            assert validation["zoneParity"][0]["polygonAreaMm2"] > 1
                            assert validation["drillParity"]["platedViaHoles"] == (2 if path.endswith("-2") else 0)
                        if path.startswith("qualified-mixed-zone-"):
                            spec = json.loads(source)["zones"][0]
                            assert len(validation["zoneParity"]) == 1
                            actual = validation["zoneParity"][0]
                            assert actual["net"] == "/" + spec["net"]
                            assert actual["layer"] == ("F.Cu" if spec["layer"] == "top" else "B.Cu")
                            assert actual["polygonAreaMm2"] > 1
                            vias = validation["drillParity"]["platedViaHoles"]
                            assert (vias >= 6 if path.endswith("-2") else vias == 0)
                            if vias:
                                assert validation["drillParity"]["file"] in names
                        print("Gerber archive members:", names, flush=True)
                print("HTTP independent draft verified:", path, flush=True)
            unknown = json.loads((ROOT / "tests/fixtures/qualified-chip-1.json").read_bytes())
            unknown["components"][0]["lcsc"] = "C8545"
            zoned = json.loads((ROOT / "tests/fixtures/qualified-chip-1.json").read_bytes())
            zoned["zones"] = [zone("Z1", zoned["nets"][0]["name"], "top", -3, 3)]
            incomplete = json.loads(json.dumps(manual[0]["project"]))
            moved = incomplete["nets"].pop()
            incomplete["nets"][0]["pins"].extend(moved["pins"])
            incomplete["routes"].pop()
            invalid_via = json.loads(json.dumps(via_cases[0]["project"]))
            invalid_via["routes"][0]["waypoints"][0]["via"]["drill"] = .2
            incomplete_zoned = json.loads(json.dumps(incomplete))
            incomplete_zoned["zones"] = [zone("Z1", incomplete_zoned["nets"][0]["name"], "top", -3, 3)]
            ic_zoned = json.loads((ROOT / "tests/fixtures/qualified-ic-1.json").read_bytes())
            ic_zoned["zones"] = [zone("Z1", ic_zoned["nets"][0]["name"], "top", -3, 3)]
            for invalid in (json.dumps(ic_zoned).encode(), b'{"schemaVersion":1}', json.dumps(unknown).encode(), json.dumps(zoned).encode(), json.dumps(incomplete).encode(), json.dumps(invalid_via).encode(), json.dumps(incomplete_zoned).encode()):
                try:
                    submit(invalid)
                    raise AssertionError("Invalid or unsupported design accepted")
                except HTTPError as error:
                    assert error.code == 422
                    assert json.load(error)["orderReady"] is False
        finally:
            server.shutdown()
            thread.join()

if __name__ == "__main__":
    run()
