"""Live Chromium download through the actual independent manufacturing service."""
import hashlib
import os
import csv
import io
import difflib
import itertools
import re
import json
import secrets
import subprocess
import tempfile
import threading
import zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from scripts.manufacturing_server import API, FILES, ROOT, make_handler, BoundedHTTPServer

KEY = "pcb-workbench.native-project.v1"



def check_local_identity_browser(context, origin, fixture_dir):
    """Actual authenticated editor -> KiCad ZIP, plus explicit client cancellation."""
    page = context.new_page()
    errors, downloads = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("download", lambda download: downloads.append(download))
    page.on("dialog", lambda dialog: dialog.accept())
    try:
        page.goto(origin + "/editor.html")
        expect(page.locator("#controls")).to_be_visible()
        page.locator("#local-tht-common-panel summary").click()

        def lt(name):
            return page.locator("#local-tht-" + name)

        def save():
            with page.expect_download() as event:
                lt("save").click()
            return json.loads(Path(event.value.path()).read_text(encoding="utf8"))

        def edit(items):
            lt("command").fill(json.dumps({"type": "edit", "edits": items}))
            lt("apply").click()
            expect(lt("status")).to_contain_text("変更反映済み")

        initial = page.evaluate("(key)=>localStorage.getItem(key)", KEY)
        # Create a new two-net board in the browser, not an uploaded board.
        lt("name").fill("Live local identity coupon")
        lt("new").click()
        expect(lt("fabrication-parts")).to_be_disabled()
        expect(lt("fabrication-cancel")).to_be_disabled()
        reference = {"format":"pcbwb-round-tht-reference","version":1,"units":"mm",
                     "manufacturerPart":"SYNTHETIC","package":"2pin",
                     "source":"https://example.invalid/drawing","drawing":"Synthetic only",
                     "datum":"top view +Y up",
                     "pads":[{"pin":"1","x":0,"y":-1.27,"diameter":1.8,"drill":1},
                             {"pin":"2","x":0,"y":1.27,"diameter":1.8,"drill":.8}]}
        edit([{"type":"register-local-tht","id":"local-header","reference":reference},
              {"type":"add-local-component","id":"local-header","x":-6,"y":0,"rotation":0},
              {"type":"add-local-component","id":"local-header","x":6,"y":0,"rotation":0}])
        for number, layer in (("1","top"),("2","bottom")):
            schematic = lt("schematic")
            schematic.locator('[data-ref="J1"] [data-pin="'+number+'"]').click()
            schematic.locator('[data-ref="J2"] [data-pin="'+number+'"]').click()
            expect(lt("fabrication-parts")).to_be_disabled()
            lt("mode").select_option("route")
            lt("layer").select_option(layer)
            lt("preview").locator('[data-local-pad="J1:'+number+'"]').click()
            if number == "1":
                def via_point():
                    lt("preview").scroll_into_view_if_needed()
                    xy = lt("preview").evaluate("(svg)=>{const p=new DOMPoint(0,1.25).matrixTransform(svg.getScreenCTM());return [p.x,p.y]}")
                    page.mouse.click(*xy)
                # A malformed via is rejected without adding a draft point.
                lt("via-drill").fill("0.8")
                lt("via-next").check()
                via_point()
                expect(lt("status")).to_contain_text("拒否")
                expect(lt("preview").locator("[data-local-draft-via]")).to_have_count(0)
                lt("via-drill").fill("0.4")
                via_point()
                expect(lt("preview").locator("[data-local-draft-via]")).to_have_count(1)
                expect(lt("selection")).to_contain_text("現在層 裏")
                expect(lt("via-next")).not_to_be_checked()
                lt("undo-point").click()
                expect(lt("preview").locator("[data-local-draft-via]")).to_have_count(0)
                expect(lt("selection")).to_contain_text("現在層 表")
                lt("via-next").check()
                via_point()
                expect(lt("preview").locator("[data-local-draft-via]")).to_have_count(1)
            lt("preview").locator('[data-local-pad="J2:'+number+'"]').click()
            expect(lt("preview").locator("[data-local-ratline]")).to_have_count(0)
        expect(lt("preview").locator("[data-local-segment]")).to_have_count(3)
        def zoned_download(expected, four):
            project = expected["project"]
            first = project["routes"][0]
            lt("zone-net").select_option(first["net"])
            lt("zone-layer").select_option(first["layer"])
            for field, value in (("xMin", -project["board"]["width"]/2+2),
                                 ("xMax", project["board"]["width"]/2-2),
                                 ("yMin", -project["board"]["height"]/2+2),
                                 ("yMax", project["board"]["height"]/2-2)):
                lt("zone-"+field).fill(str(value))
            lt("zone-add").click()
            expect(lt("status")).to_contain_text("変更反映済み")
            zoned = save()
            assert len(zoned["project"]["zones"]) == 1
            expect(lt("fill-layer")).to_be_disabled()
            expect(lt("preview").locator("[data-local-filled-zone]")).to_have_count(0)
            expect(lt("board")).to_be_disabled()
            expect(lt("fabrication")).to_be_disabled()
            expect(lt("fabrication-parts")).to_be_disabled()
            expect(lt("fabrication-zone")).to_be_enabled()
            scope = "local-tht-" + ("four-layer-" if four else "") + "zone-plots"
            with page.expect_download(timeout=390000) as event:
                with page.expect_response(lambda response: response.url == origin + "/api/" + scope
                                          and response.request.method == "POST", timeout=390000) as received:
                    lt("fabrication-zone").click()
                response = received.value
                assert response.status == 200, response.text()[:1000]
            result = event.value
            assert result.suggested_filename == "PCBWB-LOCAL-THT-" + ("FOUR-LAYER-" if four else "") + "ZONED-DO-NOT-ORDER.zip"
            submitted = response.request.post_data_buffer
            payload = Path(result.path()).read_bytes()
            assert json.loads(submitted) == zoned
            assert response.headers["x-pcbwb-source-sha256"] == hashlib.sha256(submitted).hexdigest()
            assert response.headers["x-pcbwb-bundle-sha256"] == hashlib.sha256(payload).hexdigest()
            with zipfile.ZipFile(result.path()) as archive:
                assert archive.testzip() is None
                manifest = json.loads(archive.read("review-manifest.json"))
                assert manifest["localTht"] is True and manifest["orderReady"] is False
                assert manifest["copperLayers"] == (4 if four else 2)
                assert manifest["drc"]["errors"] == manifest["drc"]["unconnected"] == 0
                assert manifest["zoneParity"][0]["filledPolygons"] > 0
                assert json.loads(archive.read("design.json")) == zoned
            expect(lt("fabrication-status")).to_contain_text("銅箔充填・独立照合済み参考ZIP取得")
            expect(lt("fill-layer")).to_be_enabled()
            expect(lt("fill-layer")).to_have_value(zoned["project"]["zones"][0]["layer"])
            shape = lt("preview").locator("[data-local-filled-zone]")
            expect(shape).to_have_count(1)
            expect(shape).to_have_attribute("data-local-filled-zone", zoned["project"]["zones"][0]["id"])
            path_data = shape.get_attribute("d")
            assert path_data.startswith("M") and path_data.endswith(" Z")
            assert path_data.count(" Z") == manifest["zoneParity"][0]["filledPolygons"]
            expect(lt("fill-status")).to_contain_text("実充填形状")
            assert save() == zoned
            lt("zone-remove").click()
            assert save() == expected
            expect(lt("fill-layer")).to_be_disabled()
            expect(lt("preview").locator("[data-local-filled-zone]")).to_have_count(0)
            expect(lt("fabrication-zone")).to_be_disabled()
            print("Live Chromium local identity zoned archive verified:", 4 if four else 2, flush=True)
            # A zone on the same net permits fill review, not ordinary export.
            edit([{"type":"remove-route","id":first["id"]}])
            expect(lt("preview").locator("[data-local-ratline]")).not_to_have_count(0)
            expect(lt("fabrication-zone")).to_be_disabled()
            lt("zone-net").select_option(first["net"])
            lt("zone-layer").select_option("top")
            lt("zone-add").click()
            expect(lt("fabrication-zone")).to_be_enabled()
            expect(lt("fabrication")).to_be_disabled()
            expect(lt("preview").locator("[data-local-ratline]")).not_to_have_count(0)
            expect(lt("fill-layer")).to_be_disabled()
            expect(lt("show-trace-gaps")).to_be_disabled()
            gap_count = lt("preview").locator("[data-local-ratline]").count()
            assert gap_count > 0
            zone_only = save()
            with page.expect_download(timeout=390000) as event:
                with page.expect_response(lambda response: response.url == origin + "/api/" + scope
                                          and response.request.method == "POST", timeout=390000) as received:
                    lt("fabrication-zone").click()
                response = received.value
                assert response.status == 200, response.text()[:1000]
            assert json.loads(response.request.post_data_buffer) == zone_only
            with zipfile.ZipFile(event.value.path()) as archive:
                manifest = json.loads(archive.read("review-manifest.json"))
                assert manifest["drc"]["errors"] == manifest["drc"]["unconnected"] == 0
                assert manifest["orderReady"] is False
                assert json.loads(archive.read("design.json")) == zone_only
            expect(lt("fill-status")).to_contain_text("独立DRC：未接続 0")
            expect(lt("preview").locator("[data-local-ratline]")).to_have_count(0)
            expect(lt("show-trace-gaps")).to_be_enabled()
            expect(lt("show-trace-gaps")).not_to_be_checked()
            lt("show-trace-gaps").check()
            expect(lt("preview").locator("[data-local-trace-only]")).to_have_count(gap_count)
            lt("show-trace-gaps").uncheck()
            expect(lt("preview").locator("[data-local-ratline]")).to_have_count(0)
            assert save() == zone_only
            expect(lt("fabrication")).to_be_disabled()
            lt("zone-remove").click()
            expect(lt("show-trace-gaps")).to_be_disabled()
            expect(lt("preview").locator("[data-local-ratline]")).to_have_count(gap_count)
            expect(lt("preview").locator("[data-local-trace-only]")).to_have_count(0)
            expect(lt("fill-layer")).to_be_disabled()
            expect(lt("fabrication-zone")).to_be_disabled()
            print("Live Chromium zone-mediated connectivity and invalidation verified:", 4 if four else 2, flush=True)
            lt("load").set_input_files({"name":"restored.json","mimeType":"application/json",
                                        "buffer":json.dumps(expected).encode()})
            expect(lt("fabrication")).to_be_enabled()
            assert save() == expected


        endpoint = origin + "/api/local-tht-parts-review"
        two_layer_documents = []
        for mixed in (False, True):
            if mixed:
                fixture = fixture_dir / "identity-tht-mixed.json"
                lt("load").set_input_files(fixture)
                expect(lt("preview").locator('[data-local-pad="R1:1"]')).to_have_count(1)
            expected = save()
            two_layer_documents.append(expected)
            assert len(expected["project"]["components"]) == 2
            assert sum("localPartId" in c for c in expected["project"]["components"]) == (1 if mixed else 2)
            via_count = sum("via" in point for route in expected["project"]["routes"] for point in route["waypoints"])
            if not mixed:
                assert via_count == 1
                assert expected["project"]["routes"][0]["waypoints"] == [{"x": 0, "y": -1.25, "via": {"diameter": 0.8, "drill": 0.4}}]
            expect(lt("fabrication-parts")).to_be_enabled()
            count = len(downloads)
            with page.expect_download(timeout=390000) as event:
                with page.expect_response(lambda response: response.url == endpoint
                                          and response.request.method == "POST",
                                          timeout=390000) as response_event:
                    lt("fabrication-parts").click()
                response = response_event.value
                assert response.status == 200, response.text()[:1000]
            result = event.value
            assert result.suggested_filename == "PCBWB-LOCAL-THT-PARTS-DO-NOT-ORDER.zip"
            assert len(downloads) == count + 1
            submitted = response.request.post_data_buffer
            payload = Path(result.path()).read_bytes()
            assert json.loads(submitted) == expected
            assert response.headers["x-pcbwb-source-sha256"] == hashlib.sha256(submitted).hexdigest()
            assert response.headers["x-pcbwb-bundle-sha256"] == hashlib.sha256(payload).hexdigest()
            with zipfile.ZipFile(result.path()) as archive:
                assert archive.testzip() is None
                manifest = json.loads(archive.read("review-manifest.json"))
                assert manifest["format"] == "pcbwb-local-tht-parts-review"
                assert manifest["orderReady"] is False and manifest["manufacturingQualified"] is False
                assert manifest["independentDrcExecuted"] is True
                assert manifest["drc"]["errors"] == manifest["drc"]["unconnected"] == 0
                assert manifest["drill"]["platedComponentHoles"] == (2 if mixed else 4)
                assert manifest["drill"]["platedViaHoles"] == via_count
                assert manifest["netAudit"]["serializedNetAssignmentsVerified"] is True
                assert json.loads(archive.read("design.json")) == expected
                assert len(manifest["files"]) == 14
                assert set(archive.namelist()) == set(manifest["files"]) | {"review-manifest.json"}
                for name, record in manifest["files"].items():
                    data = archive.read(name)
                    assert len(data) == record["bytes"]
                    assert hashlib.sha256(data).hexdigest() == record["sha256"]
                audit = json.loads(archive.read("REVIEW_ONLY-anchor-audit.json"))
                assert audit["anchorParity"] is True and audit["modelAngleParity"] is True
                assert audit["reviewPartsPlacementParity"] is True
                assert all(audit[key] is False for key in ("centroidVerified","rotationVerified","assemblyVerified","orderReady"))
                assert {p["ref"] for p in audit["placements"]} == {c["ref"] for c in expected["project"]["components"]}
            expect(lt("fabrication-status")).to_contain_text("参考部品・配置 2 件")
            expect(lt("fabrication-status")).to_contain_text("発注不可")
            expect(lt("fabrication-cancel")).to_be_disabled()
            assert save() == expected
            assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == initial
            print("Live Chromium local identity parts archive verified:", "mixed" if mixed else "THT-only", flush=True)
            zoned_download(expected, False)

        # Only this POST is synthetic: observe the actual browser AbortSignal while
        # keeping real capability discovery and the prior real ZIP successes.
        page.evaluate("""() => {
            const original = window.fetch;
            window.__localThtCancelTest = {original, started:false, aborted:false};
            window.fetch = function(input, init) {
                if (new URL(input, location.href).pathname !== "/api/local-tht-parts-review"
                    || init?.method !== "POST") return original.call(this,input,init);
                window.__localThtCancelTest.started = true;
                return new Promise((resolve,reject) => {
                    init.signal.addEventListener("abort", () => {
                        window.__localThtCancelTest.aborted = true;
                        reject(new DOMException("Aborted","AbortError"));
                    }, {once:true});
                });
            };
        }""")
        count = len(downloads)
        lt("fabrication-parts").click()
        page.wait_for_function("()=>window.__localThtCancelTest.started")
        expect(lt("fabrication-cancel")).to_be_enabled()
        expect(lt("fabrication-parts")).to_be_disabled()
        lt("fabrication-cancel").click()
        expect(lt("fabrication-status")).to_contain_text("取得を中止しました")
        expect(lt("fabrication-cancel")).to_be_disabled()
        expect(lt("fabrication-parts")).to_be_enabled()
        assert page.evaluate("()=>window.__localThtCancelTest.aborted")
        assert len(downloads) == count
        page.evaluate("()=>{window.fetch=window.__localThtCancelTest.original;delete window.__localThtCancelTest}")
        assert save() == expected
        assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == initial
        assert not errors, errors
        print("Chromium local identity explicit cancellation verified (synthetic POST)", flush=True)

        endpoint = origin + "/api/local-tht-four-layer-fabrication-review"
        for previous in two_layer_documents:
            lt("load").set_input_files({"name":"two.json","mimeType":"application/json",
                                        "buffer":json.dumps(previous).encode()})
            lt("upgrade-four").click()
            expect(lt("status")).to_contain_text("変更反映済み")
            expected = save()
            assert expected["version"] == 2 and expected["project"]["schemaVersion"] == 4
            assert expected["project"]["board"]["copperLayerCount"] == 4
            expect(lt("fabrication")).to_be_enabled()
            expect(lt("fabrication-parts")).to_be_enabled()
            with page.expect_download(timeout=390000) as event:
                with page.expect_response(lambda response: response.url == endpoint
                                          and response.request.method == "POST", timeout=390000) as received:
                    lt("fabrication").click()
                response = received.value
                assert response.status == 200, response.text()[:1000]
            result = event.value
            assert result.suggested_filename == "PCBWB-LOCAL-THT-FOUR-LAYER-REVIEW-DO-NOT-ORDER.zip"
            submitted = response.request.post_data_buffer
            payload = Path(result.path()).read_bytes()
            assert json.loads(submitted) == expected
            assert response.headers["x-pcbwb-source-sha256"] == hashlib.sha256(submitted).hexdigest()
            assert response.headers["x-pcbwb-bundle-sha256"] == hashlib.sha256(payload).hexdigest()
            with zipfile.ZipFile(result.path()) as archive:
                assert archive.testzip() is None
                manifest = json.loads(archive.read("review-manifest.json"))
                assert manifest["format"] == "pcbwb-local-tht-four-layer-fabrication-review"
                assert manifest["orderReady"] is False and manifest["manufacturingQualified"] is False
                assert manifest["independentDrcExecuted"] is True
                assert manifest["drc"]["errors"] == manifest["drc"]["unconnected"] == 0
                assert set(manifest["gerber"]["layers"]) == {"F.Cu","In1.Cu","In2.Cu","B.Cu"}
                assert "assemblyReview" not in manifest
                assert len(manifest["files"]) == 13
                assert set(archive.namelist()) == set(manifest["files"]) | {"review-manifest.json"}
                assert json.loads(archive.read("design.json")) == expected
                for name, record in manifest["files"].items():
                    data = archive.read(name)
                    assert len(data) == record["bytes"]
                    assert hashlib.sha256(data).hexdigest() == record["sha256"]
            expect(lt("fabrication-status")).to_contain_text("4層独立照合済み参考ZIP取得")
            expect(lt("fabrication-cancel")).to_be_disabled()
            assert save() == expected
            assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == initial
            print("Live Chromium four-layer local identity archive verified", flush=True)
            parts_endpoint = origin + "/api/local-tht-four-layer-parts-review"
            with page.expect_download(timeout=390000) as event:
                with page.expect_response(lambda response: response.url == parts_endpoint
                                          and response.request.method == "POST", timeout=390000) as received:
                    lt("fabrication-parts").click()
                response = received.value
                assert response.status == 200, response.text()[:1000]
            result = event.value
            assert result.suggested_filename == "PCBWB-LOCAL-THT-FOUR-LAYER-PARTS-DO-NOT-ORDER.zip"
            submitted = response.request.post_data_buffer
            payload = Path(result.path()).read_bytes()
            assert json.loads(submitted) == expected
            assert response.headers["x-pcbwb-source-sha256"] == hashlib.sha256(submitted).hexdigest()
            assert response.headers["x-pcbwb-bundle-sha256"] == hashlib.sha256(payload).hexdigest()
            with zipfile.ZipFile(result.path()) as archive:
                assert archive.testzip() is None
                manifest = json.loads(archive.read("review-manifest.json"))
                assert manifest["format"] == "pcbwb-local-tht-four-layer-parts-review"
                assert manifest["orderReady"] is False and manifest["manufacturingQualified"] is False
                assert manifest["independentDrcExecuted"] is True
                assert manifest["drc"]["errors"] == manifest["drc"]["unconnected"] == 0
                assert set(manifest["gerber"]["layers"]) == {"F.Cu","In1.Cu","In2.Cu","B.Cu"}
                assert len(manifest["files"]) == 16
                assert set(archive.namelist()) == set(manifest["files"]) | {"review-manifest.json"}
                assert json.loads(archive.read("design.json")) == expected
                assert manifest["assemblyReview"]["count"] == len(expected["project"]["components"])
                assert manifest["assemblyReview"]["anchorParity"] is True
                assert manifest["assemblyReview"]["orderReady"] is False
                for name, record in manifest["files"].items():
                    data = archive.read(name)
                    assert len(data) == record["bytes"]
                    assert hashlib.sha256(data).hexdigest() == record["sha256"]
            expect(lt("fabrication-status")).to_contain_text("参考部品・配置")
            expect(lt("fabrication-cancel")).to_be_disabled()
            assert save() == expected
            assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == initial
            print("Live Chromium four-layer local identity parts archive verified", flush=True)
            zoned_download(expected, True)
        # Only this POST is synthetic: observe the actual browser AbortSignal while
        # keeping real capability discovery and the prior real ZIP successes.
        page.evaluate("""() => {
            const original = window.fetch;
            window.__localThtCancelTest = {original, started:false, aborted:false};
            window.fetch = function(input, init) {
                if (new URL(input, location.href).pathname !== "/api/local-tht-four-layer-parts-review"
                    || init?.method !== "POST") return original.call(this,input,init);
                window.__localThtCancelTest.started = true;
                return new Promise((resolve,reject) => {
                    init.signal.addEventListener("abort", () => {
                        window.__localThtCancelTest.aborted = true;
                        reject(new DOMException("Aborted","AbortError"));
                    }, {once:true});
                });
            };
        }""")
        count = len(downloads)
        lt("fabrication-parts").click()
        page.wait_for_function("()=>window.__localThtCancelTest.started")
        expect(lt("fabrication-cancel")).to_be_enabled()
        expect(lt("fabrication")).to_be_disabled()
        lt("fabrication-cancel").click()
        expect(lt("fabrication-status")).to_contain_text("取得を中止しました")
        expect(lt("fabrication-cancel")).to_be_disabled()
        expect(lt("fabrication")).to_be_enabled()
        assert page.evaluate("()=>window.__localThtCancelTest.aborted")
        assert len(downloads) == count
        page.evaluate("()=>{window.fetch=window.__localThtCancelTest.original;delete window.__localThtCancelTest}")
        assert save() == expected
        assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == initial
        assert not errors, errors
        print("Chromium four-layer explicit cancellation verified (synthetic POST)", flush=True)
        assert not errors, errors
        # Reuse the known live two-net coupon, changing only the declared
        # first plated pad shape. The first net must connect via real copper.
        shaped = json.loads(json.dumps(two_layer_documents[0]))
        reference = shaped["localParts"][0]["reference"]
        reference["format"] = "pcbwb-shaped-tht-reference"
        reference["pads"] = [
            {"pin":p["pin"],"x":p["x"],"y":p["y"],"shape":"rect" if i==0 else "circle",
             "width":p["diameter"],"height":p["diameter"],"drill":p["drill"]}
            for i,p in enumerate(reference["pads"])]
        def direct_shaped_review(endpoint):
            # Real service, exact editor snapshot, no intermediate file is loaded by the review page.
            before_review = save()
            with page.expect_download() as exported:
                lt("shaped-review-source").click()
            expected_source = json.loads(Path(exported.value.path()).read_text(encoding="utf8"))
            with page.expect_popup() as opened:
                lt("shaped-review-direct").click()
            review = opened.value
            review.on("pageerror", lambda error: errors.append(str(error)))
            sent = []
            review.on("request", lambda request: sent.append(request.url) if request.method == "POST" else None)
            try:
                expect(review.locator("#fresh-source-note")).to_contain_text("未送信", timeout=30000)
                expect(review.locator("#review")).to_be_disabled()
                expect(review.locator("#pin-audit")).to_be_disabled()
                expect(review.locator("#pin-save")).to_be_disabled()
                expect(review.locator("#land-reference")).to_be_disabled()
                expect(review.locator("#land-audit")).to_be_disabled()
                expect(review.locator("#land-save")).to_be_disabled()
                review.once("dialog", lambda dialog: dialog.dismiss())
                review.locator("#fresh-open").click()
                expect(review.locator("#fresh-source-note")).to_contain_text("未送信")
                assert not sent, sent
                review.once("dialog", lambda dialog: dialog.accept())
                with review.expect_response(lambda response: response.url == origin + endpoint
                                            and response.request.method == "POST", timeout=390000) as response:
                    review.locator("#fresh-open").click()
                assert response.value.status == 200
                raw = response.value.request.post_data_buffer
                assert json.loads(raw) == expected_source
                expect(review.locator("#status")).to_contain_text("新規検証応答の内部整合性確認済み", timeout=390000)
                expect(review.locator("#review")).to_be_enabled()
                template = json.loads(review.locator("#evidence").input_value())
                # The HTTP digest binds the original compact request bytes;
                # the template binds the separately serialized archive design.json.
                headers = response.value.headers
                assert headers["x-pcbwb-source-sha256"] == hashlib.sha256(raw).hexdigest()
                bundle = response.value.body()
                assert headers["x-pcbwb-bundle-sha256"] == hashlib.sha256(bundle).hexdigest()
                with zipfile.ZipFile(io.BytesIO(bundle)) as archive:
                    design = archive.read("design.json")
                    manifest = json.loads(archive.read("review-manifest.json"))
                    archived_hash = hashlib.sha256(design).hexdigest()
                    assert json.loads(design) == expected_source
                    assert manifest["files"]["design.json"]["sha256"] == archived_hash
                    assert manifest["independentAnchorEvidence"]["designSha256"] == archived_hash
                    assert template["designSha256"] == archived_hash
                expect(review.locator("#fresh-source-note")).to_contain_text(headers["x-pcbwb-source-sha256"])
                expect(review.locator("#fresh-source-note")).to_contain_text(archived_hash)
                assert len(template["placements"]) == 2
                expect(review.locator("#pin-audit")).to_be_enabled()
                review.locator("#pin-audit").click()
                expect(review.locator("#pin-status")).to_contain_text("ERC未実施・発注不可")
                expect(review.locator("#pin-save")).to_be_enabled()
                with review.expect_download() as pin_file:
                    review.locator("#pin-save").click()
                diagnostic = json.loads(Path(pin_file.value.path()).read_text(encoding="utf8"))
                model = expected_source["design"] if expected_source.get("format") == "pcbwb-shaped-zone-review" else expected_source
                expected_nets = {(pin["ref"], pin["pin"]): net["name"] for net in model["nets"] for pin in net["pins"]}
                assert diagnostic["designSha256"] == archived_hash
                assert diagnostic["boardSha256"] == template["boardSha256"]
                assert diagnostic["manifestSha256"] == template["manifestSha256"]
                assert diagnostic["orderReady"] is False and diagnostic["ercPassed"] is False and diagnostic["archiveAuthenticated"] is False
                assert [r["ref"] for r in diagnostic["rows"]] == [c["ref"] for c in model["components"]]
                for row, component in zip(diagnostic["rows"], model["components"]):
                    assert {p["pin"] for p in row["pins"]} == {p["pin"] for p in component["reference"]["pads"]}
                    for pin in row["pins"]:
                        assert pin["net"] == expected_nets.get((row["ref"], pin["pin"]))
                # The THT-only live coupon cannot be certified by unrelated SMD reference data.
                expect(review.locator("#land-reference")).to_be_enabled()
                review.locator("#land-reference").set_input_files(ROOT / "tests/fixtures/ti-independent-land-patterns.json")
                expect(review.locator("#land-audit")).to_be_enabled()
                review.locator("#land-audit").click()
                expect(review.locator("#land-status")).to_contain_text("照合不可")
                expect(review.locator("#land-save")).to_be_disabled()
                # Selecting an offline archive clears the previous result, and
                # the same archive can be diagnosed without a second POST.
                review.locator("#archive").set_input_files({"name":"review.zip","mimeType":"application/zip","buffer":bundle})
                expect(review.locator("#pin-save")).to_be_disabled()
                expect(review.locator("#pin-result")).to_have_text("")
                expect(review.locator("#land-status")).to_have_text("未照合")
                expect(review.locator("#land-audit")).to_be_disabled()
                review.locator("#open").click()
                expect(review.locator("#pin-audit")).to_be_enabled(timeout=30000)
                review.locator("#pin-audit").click()
                expect(review.locator("#pin-status")).to_contain_text("ERC未実施・発注不可")
                assert sent == [origin + endpoint]
                assert save() == before_review
                assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == initial
                print("Live direct shaped evidence snapshot:", endpoint, flush=True)
            finally:
                review.close()

        # Real browser authoring -> explicit snapshot handoff -> actual KiCad service.
        fixture_code = """import {readFileSync} from 'node:fs';
import {functionalShapedFixtures} from './tests/fixtures/shaped-functional-circuits.mjs';
const read=p=>JSON.parse(readFileSync(p,'utf8'));
console.log(JSON.stringify(functionalShapedFixtures(read('tests/fixtures/ti-independent-land-patterns.json'),read('tests/fixtures/uniroyal-independent-land-pattern.json'))));"""
        functional = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", fixture_code], cwd=ROOT, text=True))
        # Browser-side supplier sidecar, independent from the routed fixtures.
        for version in (1, 2):
            binding_page = context.new_page()
            binding_page.on("pageerror", lambda error: errors.append(str(error)))
            try:
                binding_page.goto(origin + "/shaped-circuit-block-editor.html")
                expect(binding_page.locator("#editor-startup")).to_have_text("編集機能の準備が完了しました。", timeout=15000)
                expect(binding_page.locator("#load")).to_be_enabled()
                assert not binding_page.locator("#editor-controls").evaluate("(node)=>node.inert")
                candidate = binding_page.evaluate("""async version => {
                    const {registeredRoundThtReference}=await import("./registered-round-tht.js");
                    return {format:"pcbwb-detached-round-tht-board",version,
                        board:{width:36,height:36,...(version===2?{copperLayerCount:4}:{})},
                        components:[{ref:"J1",reference:registeredRoundThtReference("C158012"),pcb:{x:-8,y:0,rotation:0}},
                            {ref:"J2",reference:registeredRoundThtReference("C144395"),pcb:{x:8,y:0,rotation:0}}],
                        nets:[],routes:[]};
                }""", version)
                binding_page.locator("#load").set_input_files({"name":"binding-design.json","mimeType":"application/json","buffer":json.dumps(candidate).encode()})
                expect(binding_page.locator("#status")).to_contain_text("作業コピーを検証")
                binding_page.locator("details").filter(has=binding_page.locator("#catalog-pin-load")).locator("summary").first.click()
                binding_page.locator("#catalog-pin-load").click()
                j1 = binding_page.locator('[data-tht-ref="J1"]')
                j2 = binding_page.locator('[data-tht-ref="J2"]')
                expect(j1).to_be_enabled()
                expect(j2).to_be_enabled()
                expect(j1).to_have_value("")
                expect(binding_page.locator("#tht-binding-save")).to_be_disabled()
                preview = binding_page.locator("#catalog-bom-table-preview")
                table_text = binding_page.locator("#catalog-bom-table-text")
                table_save = binding_page.locator("#catalog-bom-table-download")
                table_status = binding_page.locator("#catalog-bom-table-status")
                expect(table_save).to_be_disabled()
                preview.click()
                expect(table_status).to_contain_text("生成不可")
                expect(table_save).to_be_disabled()
                j1.select_option("C158012")
                preview.click()
                expect(table_status).to_contain_text("生成不可")
                j2.select_option("C144395")
                raw = binding_page.locator("#current").input_value().encode()
                preview.click()
                expect(table_status).to_contain_text("2 部品 / 2 グループ")
                expect(table_save).to_be_enabled()
                with binding_page.expect_download() as bom_event:
                    table_save.click()
                assert bom_event.value.suggested_filename == "REVIEW_ONLY-catalog-identity-BOM.csv"
                csv_raw = Path(bom_event.value.path()).read_bytes().decode("utf8")
                assert csv_raw.replace("\r\n", "\n") == table_text.input_value()
                rows = list(csv.DictReader(io.StringIO(csv_raw)))
                assert {row["Designator"]: row["LCSC Part #"] for row in rows} == {"J1":"C158012","J2":"C144395"}
                assert binding_page.locator("#current").input_value().encode() == raw
                j2.select_option("")
                expect(table_save).to_be_disabled()
                expect(table_text).to_have_value("")
                j2.select_option("C144395")
                preview.click()
                expect(table_save).to_be_enabled()
                with binding_page.expect_download() as binding_event:
                    binding_page.locator("#tht-binding-save").click()
                assert binding_event.value.suggested_filename == "DO_NOT_ORDER-tht-supplier-bindings.json"
                sidecar = json.loads(Path(binding_event.value.path()).read_text(encoding="utf8"))
                assert sidecar == {"format":"pcbwb-tht-supplier-bindings","version":1,"designSha256":hashlib.sha256(raw).hexdigest(),
                                   "bindings":[{"ref":"J1","lcsc":"C158012"},{"ref":"J2","lcsc":"C144395"}]}
                with binding_page.expect_download() as design_event:
                    binding_page.locator("#save").click()
                assert Path(design_event.value.path()).read_bytes() == raw
                assert json.loads(raw) == candidate
                binding_page.locator("#catalog-pin-clear").click()
                expect(table_save).to_be_disabled()
                expect(table_text).to_have_value("")
                expect(j1).to_have_count(0)
                expect(binding_page.locator("#tht-binding-save")).to_be_disabled()
                binding_page.locator("#catalog-pin-load").click()
                expect(j1).to_have_value("")
                def import_binding(value):
                    binding_page.locator("#tht-binding-file").set_input_files(
                        {"name":"bindings.json","mimeType":"application/json","buffer":json.dumps(value).encode()})
                    binding_page.locator("#tht-binding-import").click()
                import_binding(sidecar)
                expect(binding_page.locator("#tht-binding-status")).to_contain_text("再読込しました")
                expect(j1).to_have_value("C158012")
                expect(j2).to_have_value("C144395")
                preview.click()
                expect(table_save).to_be_enabled()
                import_binding({**sidecar,"designSha256":"0"*64})
                expect(table_save).to_be_disabled()
                expect(binding_page.locator("#tht-binding-status")).to_contain_text("再読込不可")
                expect(j1).to_have_value("C158012")
                expect(j2).to_have_value("C144395")
                assert binding_page.locator("#current").input_value().encode() == raw
                import_binding({**sidecar,"bindings":[sidecar["bindings"][0]]})
                expect(binding_page.locator("#tht-binding-status")).to_contain_text("再読込しました")
                expect(j1).to_have_value("C158012")
                expect(j2).to_have_value("")
                expect(table_save).to_be_disabled()
                binding_page.locator("#placement-ref").select_option("J1")
                binding_page.locator("#placement-x").fill("-9")
                binding_page.locator("#move-component").click()
                expect(binding_page.locator("#status")).to_contain_text("部品配置を更新")
                expect(j1).to_have_value("")
                expect(binding_page.locator("#tht-binding-save")).to_be_disabled()
                import_binding(sidecar)
                expect(binding_page.locator("#tht-binding-status")).to_contain_text("再読込不可")
                expect(j1).to_have_value("")
                binding_page.locator("#undo-design").click()
                expect(j1).to_have_value("")
                assert binding_page.locator("#current").input_value().encode() == raw
            finally:
                binding_page.close()
        # Real explicit THT endpoint: use the same 2/4-layer connector placement
        # as the independent CLI tests, and require a consented archive download.
        for fixture in functional:
            if not fixture["id"].startswith("schmitt"):
                continue
            bound_page = context.new_page()
            bound_page.on("pageerror", lambda error: errors.append(str(error)))
            try:
                bound_page.goto(origin + "/shaped-circuit-block-editor.html")
                expect(bound_page.locator("#editor-startup")).to_have_text("編集機能の準備が完了しました。", timeout=15000)
                expect(bound_page.locator("#load")).to_be_enabled()
                assert not bound_page.locator("#editor-controls").evaluate("(node)=>node.inert")
                doc = json.loads(json.dumps(fixture["doc"]))
                reference = bound_page.evaluate("""async () => {
                    const {registeredRoundThtReference}=await import("./registered-round-tht.js");
                    return registeredRoundThtReference("C158012");
                }""")
                placement = {"x":-12,"y":0,"rotation":90} if doc["version"] == 2 else {"x":0,"y":12,"rotation":0}
                doc["components"].append({"ref":"J3","reference":reference,"pcb":placement})
                bound_page.locator("#load").set_input_files({"name":"bound-design.json","mimeType":"application/json","buffer":json.dumps(doc).encode()})
                expect(bound_page.locator("#status")).to_contain_text("作業コピーを検証")
                bound_page.locator("details").filter(has=bound_page.locator("#catalog-pin-load")).locator("summary").first.click()
                bound_page.locator("#catalog-pin-load").click()
                j3 = bound_page.locator('[data-tht-ref="J3"]')
                expect(j3).to_be_enabled()
                button = bound_page.locator("#author-tht-export")
                expect(button).to_be_disabled()
                j3.select_option("C158012")
                expect(button).to_be_enabled()
                source = bound_page.locator("#current").input_value().encode()
                endpoint = origin + "/api/shaped-plated-tht-export"
                posts = []
                bound_page.on("request", lambda req: posts.append(req.url) if req.method == "POST" else None)
                bound_page.once("dialog", lambda dialog: dialog.dismiss())
                button.click()
                assert not posts
                bound_page.once("dialog", lambda dialog: dialog.accept())
                with bound_page.expect_download(timeout=390000) as event:
                    with bound_page.expect_response(lambda res: res.url == endpoint and res.request.method == "POST", timeout=390000) as received:
                        button.click()
                    assert received.value.status == 200
                    payload = received.value.request.post_data_buffer
                assert posts == [endpoint]
                envelope = json.loads(payload)
                assert envelope["designJson"].encode() == source
                sidecar = envelope["bindingsJson"].encode()
                selection = json.loads(sidecar)
                assert selection["designSha256"] == hashlib.sha256(source).hexdigest()
                assert selection["bindings"] == [{"ref":"J3","lcsc":"C158012"}]
                raw = Path(event.value.path()).read_bytes()
                assert event.value.suggested_filename == "PCBWB-SHAPED-THT-REFERENCE-DO-NOT-ORDER.zip"
                assert received.value.headers["x-pcbwb-source-sha256"] == hashlib.sha256(payload).hexdigest()
                assert received.value.headers["x-pcbwb-bundle-sha256"] == hashlib.sha256(raw).hexdigest()
                with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                    manifest = json.loads(archive.read("review-manifest.json"))
                    evidence = json.loads(archive.read("tht-bom-evidence.json"))
                    assert archive.read("design.json") == source
                    assert archive.read("tht-supplier-bindings.json") == sidecar
                    assert evidence["bindingCount"] == 1 and evidence["orderReady"] is False
                    assert evidence["bindingFileSha256"] == hashlib.sha256(sidecar).hexdigest()
                    assert next(row for row in evidence["rows"] if row["ref"] == "J3")["status"] == "snapshot-match"
                    assert manifest["drc"]["errors"] == manifest["drc"]["unconnected"] == 0
                    assert manifest["orderReady"] is False and manifest["manufacturingQualified"] is False
                expect(bound_page.locator("#author-fabrication-status")).to_contain_text("THT供給部品付き製造参考ZIP内部照合済み")
                assert bound_page.locator("#current").input_value().encode() == source
                j3.select_option("")
                expect(button).to_be_disabled()
                print("Live browser explicit THT manufacturing:", fixture["id"], flush=True)
            finally:
                bound_page.close()
        # A failed entry module must leave the editor visibly unavailable, not accept inert clicks.
        unavailable = context.new_page()
        try:
            unavailable.route("**/shaped-circuit-block-editor.js", lambda route: route.abort())
            unavailable.goto(origin + "/shaped-circuit-block-editor.html")
            expect(unavailable.locator("#editor-startup")).to_contain_text("初期化中")
            expect(unavailable.locator("#new")).to_be_disabled()
            expect(unavailable.locator("#load")).to_be_disabled()
            assert unavailable.locator("#editor-controls").evaluate("(node)=>node.inert")
            expect(unavailable.locator("#current")).to_have_value("")
        finally:
            unavailable.close()
        for fixture in functional:
            if fixture["id"] not in ("schmitt-pulldown-2layer", "dual-follower-4layer"):
                continue
            doc = fixture["doc"]
            author = context.new_page()
            startup_failures = []
            author.on("pageerror", lambda error: errors.append(str(error)))
            author.on("requestfailed", lambda request: startup_failures.append((request.url, request.failure)))
            try:
                author.goto(origin + "/shaped-circuit-block-editor.html")
                try:
                    expect(author.locator("#editor-startup")).to_have_text("編集機能の準備が完了しました。", timeout=15000)
                except AssertionError as exc:
                    raise AssertionError(f"Editor startup failed: {startup_failures!r}; page errors: {errors!r}") from exc
                assert not author.locator("#editor-controls").evaluate("(node)=>node.inert")
                author.locator("#width").fill(str(doc["board"]["width"]))
                author.locator("#height").fill(str(doc["board"]["height"]))
                author.locator("#layers").select_option("4" if doc["version"] == 2 else "2")
                author.locator("#new").click()
                expect(author.locator("#status")).to_contain_text("作業コピーを検証して読み込みました")
                assert json.loads(author.locator("#current").input_value())["components"] == []
                for key in ("components", "nets", "routes"):
                    values = doc[key]
                    if key == "components":
                        target = values[0]
                        values = [{**target, "pcb": {"x":8, "y":8, "rotation":(target["pcb"]["rotation"] + 90) % 360}}, *values[1:]]
                    if key == "nets":
                        # Create the entire first logical net using graphical pad selection.
                        first = values[0]
                        author.locator("#pin-net").fill(first["name"])
                        for endpoint_pin in first["pins"][1:]:
                            for pin in (first["pins"][0], endpoint_pin):
                                author.locator('#logical-schematic [data-schematic-pin="' + pin["ref"] + ":" + pin["pin"] + '"]').click()
                            author.locator("#connect-pins").click()
                            expect(author.locator("#status")).to_contain_text("端子を論理ネットに接続")
                        assert json.loads(author.locator("#current").input_value())["nets"] == [first]
                        values = values[1:]
                    if key == "routes":
                        first_route = doc["routes"][0]
                        for pin in (first_route["from"], first_route["to"]):
                            author.locator('#block-preview [data-pad="' + pin["ref"] + ":" + pin["pin"] + '"]').press("Enter")
                        author.locator("#route-id").fill(first_route["id"])
                        author.locator("#route-layer").select_option(first_route["layer"])
                        author.locator("#route-width").fill("0")
                        author.locator("#route-waypoints").fill(json.dumps(first_route["waypoints"]))
                        before_route = json.loads(author.locator("#current").input_value())
                        author.locator("#add-selected-route").click()
                        expect(author.locator("#status")).to_contain_text("変更を拒否")
                        assert json.loads(author.locator("#current").input_value()) == before_route
                        author.locator("#route-width").fill(str(first_route["width"]))
                        author.locator("#add-selected-route").click()
                        expect(author.locator("#status")).to_contain_text("手動配線を追加")
                        assert json.loads(author.locator("#current").input_value())["routes"] == [first_route]
                        expect(author.locator("#add-selected-route")).to_be_disabled()
                        author.locator("#edit-route-id").select_option(first_route["id"])
                        author.locator("#edit-route-width").fill("0.23")
                        author.locator("#update-route").click()
                        expect(author.locator("#status")).to_contain_text("配線を編集")
                        author.locator("#undo-design").click()
                        assert json.loads(author.locator("#current").input_value())["routes"] == [first_route]
                        author.locator("#redo-design").click()
                        assert json.loads(author.locator("#current").input_value())["routes"] == [{**first_route, "width": .23}]
                        author.locator("#undo-design").click()
                        assert json.loads(author.locator("#current").input_value())["routes"] == [first_route]
                        values = values[1:]
                    if key == "components":
                        author.locator("#library-clear").click() if author.locator("#library-clear").is_enabled() else None
                        references = []
                        for component in values:
                            if component["reference"] not in references:
                                references.append(component["reference"])
                        # Require the explicit creation result before starting asynchronous file I/O.
                        expect(author.locator("#current")).not_to_have_value("")
                        assert json.loads(author.locator("#current").input_value())["components"] == []
                        library_input = author.locator("#library-import")
                        payloads = [{"name":f"{fixture['id']}-ref{i}.json","mimeType":"application/json","buffer":json.dumps(ref).encode()} for i,ref in enumerate(references)]
                        library_input.set_input_files(payloads)
                        expect(author.locator("#status")).to_contain_text("参照ライブラリを更新しました")
                        expect(author.locator("#library-count")).to_have_text(str(len(references)))
                        expect(library_input).to_have_value("")
                        # A malformed batch must keep the validated references and release the input.
                        library_input.set_input_files({"name":"invalid-reference.json","mimeType":"application/json","buffer":b"{"})
                        expect(author.locator("#status")).to_contain_text("ライブラリ読込を拒否")
                        expect(author.locator("#library-count")).to_have_text(str(len(references)))
                        expect(library_input).to_have_value("")
                        # Re-select the original files; duplicates must be harmless.
                        library_input.set_input_files(payloads)
                        expect(author.locator("#status")).to_contain_text("参照ライブラリを更新しました")
                        expect(author.locator("#library-count")).to_have_text(str(len(references)))
                        expect(library_input).to_have_value("")
                        author.locator("#library-save-local").click()
                        expect(author.locator("#status")).to_contain_text("ブラウザ内に保存")
                        author.locator("#library-clear").click()
                        expect(author.locator("#library-count")).to_have_text("0")
                        author.locator("#library-restore-local").click()
                        expect(author.locator("#library-count")).to_have_text(str(len(references)))
                        author.once("dialog", lambda dialog: dialog.accept())
                        author.locator("#library-delete-local").click()
                        expect(author.locator("#status")).to_contain_text("保存済み参照ライブラリを削除")
                        for component in values:
                            ref = component["reference"]
                            if ref.get("lcsc"):
                                pattern = "https://jlcsearch.tscircuit.com/api/search**"
                                result = {"components":[{"lcsc":ref["lcsc"],"mfr":ref["manufacturerPart"],"package":ref["package"],"stock":0}]}
                                author.route(pattern, lambda route: route.fulfill(json=result, headers={"Access-Control-Allow-Origin":"*"}))
                                try:
                                    author.locator("#part-search-query").fill(ref["lcsc"])
                                    author.locator("#part-search-run").click()
                                    expect(author.locator("#part-search-results button")).to_have_text("登録済み参照を選択")
                                    author.locator("#part-search-results button").click()
                                    expect(author.locator("#component-library")).to_have_value(str(references.index(ref)))
                                finally:
                                    author.unroute(pattern)
                            else:
                                author.locator("#component-library").select_option(str(references.index(ref)))
                            author.locator("#component-ref").fill(component["ref"])
                            author.locator("#component-x").fill(str(component["pcb"]["x"]))
                            author.locator("#component-y").fill(str(component["pcb"]["y"]))
                            author.locator("#component-rotation").select_option(str(component["pcb"]["rotation"]))
                            author.locator("#add-component").click()
                            expect(author.locator("#status")).to_contain_text("部品を追加しました")
                            expect(author.locator("#add-component")).to_be_disabled()
                    else:
                        author.locator("#block").fill(json.dumps({k: values if k == key else [] for k in ("components", "nets", "routes")}))
                        author.locator("#apply").click()
                        expect(author.locator("#status")).to_contain_text("回路ブロックを追加")
                    if key == "components":
                        author.locator("#placement-ref").select_option(target["ref"])
                        author.locator("#placement-x").fill(str(target["pcb"]["x"]))
                        author.locator("#placement-y").fill(str(target["pcb"]["y"]))
                        author.locator("#placement-rotation").select_option(str(target["pcb"]["rotation"]))
                        author.locator("#move-component").click()
                        expect(author.locator("#status")).to_contain_text("部品配置を更新")
                        assert json.loads(author.locator("#current").input_value())["components"] == doc["components"]
                raw_source = author.locator("#current").input_value().encode()
                assert json.loads(raw_source) == doc
                diagnostic_endpoint = origin + "/api/shaped-combined-diagnostic"
                # Capture a clone of the actual browser fetch response before CDP can
                # evict the resource body. Keep the live HTTP/status/request/hash
                # checks and compare the independent response to the saved UI file.
                author.evaluate("""endpoint => {
                    const original = window.fetch;
                    window.fetch = async function(...args) {
                        const response = await original.apply(this, args);
                        if (response.url === endpoint && String(args[1]?.method).toUpperCase() === "POST") {
                            window.fetch = original;
                            window.__pcbwbTestDiagnosticCapture = response.clone().json();
                        }
                        return response;
                    };
                }""", diagnostic_endpoint)
                author.once("dialog", lambda dialog: dialog.accept())
                with author.expect_response(lambda response: response.url == diagnostic_endpoint and response.request.method == "POST", timeout=240000) as event:
                    author.locator("#combined-run").click()
                diagnostic_response = event.value
                assert diagnostic_response.status == 200
                assert diagnostic_response.request.post_data_buffer == raw_source
                expect(author.locator("#combined-summary")).to_contain_text("独立診断実行済み", timeout=240000)
                diagnostic = author.evaluate("async () => await window.__pcbwbTestDiagnosticCapture")
                assert isinstance(diagnostic, dict)
                assert diagnostic["requestSha256"] == hashlib.sha256(raw_source).hexdigest()
                assert diagnostic["orderReady"] is False
                expect(author.locator("#combined-summary")).to_contain_text("独立診断実行済み", timeout=240000)
                erc, drc = diagnostic["schematicPcb"]["erc"]["counts"], diagnostic["drc"]["counts"]
                total = erc["total"] + drc["violations"] + drc["unconnected"]
                expect(author.locator("#combined-findings > li")).to_have_count(min(100, total))
                # Compare rendered markers against actual KiCad report coordinates.
                drc_report = diagnostic["drc"]["report"]
                expected_markers = []
                rows = (drc_report["violations"] + drc_report["unconnected_items"])[:max(0, 100 - erc["total"])]
                if drc_report.get("coordinate_units") == "mm":
                    for row in rows:
                        points = []
                        for item in row.get("items", [])[:8]:
                            p = item.get("pos", {})
                            x, y = p.get("x"), p.get("y")
                            if type(x) not in (int, float) or type(y) not in (int, float):
                                continue
                            point = (x-100, y-100)
                            if abs(point[0]) <= doc["board"]["width"]/2 and abs(point[1]) <= doc["board"]["height"]/2 and point not in points:
                                points.append(point)
                        if points:
                            expected_markers.append(points)
                # Compare exact generated ERC identities to current design and report UUIDs.
                erc_result = diagnostic["schematicPcb"]["erc"]
                identities = erc_result["objectIdentities"]
                expected = {(c["ref"],p) for c in doc["components"] for p in [None]+[q["pin"] for q in c["reference"]["pads"]]}
                assert len(identities) == len(expected)
                assert {(e["ref"],e["pin"]) for e in identities} == expected
                by_uuid = {e["uuid"]:(e["ref"],e["pin"]) for e in identities}
                assert len(by_uuid) == len(expected)
                target_rows = []
                for row in erc_result["report"]["sheets"][0]["violations"][:100]:
                    targets = list(dict.fromkeys(by_uuid[i["uuid"]] for i in row.get("items",[])[:8] if i.get("uuid") in by_uuid))
                    if targets:
                        target_rows.append(targets)
                erc_buttons = author.locator("[data-combined-erc-show]")
                expect(erc_buttons).to_have_count(len(target_rows))
                all_erc_rows = erc_result["report"]["sheets"][0]["violations"]
                matched = sum(any(i.get("uuid") in by_uuid for i in row.get("items",[])[:8]) for row in all_erc_rows)
                expect(author.locator("#combined-finding-count")).to_contain_text(f"ERC対象照合：{matched} / {len(all_erc_rows)} 件")
                expect(author.locator("#combined-finding-count")).to_contain_text(f"表示中の位置表示可能：{len(target_rows)} 件")
                print(f"Actual KiCad ERC UUID finding coverage: {matched}/{len(all_erc_rows)}; displayed {len(target_rows)}")

                if target_rows:
                    erc_buttons.first.click()
                    expect(author.locator("#logical-schematic [data-combined-erc-marker]")).to_have_count(len(target_rows[0]))
                    erc_buttons.first.click()
                    expect(author.locator("#logical-schematic [data-combined-erc-marker]")).to_have_count(0)
                pcb_ids = {e["uuid"]: e for e in diagnostic["drc"]["objectIdentities"]}
                pcb_rows = [row for row in rows if any(i.get("uuid") in pcb_ids for i in row.get("items", [])[:8])]
                pcb_buttons = author.locator("[data-combined-pcb-show]")
                expect(pcb_buttons).to_have_count(len(pcb_rows))
                if pcb_rows:
                    pcb_buttons.first.click()
                    markers = author.locator("[data-combined-pcb-marker]")
                    assert markers.count() > 0
                    for marker in markers.all():
                        key = marker.get_attribute("data-combined-pcb-marker")
                        assert author.locator("[data-combined-pcb-key]").evaluate_all("(nodes,key)=>nodes.filter(n=>n.getAttribute('data-combined-pcb-key')===key).length", key) == 1
                    pcb_buttons.first.click()
                    expect(markers).to_have_count(0)
                buttons = author.locator("[data-combined-show]:not([data-combined-erc-show]):not([data-combined-pcb-show])")
                expect(buttons).to_have_count(len(expected_markers))
                if expected_markers:
                    buttons.first.click()
                    markers = author.locator("[data-combined-marker]")
                    expect(markers).to_have_count(2 * len(expected_markers[0]))
                    for index, (x, y) in enumerate(expected_markers[0]):
                        assert abs(float(markers.nth(index*2).get_attribute("cx"))-x) < 1e-9
                        assert abs(float(markers.nth(index*2).get_attribute("cy"))-y) < 1e-9
                    buttons.first.click()
                    expect(markers).to_have_count(0)
                with author.expect_download() as downloaded:
                    author.locator("#combined-save").click()
                assert json.loads(Path(downloaded.value.path()).read_text(encoding="utf8")) == diagnostic
                assert author.locator("#current").input_value().encode() == raw_source
                print("Live browser independent ERC/DRC findings:", fixture["id"], total, flush=True)
                # Direct fresh export from the authoring editor, without an evidence-tab handoff.
                direct_endpoint = origin + "/api/shaped-plated-assembly-reference"
                expect(author.locator("#author-fabrication")).to_be_enabled()
                expect(author.locator("#author-evidence-save")).to_be_disabled()
                direct_posts = []
                def observe_direct(request):
                    if request.method == "POST":
                        direct_posts.append(request.url)
                author.on("request", observe_direct)
                author.once("dialog", lambda dialog: dialog.dismiss())
                author.locator("#author-fabrication").click()
                assert not direct_posts
                author.once("dialog", lambda dialog: dialog.accept())
                with author.expect_download(timeout=390000) as direct_download:
                    with author.expect_response(lambda response: response.url == direct_endpoint and response.request.method == "POST", timeout=390000) as direct_received:
                        author.locator("#author-fabrication").click()
                    assert direct_received.value.status == 200
                    assert direct_received.value.request.post_data_buffer == raw_source
                downloaded_bytes = Path(direct_download.value.path()).read_bytes()
                assert direct_download.value.suggested_filename == "PCBWB-SHAPED-ASSEMBLY-REFERENCE-DO-NOT-ORDER.zip"
                assert hashlib.sha256(downloaded_bytes).hexdigest() == direct_received.value.headers["x-pcbwb-bundle-sha256"]
                assert direct_received.value.headers["x-pcbwb-source-sha256"] == hashlib.sha256(raw_source).hexdigest()
                with zipfile.ZipFile(io.BytesIO(downloaded_bytes)) as direct_zip:
                    direct_manifest = json.loads(direct_zip.read("review-manifest.json"))
                    direct_board_hash = hashlib.sha256(direct_zip.read("reference.kicad_pcb")).hexdigest()
                    direct_rules_hash = hashlib.sha256(direct_zip.read("reference.kicad_dru")).hexdigest()
                    assert json.loads(direct_zip.read("design.json")) == doc
                    assert direct_manifest["orderReady"] is False and direct_manifest["manufacturingQualified"] is False
                    assert direct_manifest["drc"]["errors"] == direct_manifest["drc"]["unconnected"] == 0
                    assert direct_manifest["copperLayers"] == (4 if doc["version"] == 2 else 2)
                expect(author.locator("#author-fabrication-status")).to_contain_text("参考製造ZIP内部照合済み")
                assert direct_posts == [direct_endpoint]
                with author.expect_download() as receipt_event:
                    author.locator("#author-evidence-save").click()
                assert receipt_event.value.suggested_filename == "DO_NOT_ORDER-author-review-evidence.json"
                receipt = json.loads(Path(receipt_event.value.path()).read_text(encoding="utf8"))
                assert receipt["sourceSha256"] == hashlib.sha256(raw_source).hexdigest()
                assert receipt["fabricationArchive"]["sha256"] == hashlib.sha256(downloaded_bytes).hexdigest()
                assert receipt["diagnostic"] == diagnostic
                assert receipt["copperLayers"] == (4 if doc["version"] == 2 else 2)
                assert receipt["separateExecutions"] is True
                assert receipt["version"] == 2
                assert receipt["fabricationArchive"]["boardSha256"] == direct_board_hash == diagnostic["drc"]["boardSha256"]
                assert receipt["fabricationArchive"]["rulesSha256"] == direct_rules_hash == diagnostic["drc"]["rulesSha256"]
                assert receipt["archiveAndDiagnosticBoardParityVerified"] is True
                assert receipt["archiveAndDiagnosticRulesParityVerified"] is True
                expect(author.locator("#author-evidence-parity")).to_contain_text("生成基板：一致 / DRCルール：一致")
                assert author.evaluate("""async ([report,hash,version])=>{
                    const {authorEvidenceReceipt}=await import("./shaped-combined-diagnostic-client.js");
                    const mismatch="0".repeat(64)===report.drc.boardSha256?"1".repeat(64):"0".repeat(64);
                    const result=authorEvidenceReceipt(report,report.requestSha256,hash,version,{boardSha256:mismatch,rulesSha256:report.drc.rulesSha256});
                    return result.archiveAndDiagnosticBoardParityVerified===false&&result.archiveAndDiagnosticRulesParityVerified===true&&result.orderReady===false;
                }""", [diagnostic, receipt["fabricationArchive"]["sha256"], doc["version"]])
                assert receipt["orderReady"] is False and receipt["ercPassed"] is False and receipt["manufacturingQualified"] is False
                # Separate explicit single-execution path, no legacy fallback or receipt.
                single_endpoint = origin + "/api/shaped-plated-electrical-export"
                expect(author.locator("#author-electrical-export")).to_be_enabled()
                author.once("dialog", lambda dialog: dialog.dismiss())
                author.locator("#author-electrical-export").click()
                assert direct_posts == [direct_endpoint]
                author.once("dialog", lambda dialog: dialog.accept())
                with author.expect_download(timeout=390000) as single_download:
                    with author.expect_response(lambda response: response.url == single_endpoint and response.request.method == "POST", timeout=390000) as single_received:
                        author.locator("#author-electrical-export").click()
                    assert single_received.value.status == 200
                    assert single_received.value.request.post_data_buffer == raw_source
                single_bytes = Path(single_download.value.path()).read_bytes()
                assert single_download.value.suggested_filename == "PCBWB-SHAPED-ELECTRICAL-REFERENCE-DO-NOT-ORDER.zip"
                assert hashlib.sha256(single_bytes).hexdigest() == single_received.value.headers["x-pcbwb-bundle-sha256"]
                with zipfile.ZipFile(io.BytesIO(single_bytes)) as z:
                    m = json.loads(z.read("review-manifest.json"))
                    e = json.loads(z.read("electrical-diagnostic.json"))
                    assert e["singleExportExecution"] is True
                    bom = e["catalogBomPreflight"]
                    assert bom["designSha256"] == e["designSha256"]
                    assert bom["catalogSnapshotSha256"] == e["schematicPcb"]["erc"]["catalogSha256"]
                    assert bom["count"] == len(doc["components"])
                    assert bom["matched"] + bom["unresolved"] == bom["count"]
                    assert bom["orderReady"] is False and bom["stockVerified"] is False
                    assert e["ercPassed"] is False and e["manufacturingQualified"] is False and e["orderReady"] is False
                    assert e["copperLayers"] == (4 if doc["version"] == 2 else 2)
                    assert json.loads(z.read("design.json")) == doc
                    for key, name in (("designSha256", "design.json"), ("boardSha256", "reference.kicad_pcb"),
                                      ("rulesSha256", "reference.kicad_dru"), ("drcReportSha256", "drc.json")):
                        assert e[key] == hashlib.sha256(z.read(name)).hexdigest() == m["files"][name]["sha256"]
                assert direct_posts == [direct_endpoint, single_endpoint]
                expect(author.locator("#author-fabrication-status")).to_contain_text("一括電気・製造参考ZIP内部照合済み")
                expect(author.locator("#author-evidence-save")).to_be_disabled()
                author.remove_listener("request", observe_direct)
                assert author.locator("#current").input_value().encode() == raw_source
                with author.expect_popup() as opened:
                    author.locator("#review-handoff").click()
                review = opened.value
                review.on("pageerror", lambda error: errors.append(str(error)))
                sent = []
                review.on("request", lambda request: sent.append(request.url) if request.method == "POST" else None)
                try:
                    expect(review.locator("#fresh-source-note")).to_contain_text("未送信", timeout=30000)
                    expect(review.locator("#archive-save")).to_be_disabled()
                    review.once("dialog", lambda dialog: dialog.dismiss())
                    review.locator("#fresh-open").click()
                    assert not sent, sent
                    endpoint = origin + "/api/shaped-plated-assembly-reference"
                    review.once("dialog", lambda dialog: dialog.accept())
                    with review.expect_response(lambda response: response.url == endpoint and response.request.method == "POST", timeout=390000) as received:
                        review.locator("#fresh-open").click()
                    response = received.value
                    assert response.status == 200
                    assert response.request.post_data_buffer == raw_source
                    expect(review.locator("#status")).to_contain_text("新規検証応答の内部整合性確認済み", timeout=390000)
                    # Inspect the exact checked bytes delivered to the user, not a CDP
                    # response-body handle that Chromium may already have discarded.
                    expect(review.locator("#archive-save")).to_be_enabled()
                    with review.expect_download() as archive_download:
                        review.locator("#archive-save").click()
                    assert archive_download.value.suggested_filename == "PCBWB-SHAPED-SOURCE-REVIEW-DO-NOT-ORDER.zip"
                    bundle = Path(archive_download.value.path()).read_bytes()
                    assert response.headers["x-pcbwb-source-sha256"] == hashlib.sha256(raw_source).hexdigest()
                    assert response.headers["x-pcbwb-bundle-sha256"] == hashlib.sha256(bundle).hexdigest()
                    with zipfile.ZipFile(io.BytesIO(bundle)) as archive:
                        manifest = json.loads(archive.read("review-manifest.json"))
                        assert json.loads(archive.read("design.json")) == doc
                        assert manifest["orderReady"] is False
                        assert manifest["independentDrcExecuted"] is True
                        assert manifest["drc"]["errors"] == manifest["drc"]["unconnected"] == 0
                        assert manifest["copperLayers"] == (4 if doc["version"] == 2 else 2)
                        # The shaped delivery contract includes an unhashed review marker.
                        # Check exact inventory (including duplicate entries), not a subset.
                        expected_names = set(manifest["files"]) | {"review-manifest.json", "DO_NOT_ORDER.txt"}
                        assert not {"review-manifest.json", "DO_NOT_ORDER.txt"} & set(manifest["files"])
                        assert len(expected_names) == (17 if doc["version"] == 2 else 15)
                        assert len(archive.namelist()) == len(expected_names)
                        assert set(archive.namelist()) == expected_names
                        assert b"REVIEW ONLY" in archive.read("DO_NOT_ORDER.txt")
                        for name, record in manifest["files"].items():
                            data = archive.read(name)
                            assert len(data) == record["bytes"]
                            assert hashlib.sha256(data).hexdigest() == record["sha256"]
                    # Reopen the exact downloaded archive locally; no new manufacturing POST.
                    review.locator("#archive").set_input_files({"name":"checked.zip","mimeType":"application/zip","buffer":bundle})
                    expect(review.locator("#archive-save")).to_be_disabled()
                    review.locator("#open").click()
                    expect(review.locator("#status")).to_contain_text("内部整合性確認済み・記録済み配置基準点のみ")
                    with review.expect_download() as reopened_download:
                        review.locator("#archive-save").click()
                    assert Path(reopened_download.value.path()).read_bytes() == bundle
                    assert sent == [endpoint]
                    assert author.locator("#current").input_value().encode() == raw_source
                    assert author.evaluate("(key)=>localStorage.getItem(key)", KEY) == initial
                    author.locator("#undo-design").click()
                    expect(author.locator("#author-evidence-save")).to_be_disabled()
                    author.locator("#redo-design").click()
                    expect(author.locator("#author-evidence-save")).to_be_disabled()
                    print("Live browser circuit block manufacturing:", fixture["id"], flush=True)
                finally:
                    review.close()
            finally:
                author.close()

        for four in (False, True):
            lt("load").set_input_files({"name":"shaped-live.json","mimeType":"application/json",
                                        "buffer":json.dumps(shaped).encode()})
            expect(lt("status")).to_contain_text("変更反映済み")
            if four:
                lt("upgrade-four").click()
                expect(lt("upgrade-four")).to_be_disabled()
            expect(lt("fabrication-shaped")).to_be_enabled()
            if not four:
                direct_shaped_review("/api/shaped-plated-assembly-reference")
            first = save()["project"]["routes"][0]
            edit([{"type":"remove-route","id":first["id"]}])
            lt("zone-net").select_option(first["net"])
            lt("zone-layer").select_option("top")
            for field,value in (("xMin",-10),("xMax",10),("yMin",-4),("yMax",0)):
                lt("zone-"+field).fill(str(value))
            lt("zone-add").click()
            expect(lt("fabrication-shaped-zone")).to_be_enabled()
            expect(lt("fabrication-shaped-zone-parts")).to_be_enabled()
            expect(lt("fabrication-shaped")).to_be_disabled()
            gap_count = lt("preview").locator("[data-local-ratline]").count()
            assert gap_count > 0
            expect(lt("fill-layer")).to_be_disabled()
            before = save()
            if four:
                direct_shaped_review("/api/shaped-plated-zone-assembly-reference")
            endpoint = "/api/shaped-plated-zone-assembly-reference" if four else "/api/shaped-plated-zone-plots"
            with page.expect_download(timeout=390000) as event:
                with page.expect_response(lambda response: response.url == origin + endpoint
                                          and response.request.method == "POST", timeout=390000) as received:
                    lt("fabrication-shaped-zone-parts" if four else "fabrication-shaped-zone").click()
                assert received.value.status == 200, received.value.text()[:1000]
            assert event.value.suggested_filename == ("PCBWB-SHAPED-ZONE-ASSEMBLY-REFERENCE-DO-NOT-ORDER.zip" if four else "PCBWB-SHAPED-ZONE-PLOTS-DO-NOT-ORDER.zip")
            with zipfile.ZipFile(event.value.path()) as archive:
                manifest = json.loads(archive.read("review-manifest.json"))
                assert manifest["drc"]["errors"] == manifest["drc"]["unconnected"] == 0
                assert manifest["copperLayers"] == (4 if four else 2)
                assert manifest["orderReady"] is False
                assert json.loads(archive.read("design.json")) == json.loads(received.value.request.post_data_buffer)
            if four:
                assert manifest["independentAnchorEvidence"]["bareBoardSha256"] == manifest["files"]["bare.kicad_pcb"]["sha256"]
                assert manifest["assemblyReference"]["centroidVerified"] is False
                expect(lt("fabrication-status")).to_contain_text("KiCad配置基準点照合済み")
            expect(lt("fill-status")).to_contain_text("独立DRC：未接続 0")
            shape = lt("preview").locator("[data-local-filled-zone]")
            expect(shape).to_have_count(1)
            assert shape.get_attribute("d").count(" Z") == manifest["zoneParity"][0]["filledPolygons"]
            expect(lt("preview").locator("[data-local-ratline]")).to_have_count(0)
            lt("show-trace-gaps").check()
            expect(lt("preview").locator("[data-local-trace-only]")).to_have_count(gap_count)
            lt("show-trace-gaps").uncheck()
            assert save() == before
            lt("zone-remove").click()
            expect(lt("fabrication-shaped-zone-parts")).to_be_disabled()
            expect(shape).to_have_count(0)
            expect(lt("fill-layer")).to_be_disabled()
            expect(lt("show-trace-gaps")).to_be_disabled()
            expect(lt("preview").locator("[data-local-ratline]")).to_have_count(gap_count)
            assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == initial
            print("Live Chromium shaped filled copper preview verified:", 4 if four else 2, flush=True)
        assert not errors, errors
    finally:
        page.close()


def run():
    with BoundedHTTPServer(("127.0.0.1", 0), make_handler("http://unused", ROOT / "dist")) as server:
        origin = "http://127.0.0.1:" + str(server.server_port)
        password = secrets.token_urlsafe(32)
        server.RequestHandlerClass = make_handler(origin, ROOT / "dist", password=password)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as p, tempfile.TemporaryDirectory() as directory:
                browser = p.chromium.launch()
                context = browser.new_context(accept_downloads=True, http_credentials={
                    "username":"pcbwb", "password":password, "origin":origin})
                page = context.new_page()
                errors, downloads = [], []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.on("download", lambda download: downloads.append(download))
                page.on("dialog", lambda dialog: dialog.accept())
                page.goto(origin + "/editor.html")
                expect(page.locator("#controls")).to_be_visible()
                button = page.locator("#manufacture")
                status = page.locator("#manufacture-status")
                simple = json.loads((ROOT / "projects/native-resistors-manual/native.json").read_text())
                complex_project = json.loads((ROOT / "tests/fixtures/obstacle-two-layer-multi.json").read_text())
                complex_project["zones"] = [
                    {"id":f"Z{i}","net":net,"layer":layer,"clearance":.25,
                     "bounds":{"xMin":-3.8,"xMax":3.8,"yMin":lo,"yMax":hi}}
                    for i, net, layer, lo, hi in [
                        (1,"SUPPLY","top",-14.5,-1),(2,"SUPPLY_B","top",1,14.5),
                        (3,"RETURN","bottom",-14.5,-1),(4,"RETURN_B","bottom",1,14.5)]
                ]
                def load(project):
                    path = Path(directory) / "input.json"
                    path.write_text(json.dumps(project), encoding="utf-8")
                    page.locator("#import").set_input_files(path)
                    expect(page.locator("#project-name")).to_have_value(project["name"])
                    return page.evaluate("(key)=>JSON.stringify(JSON.parse(localStorage.getItem(key)))", KEY).encode("utf-8")

                # Direct routing of two registered designs using the real solver.
                for name in ("native-resistors-manual", "native-rc-manual"):
                    candidate = json.loads((ROOT / "projects" / name / "native.json").read_text())
                    candidate.pop("routes", None)
                    source = load(candidate)
                    if not page.locator("#reference-route-panel").evaluate("(e)=>e.open"):
                        page.locator("#reference-route-panel summary").click()
                    page.locator("#reference-route-run").click()
                    expect(page.locator("#reference-route-status")).to_contain_text(
                        str(len(candidate["nets"])) + " ネットの参考配線候補", timeout=180000)
                    expect(page.locator("#reference-route-adopt")).to_be_enabled()
                    assert page.locator("[data-reference-segment]").count() > 0
                    assert page.evaluate("(key)=>JSON.stringify(JSON.parse(localStorage.getItem(key)))",KEY).encode() == source
                    page.locator("#reference-route-adopt").click()
                    expect(page.locator("#reference-route-adopt")).to_be_disabled()
                    page.wait_for_function("(key)=>JSON.parse(localStorage.getItem(key)).routes?.length > 0", arg=KEY)
                    assert len(page.evaluate("(key)=>JSON.parse(localStorage.getItem(key)).routes",KEY)) >= len(candidate["nets"])
                # Invalid preflight must not transmit a design or even probe the route service.
                route_requests = []
                page.on("request", lambda req: route_requests.append(req.url) if "/api/reference-route" in req.url else None)
                page.locator("#reference-route-run").click()
                expect(page.locator("#reference-route-status")).to_contain_text("existing copper", timeout=10000)
                expect(page.locator("#reference-route-adopt")).to_be_disabled()
                assert not route_requests
                invalid = json.loads((ROOT / "projects/native-resistors-manual/native.json").read_text())
                invalid.pop("routes", None)
                invalid["components"][0]["pcb"]["x"] = -invalid["board"]["width"]/2
                source = load(invalid)
                page.locator("#reference-route-run").click()
                expect(page.locator("#reference-route-status")).to_contain_text("pad outside edge clearance", timeout=10000)
                assert not route_requests
                assert page.evaluate("(key)=>JSON.stringify(JSON.parse(localStorage.getItem(key)))",KEY).encode() == source

                # Direct DRC in authenticated Chromium, without a CLI download/import.
                for name in ("native-resistors-manual","native-rc-manual"):
                    reference_project = json.loads((ROOT / "projects" / name / "native.json").read_text())
                    source = load(reference_project)
                    page.locator("#saved-drc-panel summary").click() if not page.locator("#saved-drc-panel").evaluate("(e)=>e.open") else None
                    page.locator("#saved-review-custom-margins").check()
                    page.locator("#saved-review-mask-margin").fill("0.01")
                    page.locator("#saved-review-paste-margin").fill("-0.02")
                    page.locator("#saved-drc-run").click()
                    expect(page.locator("#saved-drc-status")).to_contain_text("入力ハッシュ一致",timeout=180000)
                    expect(page.locator("#saved-drc-status")).to_contain_text("指定開口との照合")
                    assert page.evaluate("(key)=>JSON.stringify(JSON.parse(localStorage.getItem(key)))",KEY).encode() == source
                    page.locator("#saved-review-custom-margins").uncheck()
                    expect(page.locator("#saved-drc-status")).to_have_text("")
                # Actual hosted eight-layer plots on two generic designs,
                # including a known two-layer via fixture. Preserve design bytes.
                for name, expected_vias in (("native-resistors-manual",0),("native-resistors-vias",2)):
                    plot_project = json.loads((ROOT / "projects" / name / "native.json").read_text())
                    plot_project["silkscreen"] = [
                        {"id":"S1","layer":"top","width":.15,"from":{"x":-7,"y":5},"to":{"x":-5,"y":5}},
                        {"id":"S2","layer":"bottom","width":.2,"from":{"x":5,"y":-5},"to":{"x":7,"y":-5}}
                    ]
                    source = load(plot_project)
                    if not page.locator("#saved-drc-panel").evaluate("(e)=>e.open"):
                        page.locator("#saved-drc-panel summary").click()
                    page.locator("#saved-review-custom-margins").check()
                    page.locator("#saved-review-mask-margin").fill("0.01")
                    page.locator("#saved-review-paste-margin").fill("-0.02")
                    with page.expect_download(timeout=390000) as event:
                        page.locator("#saved-plots-run").click()
                    result = event.value
                    assert result.suggested_filename == "PCBWB-REFERENCE-PLOTS-DO-NOT-ORDER.zip"
                    target = Path(directory) / (name+"-reference.zip")
                    result.save_as(target)
                    with zipfile.ZipFile(target) as archive:
                        assert archive.testzip() is None
                        request = json.loads(archive.read("source-request.json"))
                        assert request["workspace"] == json.loads(source)
                        assert request["settings"] == {"maskExpansionMm":.01,"pasteExpansionMm":-.02}
                        manifest = json.loads(archive.read("review/manifest.json"))
                        verification = json.loads(archive.read("verification.json"))
                        assert manifest["orderReady"] is False and manifest["assemblyVerified"] is False
                        assert manifest["silkscreenIncluded"] is True
                        assert set(manifest["layers"]) == {"top","bottom","outline","topMask","bottomMask","topPaste","topSilk","bottomSilk"}
                        assert manifest["drillParity"]["platedViaHoles"] == expected_vias
                        assert verification["drillParityRechecked"] is True and verification["layers"] == 8
                        assert verification["gerberGeometryVerified"] is False
                        for filename, digest in manifest["files"].items():
                            assert hashlib.sha256(archive.read("review/"+filename)).hexdigest() == digest
                        for layer in ("topSilk","bottomSilk"):
                            assert b"D01*" in archive.read("review/"+manifest["layers"][layer]["file"])
                    expect(page.locator("#saved-drc-status")).to_contain_text("参考Gerber ZIP取得")
                    assert page.evaluate("(key)=>JSON.stringify(JSON.parse(localStorage.getItem(key)))",KEY).encode() == source
                    page.locator("#saved-review-custom-margins").uncheck()
                assert len(downloads) == 2
                broken = json.loads(json.dumps(plot_project))
                broken["routes"] = []
                load(broken)
                if not page.locator("#saved-drc-panel").evaluate("(e)=>e.open"):
                    page.locator("#saved-drc-panel summary").click()
                page.locator("#saved-plots-run").click()
                expect(page.locator("#saved-drc-status")).to_contain_text("取得不可",timeout=390000)
                assert len(downloads) == 2
                downloads.clear()  # native and legacy downloads counted separately
                page.locator("#saved-drc-panel summary").click()
                # Native v2 browser -> authenticated HTTP -> actual KiCad -> ZIP.
                panel = page.locator("#native-four-layer-panel")
                if not panel.evaluate("(e)=>e.open"):
                    panel.locator(":scope > summary").click()
                native_status = page.locator("#native-four-layer-status")
                fixture = json.loads((ROOT / "projects/native-resistors-vias/native.json").read_text())
                for name in ("native-resistors-vias", "native-rc-manual"):
                    native = json.loads((ROOT / "projects" / name / "native.json").read_text())
                    native["schemaVersion"] = 2
                    native["board"]["copperLayerCount"] = 4
                    waypoints = json.loads(json.dumps(fixture["routes"][0]["waypoints"]))
                    waypoints[0]["via"]["toLayer"] = "inner1"
                    waypoints[1]["via"] = {"diameter":.8,"drill":.4,"toLayer":"inner2"}
                    waypoints[2]["via"]["toLayer"] = "top"
                    native["routes"][0]["waypoints"] = waypoints
                    native["silkscreen"] = [{"id":"S1","layer":"top","width":.2,"from":{"x":-7,"y":-3},"to":{"x":-5,"y":-2}},
                                            {"id":"S2","layer":"bottom","width":.3,"from":{"x":5,"y":-3},"to":{"x":7,"y":-2}}]
                    path = Path(directory) / "native-v2.json"
                    path.write_text(json.dumps(native), encoding="utf8")
                    before = page.evaluate("(key)=>localStorage.getItem(key)", KEY)
                    page.locator("#native-four-layer-file").set_input_files(path)
                    page.locator("#native-four-layer-load").click()
                    expect(page.locator("#native-four-layer-name")).to_have_value(native["name"])
                    expect(page.locator("#native-four-layer-storage-status")).to_contain_text("保存済み")
                    with page.expect_download(timeout=390000) as event:
                        page.locator("#native-four-layer-hosted-plots").click()
                    result = event.value
                    assert result.suggested_filename == "PCBWB-FOUR-LAYER-DO-NOT-ORDER.zip"
                    target = Path(directory) / (name+"-four-layer.zip")
                    result.save_as(target)
                    with zipfile.ZipFile(target) as archive:
                        assert archive.testzip() is None
                        assert json.loads(archive.read("source-project.json")) == native
                        manifest = json.loads(archive.read("review/manifest.json"))
                        assert manifest["orderReady"] is False
                        assembly = json.loads(archive.read("review/assembly-audit.json"))
                        reference_manifest = json.loads(archive.read("reference/review-manifest.json"))
                        assert assembly["anchorParity"] is True and assembly["modelAngleParity"] is True
                        assert assembly["reviewPartsPlacementParity"] is True
                        assert assembly["assemblyVerified"] is False and assembly["orderReady"] is False
                        assert assembly["reviewPartsCount"] == len(native["components"])
                        assert {p["ref"] for p in assembly["placements"]} == {c["ref"] for c in native["components"]}
                        for filename, key in (("REVIEW_ONLY-parts.csv", "reviewPartsSha256"),
                                              ("REVIEW_ONLY-placement.csv", "placementSha256")):
                            digest = hashlib.sha256(archive.read("reference/"+filename)).hexdigest()
                            assert digest == assembly[key] == reference_manifest["assemblyReview"]["files"][filename]
                        assert assembly["manifestSha256"] == manifest["inputSha256"]["review-manifest.json"]
                        assert assembly["boardSha256"] == manifest["inputSha256"]["reference-4layer.kicad_pcb"]
                        assert manifest["drillParity"]["platedViaHoles"] == 3
                        assert manifest["outlineParity"]["segments"] == 4
                        assert manifest["bottomCopperParity"] == {"tracks": 0, "viaFlashes": 3}
                        assert manifest["topCopperParity"] == {"tracks": 3, "viaFlashes": 3, "padFlashes": 4}
                        assert manifest["frontPasteParity"] == {"padFlashes": 4, "pasteExpansionMm": 0, "stencilQualified": False, "orderReady": False}
                        assert set(manifest["layers"]) == {"F.Cu","In1.Cu","In2.Cu","B.Cu","Edge.Cuts","F.Paste","F.Mask","B.Mask","F.SilkS","B.SilkS"}
                        for side, layer in (("Top", "F.Mask"), ("Bot", "B.Mask")):
                            assert manifest["solderMaskParity"][side] == {
                                "side": side, "padOpenings": 4 if side == "Top" else 0,
                                "viaOpenings": 0, "viaPolicy": "tented", "maskExpansionMm": 0,
                                "maskQualified": False, "orderReady": False}
                            mask = manifest["layers"][layer]
                            assert manifest["files"][mask["file"]] == mask["sha256"]
                            assert ("TF.FileFunction,Soldermask,"+side+"*").encode() in archive.read("review/plots/"+mask["file"])
                        for side, layer in (("Top", "F.SilkS"), ("Bot", "B.SilkS")):
                            assert manifest["silkscreenParity"][side] == {
                                "side": side, "strokes": 1, "silkQualified": False, "orderReady": False}
                            silk = manifest["layers"][layer]
                            assert manifest["files"][silk["file"]] == silk["sha256"]
                            assert ("TF.FileFunction,Legend,"+side+"*").encode() in archive.read("review/plots/"+silk["file"])
                        paste = manifest["layers"]["F.Paste"]
                        assert manifest["files"][paste["file"]] == paste["sha256"]
                        assert b"TF.FileFunction,Paste,Top*" in archive.read("review/plots/"+paste["file"])
                        for filename, digest in manifest["files"].items():
                            assert hashlib.sha256(archive.read("review/plots/"+filename)).hexdigest() == digest
                    expect(native_status).to_contain_text("4層参考Gerber ZIP取得")
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == before
                    print("Live Chromium native four-layer outline verified:", name, flush=True)
                    # Same physical routes, now with two zones on distinct copper layers.
                    native["silkscreen"] = []
                    native["zones"] = [{"id":"Z1","net":native["routes"][0]["net"],
                                        "layer":"inner1" if name=="native-resistors-vias" else "inner2",
                                        "clearance":.3,"bounds":{"xMin":-8,"yMin":-5,"xMax":8,"yMax":5}},
                                       {"id":"Z2","net":native["routes"][0]["net"],
                                        "layer":"top" if name=="native-resistors-vias" else "bottom",
                                        "clearance":.3,"bounds":{"xMin":-8,"yMin":-5,"xMax":8,"yMax":5}}]
                    path.write_text(json.dumps(native), encoding="utf8")
                    page.locator("#native-four-layer-file").set_input_files(path)
                    page.locator("#native-four-layer-load").click()
                    expect(page.locator("#native-four-layer-name")).to_have_value(native["name"])
                    with page.expect_download(timeout=390000) as event:
                        page.locator("#native-four-layer-hosted-plots").click()
                    target = Path(directory) / (name+"-filled-four-layer.zip")
                    event.value.save_as(target)
                    with zipfile.ZipFile(target) as archive:
                        assert archive.testzip() is None
                        assert json.loads(archive.read("source-project.json")) == native
                        report = json.loads(archive.read("review/manifest.json"))
                        assert report["orderReady"] is False and report["assemblyVerified"] is False
                        assert len(report["zoneParity"]) == 2
                        assert all(z["polygonAreaMm2"] > 0 for z in report["zoneParity"])
                        assert set(report["zoneCopperParity"]) == {"F.Cu","In1.Cu","In2.Cu","B.Cu"}
                        assert sum(z["filledPolygons"] for z in report["zoneParity"]) == sum(z["regions"] for z in report["zoneCopperParity"].values())
                        for filename,digest in report["zoneFiles"].items():
                            assert hashlib.sha256(archive.read("review/"+filename)).hexdigest() == digest
                        for filename,digest in report["files"].items():
                            assert hashlib.sha256(archive.read("review/plots/"+filename)).hexdigest() == digest
                        assembly = json.loads(archive.read("review/assembly-audit.json"))
                        reference_manifest = json.loads(archive.read("reference/review-manifest.json"))
                        assert assembly["anchorParity"] is True and assembly["modelAngleParity"] is True
                        assert assembly["reviewPartsPlacementParity"] is True
                        assert assembly["reviewPartsCount"] == len(native["components"])
                        assert assembly["assemblyVerified"] is False and assembly["orderReady"] is False
                        assert assembly["filledBoardSha256"] == report["zoneFiles"]["filled-4layer.kicad_pcb"]
                        assert assembly["manifestSha256"] == report["inputSha256"]["review-manifest.json"]
                        for filename,key in (("REVIEW_ONLY-parts.csv","reviewPartsSha256"),("REVIEW_ONLY-placement.csv","placementSha256")):
                            assert hashlib.sha256(archive.read("reference/"+filename)).hexdigest() == assembly[key] == reference_manifest["assemblyReview"]["files"][filename]
                    expect(native_status).to_contain_text("銅箔充填・全4層形状照合済み")
                    preview = page.locator("#native-zone-preview")
                    preview_layer = page.locator("#native-zone-preview-layer")
                    for zone in native["zones"]:
                        preview_layer.select_option(zone["layer"])
                        expected = next(z for z in report["zoneParity"] if z["id"] == zone["id"])
                        expect(preview.locator("path[data-filled-zone='"+zone["id"]+"']")).to_have_count(expected["filledPolygons"])
                    # The actual filled board contains the original tracks and through-vias.
                    track_count = 0
                    for layer in ("top", "inner1", "inner2", "bottom"):
                        preview_layer.select_option(layer)
                        track_count += preview.locator("line[data-filled-track]").count()
                        expect(preview.locator("[data-filled-pad]")).to_have_count(2 * len(native["components"]) if layer == "top" else 0)
                        expect(preview.locator("circle[data-filled-via]")).not_to_have_count(0)
                    assert track_count > 0
                    preview_layer.select_option("inner2" if name=="native-resistors-vias" else "inner1")
                    expect(preview.locator("path[data-filled-zone]")).to_have_count(0)
                    page.locator("#native-four-layer-name").fill(native["name"]+" edit")
                    page.locator("#native-four-layer-properties").click()
                    expect(preview.locator("path[data-filled-zone]")).to_have_count(0)
                    expect(preview.locator("line[data-filled-track], circle[data-filled-via], [data-filled-pad]")).to_have_count(0)
                    expect(page.locator("#native-zone-preview-status")).to_have_text("未取得")
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == before
                    print("Live Chromium native four-layer filled zones verified:", name, flush=True)
                assert len(downloads) == 4
                downloads.clear()
                panel.locator(":scope > summary").click()

                qualified = json.loads((ROOT / "tests/fixtures/qualified-chip-2.json").read_text())
                manual = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-manual-coupons.mjs")], cwd=ROOT))
                mixed = json.loads(json.dumps(manual[1]["project"]))
                mixed["routes"].pop(0)
                mixed["name"] += "-mixed"
                via_cases = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-manual-coupons.mjs"), "--vias"], cwd=ROOT))
                mixed_via_cases = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-manual-coupons.mjs"), "--vias", "--mixed-vias"], cwd=ROOT))
                forced_cases = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-manual-coupons.mjs"), "--forced-auto-vias"], cwd=ROOT))
                zoned_cases = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-manual-coupons.mjs"), "--zones"], cwd=ROOT))
                mixed_zone_cases = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-manual-coupons.mjs"), "--mixed-zones"], cwd=ROOT))
                ic = json.loads((ROOT / "tests/fixtures/qualified-ic-2.json").read_text())
                ic_zones = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-ic-manual-coupons.mjs"), "--mixed-zones"], cwd=ROOT))
                cases = (simple, complex_project, qualified, ic, manual[1]["project"], mixed,
                         via_cases[1]["project"], mixed_via_cases[1]["project"], forced_cases[1]["project"], zoned_cases[1]["project"], mixed_zone_cases[1]["project"], ic_zones[1]["project"])
                for i, project in enumerate(cases):
                    source = load(project)
                    with page.expect_download(timeout=390000) as event:
                        with page.expect_response(lambda response: response.url == origin + API
                                                  and response.request.method == "POST",
                                                  timeout=390000) as response_event:
                            button.click()
                            if i == 1:
                                # A concurrent edit must not change which snapshot is delivered.
                                expect(status).to_contain_text("独立検証中")
                                page.locator("#project-name").fill("Edited during manufacturing")
                                page.locator("#board-form button").first.click()
                        response = response_event.value
                        if response.status != 200:
                            raise AssertionError(
                                f"Manufacturing rejected fixture {i} ({project['name']}): "
                                f"HTTP {response.status}, {response.text()[:1000]}")
                    result = event.value
                    assert len(downloads) == i + 1, "Expected exactly one download per valid design"
                    assert result.suggested_filename == "PCBWB-DRAFT-DO-NOT-ORDER.zip"
                    target = Path(directory) / f"result-{i}.zip"
                    result.save_as(target)
                    with zipfile.ZipFile(target) as archive:
                        assert archive.testzip() is None
                        assert set(archive.namelist()) == set(FILES) | {"source-project.json","source-sha256.txt"}
                        assert archive.read("source-project.json") == source
                        assert archive.read("source-sha256.txt").decode().strip() == hashlib.sha256(source).hexdigest()
                        validation = json.loads(archive.read("validation.json"))
                        assert validation["orderReady"] is False
                        if i == 1:
                            assert validation["drillParity"]["platedViaHoles"] == 4
                            assert len(validation["zoneParity"]) == 4
                        if project["name"].endswith(("-vias", "-vias-mixed")):
                            assert validation["drillParity"]["platedViaHoles"] == 2
                        if project["name"].startswith("qualified-forced-auto-via-"):
                            assert validation["drillParity"]["platedViaHoles"] >= 6
                        if project["name"].startswith("qualified-zone-"):
                            assert len(validation["zoneParity"]) == 1
                            assert validation["zoneParity"][0]["layer"] == "B.Cu"
                            assert validation["zoneParity"][0]["polygonAreaMm2"] > 1
                            assert validation["drillParity"]["platedViaHoles"] == 2
                        if project["name"].startswith("qualified-ic-mixed-zone-"):
                            assert len(validation["zoneParity"]) == 1
                            assert validation["zoneParity"][0]["net"] == "/RETURN_TEST"
                            assert validation["zoneParity"][0]["layer"] == "B.Cu"
                            assert validation["zoneParity"][0]["polygonAreaMm2"] > 1
                            assert validation["drillParity"]["platedViaHoles"] >= 2
                        if project["name"].startswith("qualified-mixed-zone-"):
                            assert len(validation["zoneParity"]) == 1
                            assert validation["zoneParity"][0]["net"] == "/" + project["zones"][0]["net"]
                            assert validation["zoneParity"][0]["layer"] == "B.Cu"
                            assert validation["zoneParity"][0]["polygonAreaMm2"] > 1
                            assert validation["drillParity"]["platedViaHoles"] >= 6
                    expect(status).to_contain_text("レビュー用ZIP取得")
                    if i == 1:
                        expect(status).to_contain_text("現在の編集内容とは異なります")
                    expect(button).to_be_enabled()
                    print("Live Chromium manufacturing download verified:", project["name"], flush=True)

                # Historical workspaces may contain IDs now registered in the
                # editor catalog. Submit their original bytes without replacing
                # the active design or stripping evidence.
                active_before = page.evaluate("(key)=>localStorage.getItem(key)", KEY)
                upload_file = page.locator("#manufacture-workspace-file")
                upload = page.locator("#manufacture-workspace-submit")
                ic_manual = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-ic-manual-coupons.mjs")], cwd=ROOT))
                capability = context.request.get(origin + API)
                assert capability.ok and capability.json()["qualifiedWorkspace"] is True
                for coupon in (manual[0]["project"], ic_manual[0]["project"]):
                    path = Path(directory) / "workspace-project.json"
                    path.write_text(json.dumps(coupon), encoding="utf-8")
                    source = subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-workspace-coupon.mjs"), str(path)], cwd=ROOT)
                    workspace_path = Path(directory) / "historical-workspace.json"
                    workspace_path.write_bytes(source)
                    upload_file.set_input_files(workspace_path)
                    count = len(downloads)
                    with page.expect_download(timeout=390000) as event:
                        upload.click()
                    assert len(downloads) == count + 1
                    assert event.value.suggested_filename == "PCBWB-DRAFT-DO-NOT-ORDER.zip"
                    target = Path(directory) / "workspace-result.zip"
                    event.value.save_as(target)
                    expect(status).to_contain_text("選択した保存済みワークスペース")
                    expect(button).to_be_enabled()
                    expect(upload).to_be_enabled()
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == active_before
                    with zipfile.ZipFile(target) as archive:
                        assert archive.testzip() is None
                        assert set(archive.namelist()) == set(FILES) | {"source-project.json","source-workspace.json","source-sha256.txt"}
                        assert archive.read("source-workspace.json") == source
                        assert json.loads(archive.read("source-project.json")) == coupon
                        assert archive.read("source-sha256.txt").decode().strip() == hashlib.sha256(source).hexdigest()
                        assert json.loads(archive.read("validation.json"))["orderReady"] is False
                    bad = json.loads(source)
                    bad["evidence"][0]["preview"]["previewPads"][0]["x"] += .1
                    workspace_path.write_text(json.dumps(bad), encoding="utf-8")
                    upload_file.set_input_files(workspace_path)
                    upload.click()
                    expect(status).to_contain_text("取得不可", timeout=390000)
                    expect(upload).to_be_enabled()
                    assert len(downloads) == count + 1
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == active_before
                    print("Live Chromium workspace manufacturing verified:", coupon["name"], flush=True)

                expected_downloads = len(cases) + 2
                assert len(downloads) == expected_downloads
                # The file picker is not a general project import or migration.
                path.write_text(json.dumps(simple), encoding="utf-8")
                upload_file.set_input_files(path)
                upload.click()
                expect(status).to_contain_text("保存済みワークスペース形式")
                assert len(downloads) == expected_downloads
                assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == active_before

                # Empty model is valid as a draft, not as a manufactured board.
                page.locator("#new").click()
                button.click()
                expect(status).to_contain_text("取得不可", timeout=390000)
                expect(button).to_be_enabled()
                assert len(downloads) == expected_downloads, "Rejected request must not download a bundle"

                # Isolate a corrupted response; capability GET still uses the real server.
                source = load(simple)
                def corrupt(route):
                    if route.request.method != "POST":
                        return route.continue_()
                    route.fulfill(status=200, content_type="application/zip",
                                  headers={"X-PCBWB-Source-SHA256":hashlib.sha256(source).hexdigest(),
                                           "X-PCBWB-Bundle-SHA256":"0"*64},
                                  body=b"PK\x03\x04bad")
                page.route(origin + API, corrupt)
                button.click()
                expect(status).to_contain_text("製造ZIPの内容が一致しません")
                expect(button).to_be_enabled()
                assert len(downloads) == expected_downloads, "Rejected request must not download a bundle"
                # Real authenticated Chromium -> schema-3 mixed manufacturing API -> KiCad ZIP.
                fixture_dir = Path(directory) / "mixed-fixtures"
                fixture_dir.mkdir()
                subprocess.run(["node", "tests/round-tht-board-kicad.mjs", "--geometry-only",
                                "--mixed-fixture-dir", str(fixture_dir)], cwd=ROOT, check=True, timeout=120)
                fixtures = sorted(fixture_dir.glob("mixed-*.json"))
                assert len(fixtures) == 3
                ordinary_before = page.evaluate("(key)=>localStorage.getItem(key)", KEY)
                mixed_panel = page.locator("#persistent-mixed-panel")
                if not mixed_panel.evaluate("(e)=>e.open"):
                    mixed_panel.locator(":scope > summary").click()
                mixed_button = page.locator("#mixed-fabrication")
                mixed_status = page.locator("#mixed-fabrication-status")
                for fixture in fixtures:
                    design = json.loads(fixture.read_text(encoding="utf8"))
                    vias = sum("via" in w for track in design["project"]["routes"] for w in track["waypoints"])
                    holes = 4 if "C144395" in fixture.name else 2
                    page.locator("#mixed-load").set_input_files(fixture)
                    expect(page.locator("#mixed-status")).to_contain_text(f"ビア {vias}、未配線リンク 0")
                    with page.expect_download(timeout=390000) as event:
                        mixed_button.click()
                    result = event.value
                    assert result.suggested_filename == "PCBWB-MIXED-REVIEW-DO-NOT-ORDER.zip"
                    target = Path(directory) / (fixture.stem + ".zip")
                    result.save_as(target)
                    with zipfile.ZipFile(target) as archive:
                        assert archive.testzip() is None
                        submitted = archive.read("submitted-design.json")
                        assert json.loads(submitted) == design
                        assert json.loads(archive.read("design.json")) == design
                        manifest = json.loads(archive.read("review-manifest.json"))
                        assert manifest["orderReady"] is False and manifest["manufacturingQualified"] is False
                        assert manifest["drc"]["unconnected"] == manifest["drc"]["errors"] == 0
                        assert manifest["drill"]["platedComponentHoles"] == holes
                        assert manifest["drill"]["platedViaHoles"] == vias
                        assert len(manifest["files"]) == 11
                        assert set(archive.namelist()) == set(manifest["files"]) | {
                            "review-manifest.json", "submitted-design.json", "DO_NOT_ORDER.txt"}
                        for name, record in manifest["files"].items():
                            payload = archive.read(name)
                            assert len(payload) == record["bytes"]
                            assert hashlib.sha256(payload).hexdigest() == record["sha256"]
                        assert hashlib.sha256(archive.read("plots/" + manifest["drill"]["file"])).hexdigest() == manifest["drill"]["sha256"]
                    expect(mixed_status).to_contain_text(f"部品穴 {holes} / ビア穴 {vias}")
                    expect(mixed_status).to_contain_text("発注不可")
                    expect(mixed_button).to_be_enabled()
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before
                    print("Live Chromium mixed manufacturing verified:", fixture.name, flush=True)
                assert len(downloads) == expected_downloads + 3

                # Replay a previously valid real response after editing its source during delivery.
                # The server response is held by interception, not a second KiCad execution.
                actual_zip = target.read_bytes()
                mixed_api = origin + "/api/mixed-review-fabrication"
                intercepted = []
                # Loading a design intentionally leaves the route selector empty.
                # Select the actual saved route before sending the request.
                assert len(design["project"]["routes"]) == 1
                route_id = design["project"]["routes"][0]["id"]
                route_selector = page.locator("#mixed-route")
                route_selector.select_option(value=route_id)
                expect(route_selector).to_have_value(route_id)
                def stale_mixed(route):
                    if route.request.method != "POST":
                        return route.continue_()
                    assert route.request.post_data_buffer == submitted
                    intercepted.append(True)
                    # Prove that the edit succeeded before delivering the old ZIP.
                    changed_status = page.evaluate("""() => {
                        document.getElementById('mixed-remove').click();
                        return document.getElementById('mixed-status').textContent;
                    }""")
                    assert "未配線リンク 1" in changed_status, changed_status
                    route.fulfill(status=200, content_type="application/zip",
                                  headers={"X-PCBWB-Source-SHA256":hashlib.sha256(submitted).hexdigest(),
                                           "X-PCBWB-Bundle-SHA256":hashlib.sha256(actual_zip).hexdigest()},
                                  body=actual_zip)
                page.route(mixed_api, stale_mixed)
                mixed_button.click()
                expect(mixed_status).to_contain_text("以前の出力結果を破棄", timeout=30000)
                expect(mixed_button).to_be_enabled()
                expect(page.locator("#mixed-status")).to_contain_text("未配線リンク 1")
                assert len(intercepted) == 1
                assert len(downloads) == expected_downloads + 3
                mixed_button.click()
                expect(mixed_status).to_contain_text("未配線リンク")
                assert len(intercepted) == 1
                assert len(downloads) == expected_downloads + 3
                assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before
                page.unroute(mixed_api, stale_mixed)
                print("Chromium rejected a stale valid mixed manufacturing ZIP", flush=True)

                # Real Chromium ReadableStream; only the POST transport is synthetic.
                # A zero high-water mark ensures pulls occur only during reader.read().
                page.locator("#mixed-load").set_input_files(fixture)
                expect(page.locator("#mixed-status")).to_contain_text("未配線リンク 0")
                route_selector.select_option(value=route_id)
                page.evaluate("""() => {
                    const original = window.fetch;
                    const state = window.__mixedStreamTest = {
                        original, pulls: 0, cancelled: false, changedStatus: ""
                    };
                    window.fetch = function(input, init) {
                        if (new URL(input, location.href).pathname !== "/api/mixed-review-fabrication"
                            || init?.method !== "POST") return original.call(this, input, init);
                        const stream = new ReadableStream({
                            pull(controller) {
                                state.pulls++;
                                if (state.pulls > 2) { controller.close(); return; }
                                if (state.pulls === 2) {
                                    document.getElementById("mixed-remove").click();
                                    state.changedStatus = document.getElementById("mixed-status").textContent;
                                }
                                controller.enqueue(new Uint8Array([80, 75, 3, 4]));
                            },
                            cancel() { state.cancelled = true; }
                        }, {highWaterMark: 0});
                        return Promise.resolve(new Response(stream, {
                            headers: {"Content-Type": "application/zip"}
                        }));
                    };
                }""")
                try:
                    mixed_button.click()
                    expect(mixed_status).to_contain_text("以前の出力結果を破棄", timeout=30000)
                    expect(mixed_button).to_be_enabled()
                    state = page.evaluate("""() => {
                        const {pulls, cancelled, changedStatus} = window.__mixedStreamTest;
                        return {pulls, cancelled, changedStatus};
                    }""")
                    assert "未配線リンク 1" in state["changedStatus"], state
                    assert state["pulls"] == 2 and state["cancelled"] is True, state
                    assert len(downloads) == expected_downloads + 3
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before
                finally:
                    page.evaluate("""() => {
                        window.fetch = window.__mixedStreamTest.original;
                        delete window.__mixedStreamTest;
                    }""")
                print("Chromium cancelled an obsolete mixed manufacturing stream during reading", flush=True)
                # Separate opt-in parts download uses the same editor without changing ordinary storage.
                parts_button = page.locator("#mixed-parts-fabrication")
                for part_fixture in fixtures:
                    part_design = json.loads(part_fixture.read_text(encoding="utf8"))
                    page.locator("#mixed-load").set_input_files(part_fixture)
                    expect(page.locator("#mixed-status")).to_contain_text("未配線リンク 0")
                    with page.expect_download(timeout=390000) as event:
                        parts_button.click()
                    result = event.value
                    assert result.suggested_filename == "PCBWB-MIXED-PARTS-REVIEW-DO-NOT-ORDER.zip"
                    destination = Path(directory) / (part_fixture.stem + "-parts.zip")
                    result.save_as(destination)
                    with zipfile.ZipFile(destination) as archive:
                        assert archive.testzip() is None
                        assert json.loads(archive.read("submitted-design.json")) == part_design
                        manifest = json.loads(archive.read("review-manifest.json"))
                        review = manifest["assemblyReview"]
                        assert len(archive.namelist()) == 17 and len(manifest["files"]) == 14
                        assert review["count"] == len(part_design["project"]["components"])
                        assert review["anchorParity"] is True and review["modelAngleParity"] is True
                        assert all(review[k] is False for k in ("centroidVerified", "rotationVerified", "assemblyVerified", "orderReady"))
                        for name, record in manifest["files"].items():
                            assert hashlib.sha256(archive.read(name)).hexdigest() == record["sha256"]
                    expect(mixed_status).to_contain_text("参考部品 2 件")
                    expect(parts_button).to_be_enabled()
                    expect(mixed_button).to_be_enabled()
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before
                    print("Live Chromium mixed parts review verified:", part_fixture.name, flush=True)
                assert len(downloads) == expected_downloads + 6

                # Actual browser -> mixed route API -> detached candidate -> explicit
                # adoption. Save before adoption to prove the preview is non-mutating.
                auto_run = page.locator("#mixed-auto-run")
                auto_adopt = page.locator("#mixed-auto-adopt")
                auto_discard = page.locator("#mixed-auto-discard")
                auto_status = page.locator("#mixed-auto-status")
                def save_mixed():
                    with page.expect_download() as event:
                        page.locator("#mixed-save").click()
                    return json.loads(Path(event.value.path()).read_text(encoding="utf8"))
                for auto_fixture in fixtures:
                    unrouted = json.loads(auto_fixture.read_text(encoding="utf8"))
                    unrouted["project"]["routes"] = []
                    input_file = dict(name="unrouted.json",mimeType="application/json",
                                      buffer=json.dumps(unrouted).encode())
                    page.locator("#mixed-load").set_input_files(input_file)
                    expect(page.locator("#mixed-status")).to_contain_text("未配線リンク 1")
                    auto_run.click()
                    expect(auto_status).to_contain_text("1 本の参考配線候補",timeout=180000)
                    expect(auto_adopt).to_be_enabled()
                    assert page.locator("[data-mixed-auto-segment]").count() > 0
                    assert save_mixed() == unrouted
                    auto_discard.click()
                    expect(auto_adopt).to_be_disabled()
                    expect(page.locator("[data-mixed-auto-preview]")).to_have_count(0)
                    auto_run.click()
                    expect(auto_adopt).to_be_enabled(timeout=180000)
                    # A new revision invalidates even a visually identical candidate.
                    page.locator("#mixed-load").set_input_files(input_file)
                    expect(auto_adopt).to_be_disabled()
                    expect(page.locator("[data-mixed-auto-preview]")).to_have_count(0)
                    expect(page.locator("#mixed-status")).to_contain_text("未配線リンク 1")
                    auto_run.click()
                    expect(auto_adopt).to_be_enabled(timeout=180000)
                    auto_adopt.click()
                    expect(auto_status).to_contain_text("参考配線を採用")
                    expect(auto_adopt).to_be_disabled()
                    expect(page.locator("#mixed-status")).to_contain_text("未配線リンク 0")
                    adopted = save_mixed()
                    assert len(adopted["project"]["routes"]) == 1
                    adopted["project"]["routes"] = []
                    assert adopted == unrouted
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before
                    print("Live Chromium mixed route preview/adoption verified:", auto_fixture.name, flush=True)
                # Three-terminal net with two same-footprint SMD instances.
                # Exercise real HTTP, preview, adoption and independent KiCad.
                multi = json.loads(fixtures[-1].read_text(encoding="utf8"))
                multi["project"]["routes"] = []
                resistor = next(c for c in multi["project"]["components"] if c["ref"] == "R1")
                second = json.loads(json.dumps(resistor))
                second["ref"] = "R2"
                second["pcb"]["y"] = 6
                second["schematic"]["y"] = 6
                multi["project"]["components"].append(second)
                multi["project"]["nets"][0]["pins"].append({"ref": "R2", "pin": "1"})
                page.locator("#mixed-load").set_input_files(dict(name="multi.json",mimeType="application/json",
                    buffer=json.dumps(multi).encode()))
                expect(page.locator("#mixed-status")).to_contain_text("未配線リンク 2")
                auto_run.click()
                expect(auto_status).to_contain_text("2 本の参考配線候補",timeout=180000)
                assert save_mixed() == multi
                auto_adopt.click()
                expect(page.locator("#mixed-status")).to_contain_text("未配線リンク 0")
                adopted = save_mixed()
                assert len(adopted["project"]["routes"]) == 2
                adopted["project"]["routes"] = []
                assert adopted == multi
                print("Live Chromium three-terminal route preview/adoption verified", flush=True)

                # Independently verify the last adopted board via the existing real
                # KiCad service rather than treating a candidate as DRC evidence.
                with page.expect_download(timeout=390000) as event:
                    mixed_button.click()
                with zipfile.ZipFile(event.value.path()) as archive:
                    manifest = json.loads(archive.read("review-manifest.json"))
                    assert manifest["drc"]["unconnected"] == manifest["drc"]["errors"] == 0
                    assert manifest["orderReady"] is False
                assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before

                # Actual authenticated common API downloads for every hole class.
                common_button = page.locator("#common-fabrication")
                common_fixtures = sorted(fixture_dir.glob("common-*.json"))
                assert len(common_fixtures) == 4
                prior_downloads = len(downloads)
                for fixture in common_fixtures:
                    common_design = json.loads(fixture.read_text(encoding="utf8"))
                    page.locator("#mixed-load").set_input_files(fixture)
                    expect(page.locator("#mixed-status")).to_contain_text("未配線リンク 0")
                    with page.expect_download() as board_event:
                        page.locator("#mixed-board").click()
                    board_download = board_event.value
                    assert board_download.suggested_filename == "DO_NOT_ORDER-mixed-workspace.kicad_pcb"
                    offline_board = Path(board_download.path()).read_bytes()
                    expect(page.locator("#mixed-status")).to_contain_text("独立DRC未実行")
                    with page.expect_download(timeout=390000) as event:
                        common_button.click()
                    download = event.value
                    assert download.suggested_filename == "PCBWB-COMMON-REVIEW-DO-NOT-ORDER.zip"
                    common_bytes = Path(download.path()).read_bytes()
                    with zipfile.ZipFile(download.path()) as archive:
                        assert archive.testzip() is None
                        assert json.loads(archive.read("design.json")) == common_design
                        assert archive.read("reference.kicad_pcb") == offline_board
                        manifest = json.loads(archive.read("review-manifest.json"))
                        assert manifest["drill"]["holeClass"] == fixture.stem.removeprefix("common-")
                        assert manifest["drc"]["unconnected"] == manifest["drc"]["errors"] == 0
                        assert manifest["orderReady"] is False
                        assert len(archive.namelist()) == 15
                        assert manifest["assemblyReview"]["count"] == 2
                        for name, record in manifest["files"].items():
                            payload = archive.read(name)
                            assert len(payload) == record["bytes"]
                            assert hashlib.sha256(payload).hexdigest() == record["sha256"]
                    expect(mixed_status).to_contain_text("参考部品 2 件")
                    expect(common_button).to_be_enabled()
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before
                    print("Live Chromium common manufacturing verified:", fixture.name, flush=True)
                assert len(downloads) == prior_downloads + 8
                # Replay valid archive after removing the current route during POST.
                common_api = origin + "/api/common-review-fabrication"
                page.locator("#mixed-route").select_option(index=1)
                def stale_common(route):
                    if route.request.method != "POST":
                        return route.continue_()
                    submitted = route.request.post_data_buffer
                    assert json.loads(submitted) == common_design
                    page.evaluate("document.getElementById('mixed-remove').click()")
                    route.fulfill(status=200, content_type="application/zip",
                                  headers={"X-PCBWB-Source-SHA256":hashlib.sha256(submitted).hexdigest(),
                                           "X-PCBWB-Bundle-SHA256":hashlib.sha256(common_bytes).hexdigest()},
                                  body=common_bytes)
                page.route(common_api, stale_common)
                common_button.click()
                expect(mixed_status).to_contain_text("以前の出力結果を破棄", timeout=30000)
                expect(common_button).to_be_enabled()
                expect(page.locator("#mixed-status")).to_contain_text("未配線リンク 1")
                assert len(downloads) == prior_downloads + 8
                page.unroute(common_api, stale_common)
                assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before

                # Real authenticated browser -> local endpoint -> actual KiCad -> browser validation.
                local_button = page.locator("#common-local-fabrication")
                local_fixtures = sorted(fixture_dir.glob("local-*.json"))
                assert len(local_fixtures) == 2
                for local_fixture in local_fixtures:
                    local_design = json.loads(local_fixture.read_text(encoding="utf8"))
                    used = {c["lcsc"] for c in local_design["project"]["components"]}
                    local_ids = sorted(e["candidate"]["lcsc"] for e in local_design["evidence"]
                                       if e.get("registeredDraft") is not True and e["candidate"]["lcsc"] in used)
                    assert local_ids
                    page.locator("#mixed-load").set_input_files(local_fixture)
                    expect(page.locator("#mixed-status")).to_contain_text("未配線リンク 0")
                    with page.expect_download() as board_event:
                        page.locator("#mixed-board").click()
                    assert board_event.value.suggested_filename == "DO_NOT_ORDER-local-evidence-workspace.kicad_pcb"
                    offline_board = Path(board_event.value.path()).read_bytes()
                    expect(page.locator("#mixed-status")).to_contain_text("独自部品の資料・型番未検証")
                    before_local = len(downloads)
                    common_button.click()
                    expect(mixed_status).to_contain_text("取得不可")
                    assert len(downloads) == before_local
                    with page.expect_download(timeout=390000) as event:
                        local_button.click()
                    download = event.value
                    assert download.suggested_filename == "PCBWB-LOCAL-EVIDENCE-REVIEW-DO-NOT-ORDER.zip"
                    with zipfile.ZipFile(download.path()) as archive:
                        assert archive.testzip() is None and len(archive.namelist()) == 15
                        assert json.loads(archive.read("design.json")) == local_design
                        assert archive.read("reference.kicad_pcb") == offline_board
                        manifest = json.loads(archive.read("review-manifest.json"))
                        assert manifest["drc"]["unconnected"] == manifest["drc"]["errors"] == 0
                        assert manifest["drill"]["holeClass"] == ("component-only" if local_fixture.stem == "local-mixed" else "drill-free")
                        assert manifest["localEvidenceReview"]["partIds"] == local_ids
                        assert all(manifest["localEvidenceReview"][k] is False for k in
                                   ("sourceAuthenticityVerified", "partIdentityVerified", "assemblyVerified", "orderReady"))
                        assert manifest["assemblyReview"]["count"] == 2
                        assert manifest["orderReady"] is False and manifest["manufacturingQualified"] is False
                        for name, record in manifest["files"].items():
                            payload = archive.read(name)
                            assert len(payload) == record["bytes"]
                            assert hashlib.sha256(payload).hexdigest() == record["sha256"]
                    expect(mixed_status).to_contain_text("資料真正性・型番未検証")
                    expect(local_button).to_be_enabled()
                    assert len(downloads) == before_local + 1
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before
                    print("Live Chromium local manufacturing verified:", local_fixture.name, flush=True)

                # Actual Chromium -> authenticated zoned plot endpoint -> KiCad -> ZIP.
                zoned_button = page.locator("#common-zone-fabrication")
                zoned_fixtures = sorted(fixture_dir.glob("zoned-*.json"))
                assert len(zoned_fixtures) == 2
                for fixture in zoned_fixtures:
                    zoned_design = json.loads(fixture.read_text(encoding="utf8"))
                    page.locator("#mixed-load").set_input_files(fixture)
                    expect(page.locator("#mixed-status")).to_contain_text("未配線リンク 0")
                    before_zoned = len(downloads)
                    with page.expect_download(timeout=390000) as event:
                        zoned_button.click()
                    download = event.value
                    assert download.suggested_filename == "PCBWB-COMMON-ZONED-DO-NOT-ORDER.zip"
                    with zipfile.ZipFile(download.path()) as archive:
                        assert archive.testzip() is None and len(archive.namelist()) == 14
                        assert json.loads(archive.read("design.json")) == zoned_design
                        manifest = json.loads(archive.read("review-manifest.json"))
                        assert manifest["localEvidence"] is True and manifest["orderReady"] is False
                        assert manifest["gerberVerified"] is True
                        assert manifest["drc"]["errors"] == manifest["drc"]["unconnected"] == 0
                        for name, record in manifest["files"].items():
                            payload = archive.read(name)
                            assert len(payload) == record["bytes"]
                            assert hashlib.sha256(payload).hexdigest() == record["sha256"]
                    expect(mixed_status).to_contain_text("銅箔参考ZIP取得")
                    expect(zoned_button).to_be_enabled()
                    assert len(downloads) == before_zoned + 1
                    assert save_mixed() == zoned_design
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before
                    print("Live Chromium zoned manufacturing verified:", fixture.name, flush=True)

                # Stale delivery after a route edit must never trigger another download.
                zoned_bytes = Path(download.path()).read_bytes()
                zoned_api = origin + "/api/common-zone-plots"
                page.locator("#mixed-route").select_option(index=1)
                def stale_zoned(route):
                    if route.request.method != "POST":
                        return route.continue_()
                    submitted = route.request.post_data_buffer
                    assert json.loads(submitted) == {"document":zoned_design,"localEvidence":True}
                    page.evaluate("document.getElementById('mixed-remove').click()")
                    route.fulfill(status=200, content_type="application/zip",
                                  headers={"X-PCBWB-Source-SHA256":hashlib.sha256(submitted).hexdigest(),
                                           "X-PCBWB-Bundle-SHA256":hashlib.sha256(zoned_bytes).hexdigest()},
                                  body=zoned_bytes)
                before_stale = len(downloads)
                page.route(zoned_api, stale_zoned)
                zoned_button.click()
                expect(mixed_status).to_contain_text("以前の出力結果を破棄", timeout=30000)
                expect(zoned_button).to_be_enabled()
                assert len(downloads) == before_stale
                page.unroute(zoned_api, stale_zoned)
                assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before

                # Zone-dependent connectivity through actual authenticated Chromium/KiCad.
                # Keep the trace-only model and verify the presentation resets on clear/edit.
                fill_run = page.locator("#mixed-fill-run")
                fill_status = page.locator("#mixed-fill-status")
                connectivity = page.locator("#mixed-connectivity-status")
                ratlines = page.locator("#mixed-preview [data-mixed-ratline]")
                def expect_ratline_display(hidden):
                    # A horizontal or vertical SVG line has a zero-size bounding
                    # box on one axis, even with a visible stroke. Playwright's
                    # generic visibility assertion cannot distinguish that from
                    # display:none. Require every actual line to have the expected
                    # display state, and never accept an empty collection.
                    expect(page.locator("#mixed-preview")).to_be_visible()
                    page.wait_for_function("""hidden => {
                        const lines = [...document.querySelectorAll('#mixed-preview [data-mixed-ratline]')];
                        return lines.length > 0 && lines.every(e => {
                            const s = getComputedStyle(e);
                            return hidden ? e.getAttribute('display') === 'none' && s.display === 'none'
                                : !e.hasAttribute('display') && s.display !== 'none'
                                  && s.visibility === 'visible' && s.stroke !== 'none'
                                  && parseFloat(s.strokeWidth) > 0 && e.getTotalLength() > 0;
                        });
                    }""", arg=hidden, timeout=5000)
                fill_run.locator("xpath=ancestor::details[1]").evaluate("(el)=>el.open=true")
                for fixture in zoned_fixtures:
                    dependent = json.loads(fixture.read_text(encoding="utf8"))
                    dependent["project"]["routes"] = []
                    def load_zone_case(value):
                        page.locator("#mixed-load").set_input_files(dict(
                            name="zone-dependent.json", mimeType="application/json",
                            buffer=json.dumps(value).encode()))
                        expect(connectivity).to_contain_text("充填後の接続は未検証")
                        expect_ratline_display(False)
                        assert save_mixed() == value
                    load_zone_case(dependent)
                    fill_run.click()
                    expect(fill_status).to_contain_text("充填不可", timeout=390000)
                    expect_ratline_display(False)
                    expect(connectivity).to_contain_text("充填後の接続は未検証")
                    dependent["project"]["zones"][0]["bounds"] = dict(
                        xMin=-18, xMax=18, yMin=-13, yMax=13)
                    load_zone_case(dependent)
                    fill_run.click()
                    expect(connectivity).to_contain_text("未接続 0", timeout=390000)
                    expect_ratline_display(True)
                    assert ratlines.count() > 0
                    assert save_mixed() == dependent
                    with page.expect_download(timeout=390000) as event:
                        zoned_button.click()
                    with zipfile.ZipFile(event.value.path()) as archive:
                        assert json.loads(archive.read("design.json")) == dependent
                        report = json.loads(archive.read("review-manifest.json"))
                        assert report["drc"]["unconnected"] == report["drc"]["errors"] == 0
                        assert report["gerberVerified"] is True and report["orderReady"] is False
                    if fixture.stem == "zoned-mixed":
                        # A valid physical edit invalidates the reviewed snapshot.
                        page.locator("#mixed-board-width").fill("42")
                        page.locator("#mixed-settings").click()
                        dependent["project"]["board"]["width"] = 42
                    else:
                        page.locator("#mixed-fill-clear").click()
                    expect_ratline_display(False)
                    expect(connectivity).to_contain_text("充填後の接続は未検証")
                    expect(page.locator("#mixed-preview [data-mixed-filled-zone]")).to_have_count(0)
                    assert save_mixed() == dependent
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before
                    print("Live Chromium zone-dependent connectivity verified:", fixture.name, flush=True)

                # Common four-layer browser -> authenticated real route solver -> explicit
                # adoption -> downloaded KiCad board -> independent DRC on both mount families.
                four_panel = page.locator("#common-four-panel")
                if not four_panel.evaluate("(e)=>e.open"):
                    four_panel.locator(":scope > summary").click()
                four_json = page.locator("#common-four-json")
                four_status = page.locator("#common-four-status")
                four_auto_status = page.locator("#common-four-auto-status")
                four_run = page.locator("#common-four-auto-run")
                four_adopt = page.locator("#common-four-auto-adopt")
                four_clear = page.locator("#common-four-auto-clear")
                rules = subprocess.check_output(["node", "--input-type=module", "-e",
                    "import {referenceReviewRules} from './site/reference-review-board.js'; process.stdout.write(referenceReviewRules)"],
                    cwd=ROOT, timeout=30)
                for fixture in local_fixtures:
                    source_two = json.loads(fixture.read_text(encoding="utf8"))
                    page.locator("#mixed-load").set_input_files(fixture)
                    expect(page.locator("#mixed-status")).to_contain_text("未配線リンク 0")
                    assert save_mixed() == source_two
                    page.locator("#common-four-copy").click()
                    source = json.loads(four_json.input_value())
                    assert source["project"]["schemaVersion"] == 4
                    assert source["project"]["components"] == source_two["project"]["components"]
                    assert source["evidence"] == source_two["evidence"]
                    source["project"]["routes"] = []
                    four_json.fill(json.dumps(source))
                    page.locator("#common-four-apply").click()
                    expect(four_status).to_contain_text("未配線リンク 1")
                    source = json.loads(four_json.input_value())
                    before = four_json.input_value()
                    endpoint = origin + "/api/common-four-layer-route"
                    # Chromium may evict an old CDP Network response body in this long
                    # suite. Clone the next real POST response at fetch delivery instead;
                    # keep the actual HTTP request, response and application stream intact.
                    page.evaluate("""(endpoint)=>{
                        const original = window.fetch;
                        const state = window.__fourRouteCapture = {original, body: null};
                        window.fetch = function(input, init) {
                            if (new URL(input, location.href).href !== endpoint ||
                                init?.method !== 'POST') return original.call(this, input, init);
                            window.fetch = original;
                            return original.call(this, input, init).then(response => {
                                state.body = response.clone().text().then(text => ({text}),
                                    error => ({error: String(error)}));
                                return response;
                            });
                        };
                    }""", endpoint)
                    try:
                        with page.expect_response(lambda response: response.url == endpoint and
                                                  response.request.method == "POST", timeout=220000) as event:
                            four_run.click()
                        response = event.value
                        assert response.ok
                        raw = response.request.post_data_buffer
                        expect(four_adopt).to_be_enabled(timeout=220000)
                        captured = page.evaluate("()=>window.__fourRouteCapture.body")
                        assert captured is not None and "text" in captured, captured
                        payload = json.loads(captured["text"])
                        assert json.loads(raw) == {"document":source,"localEvidence":True}
                        assert payload["sourceSha256"] == hashlib.sha256(raw).hexdigest()
                        assert payload["independentDrc"] is False and payload["orderReady"] is False
                    finally:
                        page.evaluate("""()=>{
                            window.fetch = window.__fourRouteCapture.original;
                            delete window.__fourRouteCapture;
                        }""")
                    expect(four_auto_status).to_contain_text("独立DRC未実行")
                    assert four_json.input_value() == before
                    assert page.locator("[data-common-four-auto-segment]").count() > 0
                    four_clear.click()
                    expect(four_adopt).to_be_disabled()
                    expect(page.locator("[data-common-four-auto-segment]")).to_have_count(0)
                    assert four_json.input_value() == before
                    four_run.click()
                    expect(four_adopt).to_be_enabled(timeout=220000)
                    four_adopt.click()
                    expect(four_status).to_contain_text("未配線リンク 0")
                    expect(four_auto_status).to_contain_text("独立DRC未実行")
                    adopted = json.loads(four_json.input_value())
                    assert len(adopted["project"]["routes"]) == 1
                    assert {**adopted,"project":{**adopted["project"],"routes":[]}} == source
                    with page.expect_download() as event:
                        page.locator("#common-four-board").click()
                    assert event.value.suggested_filename == "DO_NOT_ORDER-common-four-layer.kicad_pcb"
                    board = Path(directory) / (fixture.stem + "-common-four.kicad_pcb")
                    event.value.save_as(board)
                    board.with_suffix(".kicad_dru").write_bytes(rules)
                    report = board.with_suffix(".drc.json")
                    subprocess.run(["kicad-cli","pcb","drc","--severity-all","--format","json",
                                    "-o",str(report),str(board)], cwd=ROOT, check=True, timeout=120)
                    subprocess.run(["node","--input-type=module","-e",
                        "import fs from 'node:fs'; import {checkCommonReviewDrc} from './scripts/common-drill-review.mjs'; checkCommonReviewDrc(JSON.parse(fs.readFileSync(process.argv[1],'utf8')));",
                        str(report)], cwd=ROOT, check=True, timeout=30)
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before
                    assert json.loads(four_json.input_value()) == adopted
                    print("Live Chromium common four-layer route and independent DRC verified:", fixture.name, flush=True)

                # Mixed four-layer registered THT and frozen SMD: real browser,
                # actual authenticated HTTP, actual KiCad, no route interception.
                side_panel = page.locator("#common-side-panel")
                if not side_panel.evaluate("(el)=>el.open"):
                    side_panel.locator(":scope > summary").click()
                def side(name):
                    return page.locator("#common-side-" + name)
                ordinary_before_side = page.evaluate("(key)=>localStorage.getItem(key)", KEY)
                for code, ref, inner, rotation in (("C17414","R1","inner1",0), ("C14663","C1","inner2",180)):
                    mixed = page.evaluate("""async ([code,ref,inner,rotation])=>{
                      const {enableIndependentRegisteredDraftBatch}=await import('./draft-workspace.js');
                      const catalog=await (await fetch('catalog.json')).json();
                      const pin=(ref,pin)=>({ref,pin});
                      const part=catalog.parts.find(p=>p.lcsc===code);
                      const p={schemaVersion:1,name:'Live mixed '+ref,board:{width:40,height:30},
                        components:[['J1','C158012',-7],[ref,code,7]].map(([ref,lcsc,x])=>({ref,lcsc,
                          schematic:{x,y:0,rotation:0},pcb:{x,y:0,rotation:0}})),
                        nets:[{name:'SIGNAL',pins:[pin('J1','1'),pin(ref,'1')]}],routes:[]};
                      const reference={format:'pcbwb-exact-footprint-reference',version:1,units:'mm',lcsc:code,
                        manufacturerPart:part.manufacturerPart,package:part.package,
                        source:'https://example.invalid/smd',drawing:'Synthetic fixture',datum:'Top view',
                        pads:[{pin:'1',x:0,y:-1.27,width:1,height:.8,shape:'rect',rotation:0},
                              {pin:'2',x:0,y:1.27,width:1,height:.8,shape:'rect',rotation:0}]};
                      const evidence=enableIndependentRegisteredDraftBatch(catalog,p,[],[reference]);
                      p.components[1].pcb={x:7,y:0,rotation,side:'bottom'};
                      p.routes=[{id:'T1',net:'SIGNAL',from:pin('J1','1'),to:pin(ref,'1'),layer:inner,width:.25,
                        waypoints:[{x:0,y:rotation===0?-1.27:1.27,via:{diameter:.7,drill:.3,toLayer:'bottom'}}]}];
                      return {format:'pcbwb-persistent-mixed-review',version:1,evidence,
                        project:{...p,schemaVersion:4,board:{...p.board,copperLayerCount:4}}};
                    }""",[code,ref,inner,rotation])
                    side("mixed-load").check()
                    # Exercise the same host endpoint and ZIP parser in Chromium
                    # with single-mount variants of each generic mixed fixture.
                    for mount in ("smd", "tht", "smd-no-via"):
                        single = page.evaluate("""async ([mixed,code,inner,mount])=>{
                          const {openMixedZonedSilkEditorDocument,editMixedZonedSilkEditorDocument}=await import('./common-silk-review.js');
                          const base=await (await fetch('catalog.json')).json();
                          const options={allowIncompleteMixedDraft:true,includeCatalog:true,includeRouteIdentity:true};
                          const empty={...mixed,project:{...mixed.project,components:[],nets:[],routes:[]}};
                          let d=openMixedZonedSilkEditorDocument(base,empty,options);
                          const smd=mount!=='tht',via=mount==='smd';
                          for(const [i,v] of [-7,7].entries()){
                            d=editMixedZonedSilkEditorDocument(base,d.document,{type:'add-component',lcsc:smd?code:'C158012',
                              x:smd?v:0,y:smd?0:v,rotation:0,side:via&&i===1?'bottom':'top'},options);
                          }
                          const [a,b]=d.document.project.components.map(c=>({ref:c.ref,pin:'1'}));
                          d=editMixedZonedSilkEditorDocument(base,d.document,{type:'connect-pins',from:a,to:b},options);
                          d=editMixedZonedSilkEditorDocument(base,d.document,{type:'add-route',from:a,to:b,width:.25,
                            layer:smd?'top':inner,waypoints:via?[{x:0,y:-1.27,via:{diameter:.7,drill:.3,toLayer:'bottom'}}]:[]},options);
                          return d.document;
                        }""",[mixed,code,inner,mount])
                        side("load").set_input_files({"name":"single.json","mimeType":"application/json",
                                                      "buffer":json.dumps(single).encode("utf8")})
                        expect(side("status")).to_contain_text("単一実装4層（参考ZIP取得可能）")
                        expect(side("auto-review")).to_be_enabled()
                        expect(side("parts-plots")).to_be_enabled()
                        expect(side("assembly-template")).to_be_enabled()
                        expect(side("assembly-submit")).to_be_disabled()
                        expect(side("assembly-combined")).to_be_disabled()
                        expect(side("zone-net")).to_be_enabled()
                        expect(side("zone-plots")).to_be_disabled()
                        expect(side("fill-run")).to_be_disabled()
                        with page.expect_download(timeout=180000) as single_dl:
                            side("plots").click()
                        assert single_dl.value.suggested_filename == "PCBWB-COMMON-SINGLE-FOUR-LAYER-DO-NOT-ORDER.zip"
                        with zipfile.ZipFile(single_dl.value.path()) as z:
                            assert len(z.namelist()) == 15
                            m=json.loads(z.read("review-manifest.json"))
                            assert m["orderReady"] is False and m["manufacturingQualified"] is False
                            assert m["drill"]["holeClass"] == {"smd":"via-only","tht":"component-only","smd-no-via":"drill-free"}[mount]
                            assert json.loads(z.read("design.json")) == single
                        with page.expect_download(timeout=180000) as single_parts_dl:
                            with page.expect_response(lambda response: response.request.method == "POST"
                                    and response.url == origin + "/api/common-single-mount-four-layer-parts",
                                    timeout=180000) as parts_response:
                                side("auto-review").click()
                            response = parts_response.value
                            assert response.status == 200, f"Single-mount parts HTTP {response.status}: {response.text()}"
                        assert single_parts_dl.value.suggested_filename == "PCBWB-COMMON-SINGLE-FOUR-LAYER-PARTS-DO-NOT-ORDER.zip"
                        with zipfile.ZipFile(single_parts_dl.value.path()) as z:
                            assert len(z.namelist()) == 18
                            m=json.loads(z.read("review-manifest.json"))
                            assert m["format"] == "pcbwb-common-single-mount-four-layer-parts-review"
                            assert m["orderReady"] is False and m["manufacturingQualified"] is False
                            assert m["assemblyReview"]["count"] == len(single["project"]["components"])
                            assert m["assemblyReview"]["centroidVerified"] is False
                            assert m["assemblyReview"]["rotationVerified"] is False
                            assert json.loads(z.read("design.json")) == single
                        # Exercise both generic families and both mounting technologies
                        # with real fresh server builds. Drill-free SMD also has parser coverage.
                        if mount != "smd-no-via":
                            with page.expect_response(lambda response: response.request.method == "POST"
                                    and response.url == origin + "/api/common-single-mount-four-layer-correction",
                                    timeout=390000) as template_response:
                                side("assembly-template").click()
                            response = template_response.value
                            assert response.status == 200, f"Single-mount correction template HTTP {response.status}: {response.text()}"
                            expect(side("assembly-status")).to_contain_text("2 部品の補正根拠", timeout=390000)
                            expect(side("assembly-submit")).to_be_enabled()
                            expect(side("assembly-combined")).to_be_enabled()
                            side("assembly-submit").click()
                            expect(side("assembly-status")).to_contain_text("補正値・根拠を全て入力")
                            for key,value in (("offsetXmm","0.125"),("offsetYmm","-0.125"),
                                              ("angleOffsetDeg","15"),("datumSource","synthetic fixture only"),
                                              ("orientationSource","synthetic fixture only")):
                                fields=side("assembly-fields").locator(f'input[data-correction="{key}"]')
                                expect(fields).to_have_count(2)
                                for field in fields.all():
                                    field.fill(value)
                            with page.expect_download(timeout=390000) as correction_dl:
                                with page.expect_response(lambda response: response.request.method == "POST"
                                        and response.url == origin + "/api/common-single-mount-four-layer-correction",
                                        timeout=390000) as correction_response:
                                    side("assembly-submit").click()
                                response = correction_response.value
                                assert response.status == 200, f"Single-mount correction tables HTTP {response.status}: {response.text()}"
                            assert correction_dl.value.suggested_filename == "PCBWB-COMMON-SINGLE-FOUR-LAYER-JLCPCB-TABLES-DO-NOT-ORDER.zip"
                            with zipfile.ZipFile(correction_dl.value.path()) as z:
                                assert z.testzip() is None and len(z.namelist()) == 5
                                request=json.loads(z.read("source-request.json"))
                                assert request["document"] == single
                                m=json.loads(z.read("preview-manifest.json"))
                                assert m["referenceCount"] == 2
                                assert m["orderReady"] is False and m["assemblyVerified"] is False
                                assert m["centroidVerified"] is False and m["rotationVerified"] is False
                            expect(side("assembly-status")).to_contain_text("2 部品のBOM/CPL参考ZIP取得（発注不可）")
                            with page.expect_download(timeout=390000) as combined_dl:
                                with page.expect_response(lambda response: response.request.method == "POST"
                                        and response.url == origin + "/api/common-single-mount-four-layer-combined-review",
                                        timeout=390000) as combined_response:
                                    side("assembly-combined").click()
                                response = combined_response.value
                                assert response.status == 200, f"Single-mount combined HTTP {response.status}: {response.text()}"
                            assert combined_dl.value.suggested_filename == "PCBWB-COMMON-SINGLE-FOUR-LAYER-COMBINED-DO-NOT-ORDER.zip"
                            with zipfile.ZipFile(combined_dl.value.path()) as z:
                                assert z.testzip() is None and len(z.namelist()) == 24
                                request=json.loads(z.read("source-request.json"))
                                assert request["document"] == single
                                assert request["corrections"] is not None
                                m=json.loads(z.read("combined-manifest.json"))
                                assert m["orderReady"] is False and m["assemblyVerified"] is False
                                assert m["independentDrcExecuted"] is True
                                assert set(z.namelist()) == set(m["files"]) | {"combined-manifest.json"}
                            expect(side("assembly-status")).to_contain_text("2 部品・Gerber 9 層の統合参考ZIP取得（発注不可）")
                            side("load").set_input_files({"name":"single.json","mimeType":"application/json",
                                                          "buffer":json.dumps(single).encode("utf8")})
                            expect(side("assembly-submit")).to_be_disabled()
                            expect(side("assembly-combined")).to_be_disabled()
                        # Add and remove a real zone through the editor; use the real hosted KiCad service.
                        side("zone-net").select_option(single["project"]["routes"][0]["net"])
                        side("zone-layer").select_option(inner if mount == "tht" else "top")
                        side("zone-clearance").fill("0.2")
                        for axis, value in (("xMin","-2"),("yMin","-2"),("xMax","2"),("yMax","2")):
                            side("zone-"+axis).fill(value)
                        side("zone-add").click()
                        expect(side("zone-status")).to_contain_text("1 / 16")
                        expect(side("zone-plots")).to_be_enabled()
                        expect(side("auto-review")).to_be_enabled()
                        expect(side("assembly-template")).to_be_enabled()
                        expect(side("assembly-combined")).to_be_disabled()
                        for unavailable in ("fill-run","plots","parts-plots","zoned-silk-plots"):
                            expect(side(unavailable)).to_be_disabled()
                        with page.expect_download() as zoned_saved:
                            side("save").click()
                        zoned_design = json.loads(Path(zoned_saved.value.path()).read_text(encoding="utf8"))
                        assert zoned_design["project"]["routes"] == single["project"]["routes"]
                        assert zoned_design["evidence"] == single["evidence"]
                        assert len(zoned_design["project"]["zones"]) == 1
                        # Artwork opens explicit plot and correction paths, never the bare or mixed paths.
                        side("silk-layer").select_option("bottom")
                        for key, value in (("x1","-3"),("y1","-10"),("x2","3"),("y2","-10"),("width","0.2")):
                            side("silk-"+key).fill(value)
                        side("silk-add").click()
                        expect(side("silk-status")).to_contain_text("1 / 500")
                        expect(side("zoned-silk-plots")).to_be_enabled()
                        expect(side("auto-review")).to_be_enabled()
                        for unavailable in ("zone-plots","zoned-silk-correction","zoned-combined","fill-run","assembly-submit","assembly-combined","board"):
                            expect(side(unavailable)).to_be_disabled()
                        with page.expect_download() as art_saved:
                            side("save").click()
                        art_design = json.loads(Path(art_saved.value.path()).read_text(encoding="utf8"))
                        assert len(art_design["project"]["silkscreen"]) == 1
                        for key in ("routes","components","nets","zones"):
                            assert art_design["project"][key] == zoned_design["project"][key]
                        assert art_design["evidence"] == zoned_design["evidence"]
                        side("load").set_input_files({"name":"artwork.json","mimeType":"application/json",
                                                      "buffer":json.dumps(art_design).encode("utf8")})
                        expect(side("silk-status")).to_contain_text("1 / 500")
                        expect(side("auto-review-status")).to_contain_text("BOM/CPLなし")
                        with page.expect_download(timeout=180000) as art_dl:
                            with page.expect_response(lambda response: response.request.method == "POST"
                                    and response.url == origin + "/api/common-single-mount-four-layer-zoned-silk-plots",
                                    timeout=180000) as art_response:
                                side("auto-review").click()
                            response = art_response.value
                            assert response.status == 200, f"Single-mount artwork HTTP {response.status}: {response.text()}"
                        assert art_dl.value.suggested_filename == "PCBWB-COMMON-SINGLE-FOUR-LAYER-ZONED-SILK-DO-NOT-ORDER.zip"
                        with zipfile.ZipFile(art_dl.value.path()) as z:
                            assert z.testzip() is None and len(z.namelist()) == 19
                            m = json.loads(z.read("review-manifest.json"))
                            assert m["format"] == "pcbwb-common-single-mount-four-layer-zoned-silk-review"
                            assert m["orderReady"] is False and m["assemblyVerified"] is False and m["silkQualified"] is False
                            assert m["plotEvidence"]["gerber"]["mountClass"] == ("tht-only" if mount == "tht" else "smd-only")
                            assert set(z.namelist()) == set(m["files"]) | {"review-manifest.json"}
                            assert json.loads(z.read("design.json")) == art_design
                            assert m["plotEvidence"]["silkscreenParity"]["Bot"]["strokes"] == 1
                        expect(side("plots-status")).to_contain_text("銅箔・両面シルク付き単一実装4層参考ZIP取得")
                        expect(side("zoned-silk-parts")).to_be_enabled()
                        expect(side("assembly-combined")).to_be_disabled()
                        expect(side("assembly-template")).to_be_enabled()
                        if (ref,mount) in (("R1","smd"),("C1","tht")):
                            with page.expect_download(timeout=390000) as parts_dl:
                                with page.expect_response(lambda response: response.request.method == "POST"
                                        and response.url == origin + "/api/common-single-mount-four-layer-zoned-silk-parts-review",
                                        timeout=390000) as parts_response:
                                    side("zoned-silk-parts").click()
                                response=parts_response.value
                                assert response.status == 200, f"Artwork parts HTTP {response.status}: {response.text()}"
                                assert response.request.post_data_json == {"document":art_design,"localEvidence":False}
                            assert parts_dl.value.suggested_filename == "PCBWB-COMMON-SINGLE-FOUR-LAYER-ZONED-SILK-PARTS-DO-NOT-ORDER.zip"
                            with zipfile.ZipFile(parts_dl.value.path()) as z:
                                assert z.testzip() is None and len(z.namelist()) == 22
                                m=json.loads(z.read("review-manifest.json"))
                                assert m["format"] == "pcbwb-common-single-mount-four-layer-zoned-silk-parts-review"
                                assert m["assemblyReview"]["count"] == 2 and m["orderReady"] is False
                                assert m["silkQualified"] is False and m["assemblyVerified"] is False
                                assert json.loads(z.read("design.json")) == art_design
                            expect(side("plots-status")).to_contain_text("参考部品 2 件")
                            expect(side("assembly-combined")).to_be_disabled()
                        # Live authenticated correction and combined downloads: one SMD and one THT fixture.
                        if (ref,mount) in (("R1","smd"),("C1","tht")):
                            with page.expect_response(lambda response: response.request.method == "POST"
                                    and response.url == origin + "/api/common-single-mount-four-layer-correction",
                                    timeout=390000) as silk_template:
                                side("assembly-template").click()
                            response=silk_template.value
                            assert response.status == 200, f"Silk template HTTP {response.status}: {response.text()}"
                            assert response.request.post_data_json == {"document":art_design,"corrections":None,"zoned":True,"silk":True}
                            expect(side("assembly-status")).to_contain_text("2 部品の補正根拠", timeout=390000)
                            expect(side("assembly-submit")).to_be_enabled()
                            expect(side("assembly-combined")).to_be_enabled()
                            side("assembly-submit").click()
                            expect(side("assembly-status")).to_contain_text("補正値・根拠を全て入力")
                            for key,value in (("offsetXmm","0.125"),("offsetYmm","-0.125"),
                                              ("angleOffsetDeg","15"),("datumSource","synthetic fixture only"),
                                              ("orientationSource","synthetic fixture only")):
                                fields=side("assembly-fields").locator(f'input[data-correction="{key}"]')
                                expect(fields).to_have_count(2)
                                for field in fields.all():
                                    field.fill(value)
                            with page.expect_download(timeout=390000) as silk_correction:
                                with page.expect_response(lambda response: response.request.method == "POST"
                                        and response.url == origin + "/api/common-single-mount-four-layer-correction",
                                        timeout=390000) as silk_correction_response:
                                    side("assembly-submit").click()
                                response=silk_correction_response.value
                                assert response.status == 200, f"Silk correction HTTP {response.status}: {response.text()}"
                            assert silk_correction.value.suggested_filename == "PCBWB-COMMON-SINGLE-FOUR-LAYER-ZONED-SILK-JLCPCB-TABLES-DO-NOT-ORDER.zip"
                            with zipfile.ZipFile(silk_correction.value.path()) as z:
                                assert z.testzip() is None and len(z.namelist()) == 5
                                request=json.loads(z.read("source-request.json"))
                                assert request["zoned"] is True and request["silk"] is True and request["document"] == art_design
                                m=json.loads(z.read("preview-manifest.json"))
                                assert m["format"] == "pcbwb-common-single-mount-four-layer-zoned-silk-jlcpcb-csv-preview"
                                assert m["referenceCount"] == 2 and m["orderReady"] is False and m["assemblyVerified"] is False
                                assert m["silkQualified"] is False and m["freshSilkscreenParity"] is True
                            with page.expect_download(timeout=390000) as silk_combined:
                                with page.expect_response(lambda response: response.request.method == "POST"
                                        and response.url == origin + "/api/common-single-mount-four-layer-combined-review",
                                        timeout=390000) as silk_combined_response:
                                    side("assembly-combined").click()
                                response=silk_combined_response.value
                                assert response.status == 200, f"Silk combined HTTP {response.status}: {response.text()}"
                            assert silk_combined.value.suggested_filename == "PCBWB-COMMON-SINGLE-FOUR-LAYER-ZONED-SILK-COMBINED-DO-NOT-ORDER.zip"
                            with zipfile.ZipFile(silk_combined.value.path()) as z:
                                assert z.testzip() is None and len(z.namelist()) == 28
                                m=json.loads(z.read("combined-manifest.json"))
                                assert m["format"] == "pcbwb-common-single-mount-four-layer-zoned-silk-combined-review"
                                assert m["orderReady"] is False and m["assemblyVerified"] is False
                                assert m["silkQualified"] is False and m["freshSilkscreenParity"] is True
                                assert m["independentDrcExecuted"] is True
                                assert sum(n.startswith("legend/") for n in z.namelist()) == 2
                                assert set(z.namelist()) == set(m["files"]) | {"combined-manifest.json"}
                                assert json.loads(z.read("design.json")) == art_design
                                request=json.loads(z.read("source-request.json"))
                                assert request["zoned"] is True and request["silk"] is True and request["document"] == art_design
                            expect(side("assembly-status")).to_contain_text("2 部品・Gerber 4 層の統合参考ZIP取得")
                        side("silk-id").select_option(art_design["project"]["silkscreen"][0]["id"])
                        side("silk-remove").click()
                        expect(side("silk-status")).to_contain_text("0 / 500")
                        expect(side("assembly-submit")).to_be_disabled()
                        expect(side("assembly-combined")).to_be_disabled()
                        expect(side("zone-plots")).to_be_enabled()
                        expect(side("auto-review")).to_be_enabled()
                        with page.expect_download(timeout=180000) as zoned_dl:
                            with page.expect_response(lambda response: response.request.method == "POST"
                                    and response.url == origin + "/api/common-single-mount-four-layer-zone-plots",
                                    timeout=180000) as zoned_response:
                                side("auto-review").click()
                            response = zoned_response.value
                            assert response.status == 200, f"Single-mount zone HTTP {response.status}: {response.text()}"
                        assert zoned_dl.value.suggested_filename == "PCBWB-COMMON-SINGLE-FOUR-LAYER-ZONED-DO-NOT-ORDER.zip"
                        with zipfile.ZipFile(zoned_dl.value.path()) as z:
                            assert z.testzip() is None and len(z.namelist()) == 17
                            m = json.loads(z.read("review-manifest.json"))
                            assert m["format"] == "pcbwb-common-single-mount-four-layer-zone-plot-review"
                            assert m["orderReady"] is False and m["assemblyVerified"] is False
                            assert m["plotEvidence"]["gerber"]["mountClass"] == ("tht-only" if mount == "tht" else "smd-only")
                            assert set(z.namelist()) == set(m["files"]) | {"review-manifest.json"}
                            assert json.loads(z.read("design.json")) == zoned_design
                        expect(side("plots-status")).to_contain_text("銅箔付き単一実装4層参考ZIP取得")
                        # One real SMD and one THT case across the generic families.
                        if (ref,mount) in (("R1","smd"),("C1","tht")):
                            with page.expect_response(lambda response: response.request.method == "POST"
                                    and response.url == origin + "/api/common-single-mount-four-layer-correction",
                                    timeout=390000) as zoned_template:
                                side("assembly-template").click()
                            response=zoned_template.value
                            assert response.status == 200, f"Zoned template HTTP {response.status}: {response.text()}"
                            expect(side("assembly-status")).to_contain_text("2 部品の補正根拠", timeout=390000)
                            for key,value in (("offsetXmm","0.125"),("offsetYmm","-0.125"),
                                              ("angleOffsetDeg","15"),("datumSource","synthetic fixture only"),
                                              ("orientationSource","synthetic fixture only")):
                                fields=side("assembly-fields").locator(f'input[data-correction="{key}"]')
                                expect(fields).to_have_count(2)
                                for field in fields.all():
                                    field.fill(value)
                            with page.expect_download(timeout=390000) as zoned_combined:
                                with page.expect_response(lambda response: response.request.method == "POST"
                                        and response.url == origin + "/api/common-single-mount-four-layer-combined-review",
                                        timeout=390000) as zoned_combined_response:
                                    side("assembly-combined").click()
                                response=zoned_combined_response.value
                                assert response.status == 200, f"Zoned combined HTTP {response.status}: {response.text()}"
                            assert zoned_combined.value.suggested_filename == "PCBWB-COMMON-SINGLE-FOUR-LAYER-ZONED-COMBINED-DO-NOT-ORDER.zip"
                            with zipfile.ZipFile(zoned_combined.value.path()) as z:
                                assert z.testzip() is None and len(z.namelist()) == 26
                                m=json.loads(z.read("combined-manifest.json"))
                                assert m["format"] == "pcbwb-common-single-mount-four-layer-zone-combined-review"
                                assert m["orderReady"] is False and m["assemblyVerified"] is False
                                request=json.loads(z.read("source-request.json"))
                                assert request["zoned"] is True and request["document"] == zoned_design
                            expect(side("assembly-status")).to_contain_text("2 部品・Gerber 4 層の統合参考ZIP取得")
                        side("zone-id").select_option(zoned_design["project"]["zones"][0]["id"])
                        side("zone-remove").click()
                        expect(side("zone-status")).to_contain_text("0 / 16")
                        expect(side("zone-plots")).to_be_disabled()
                        expect(side("assembly-combined")).to_be_disabled()
                        expect(side("parts-plots")).to_be_enabled()
                        with page.expect_download() as unzoned_saved:
                            side("save").click()
                        unzoned_design = json.loads(Path(unzoned_saved.value.path()).read_text(encoding="utf8"))
                        assert not unzoned_design["project"].get("zones")
                        for key in ("routes","components","nets"):
                            assert unzoned_design["project"][key] == single["project"][key]
                        assert unzoned_design["evidence"] == single["evidence"]
                        print("Live Chromium single-mount zoned ZIP verified:",ref,mount,flush=True)
                        assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before_side
                        print("Live Chromium single-mount four-layer ZIP verified:",ref,mount,flush=True)
                    side("load").set_input_files({"name":"mixed.json","mimeType":"application/json",
                                                  "buffer":json.dumps(mixed).encode("utf8")})
                    # Start a truly blank working copy, carrying only validated
                    # synthetic part references. Build the board through browser
                    # component/net/route controls before the real KiCad flow.
                    expect(side("status")).to_contain_text("混在編集")
                    side("new").click()
                    expect(side("status")).to_contain_text("単一実装または空の編集下書き（製造出力不可）")
                    expect(side("auto-review")).to_be_disabled()
                    expect(side("board")).to_be_disabled()
                    expect(side("zone-net")).to_be_disabled()
                    with page.expect_download() as blank_saved:
                        side("save").click()
                    blank_doc = json.loads(Path(blank_saved.value.path()).read_text(encoding="utf8"))
                    assert blank_doc["evidence"] == mixed["evidence"]
                    assert all(not blank_doc["project"][key] for key in ("components","nets","routes"))
                    assert not any(key in blank_doc["project"] for key in ("zones","silkscreen","silkLabels"))
                    # Begin with an empty reference library and import a
                    # synthetic exact document through the new file control.
                    empty_doc = {**blank_doc, "evidence":[]}
                    side("load").set_input_files({"name":"empty.json","mimeType":"application/json",
                                                  "buffer":json.dumps(empty_doc).encode("utf8")})
                    expect(side("status")).to_contain_text("単一実装または空の編集下書き（製造出力不可）")
                    expect(side("new-part").locator("option").filter(has_text=code)).to_have_count(0)
                    reference = page.evaluate("""async code=>{
                      const part=(await (await fetch('catalog.json')).json()).parts.find(p=>p.lcsc===code);
                      return {format:'pcbwb-exact-footprint-reference',version:1,units:'mm',lcsc:code,
                        manufacturerPart:part.manufacturerPart,package:part.package,
                        source:'https://example.invalid/smd',drawing:'Synthetic fixture',datum:'Top view',
                        pads:[{pin:'1',x:0,y:-1.27,width:1,height:.8,shape:'rect',rotation:0},
                              {pin:'2',x:0,y:1.27,width:1,height:.8,shape:'rect',rotation:0}]};
                    }""",code)
                    # Offline template: same identity and numbered pads, no inferred geometry.
                    side("reference-choice").select_option(code)
                    with page.expect_download() as template_dl:
                        side("reference-template").click()
                    template = json.loads(Path(template_dl.value.path()).read_text(encoding="utf8"))
                    assert template["lcsc"] == code and template["manufacturerPart"] == reference["manufacturerPart"]
                    assert template["source"] == "" and template["datum"] == ""
                    assert [p["pin"] for p in template["pads"]] == ["1","2"]
                    assert all(p["x"] is None and p["width"] is None and p["rotation"] is None for p in template["pads"])
                    side("reference-file").set_input_files({"name":"incomplete.json","mimeType":"application/json",
                                                          "buffer":json.dumps(template).encode("utf8")})
                    side("reference-import").click()
                    expect(side("status")).to_contain_text("独立資料追加拒否")
                    # Mock discovery only; existing manufacturing HTTP and KiCad remain real.
                    search_pattern = "https://jlcsearch.tscircuit.com/api/search**"
                    search_data = {"components":[
                        {"lcsc":code,"mfr":reference["manufacturerPart"],"package":reference["package"],"stock":0},
                        {"lcsc":99,"mfr":"synthetic unknown","package":"SOT-23"},
                        {"lcsc":5423,"mfr":"wrong identity","package":"SOIC-8"}]}
                    page.route(search_pattern, lambda route: route.fulfill(json=search_data,
                               headers={"Access-Control-Allow-Origin":"*"}))
                    if not side("live-query").is_visible():
                        side("live-query").locator("xpath=ancestor::details[1]").locator("summary").click()
                    side("part-query").fill("not-a-real-part")
                    expect(side("new-part").locator("option")).to_have_count(0)
                    expect(side("add-part")).to_be_disabled()
                    side("part-query").fill("C158012")
                    expect(side("new-part")).to_have_value("C158012")
                    side("live-query").fill("fixture discovery")
                    side("live-submit").click()
                    expect(side("live-status")).to_contain_text("3 件")
                    expect(side("live-results")).to_contain_text("現在配置不可")
                    expect(side("live-results")).to_contain_text("型番・パッケージ要確認")
                    expect(side("live-results").get_by_role("button",name="登録部品を選択")).to_have_count(0)
                    matched_row = side("live-results").locator("tr").filter(has_text=code)
                    with page.expect_download() as matched_template:
                        matched_row.get_by_role("button",name="形状調査用JSONひな形").click()
                    assert json.loads(Path(matched_template.value.path()).read_text(encoding="utf8")) == template
                    review_row = side("live-results").locator("tr").filter(has_text="C99")
                    with page.expect_download() as discovery_review:
                        review_row.get_by_role("button",name="確認依頼JSON").click()
                    review_data = json.loads(Path(discovery_review.value.path()).read_text(encoding="utf8"))
                    assert review_data["candidate"]["lcsc"] == "C99" and review_data["query"] == "fixture discovery"
                    assert review_data["orderReady"] is False and "stock" not in review_data["candidate"]
                    with page.expect_download() as searched:
                        side("save").click()
                    assert json.loads(Path(searched.value.path()).read_text(encoding="utf8")) == empty_doc
                    for expected in ("独立参考形状 1 件","独立資料追加拒否"):
                        side("reference-file").set_input_files({"name":"reference.json","mimeType":"application/json",
                                                              "buffer":json.dumps(reference).encode("utf8")})
                        side("reference-import").click()
                        expect(side("status")).to_contain_text(expected)
                    expect(side("auto-review")).to_be_disabled()
                    expect(side("zone-net")).to_be_disabled()
                    with page.expect_download() as reserved:
                        side("save").click()
                    reserved_doc = json.loads(Path(reserved.value.path()).read_text(encoding="utf8"))
                    expect(side("reference-choice").locator("option[value='"+code+"']")).to_have_count(0)
                    assert reserved_doc["evidence"] == mixed["evidence"]
                    assert reserved_doc["project"] == empty_doc["project"]
                    side("reference-unused").select_option(code)
                    side("reference-remove").click()
                    expect(side("status")).to_contain_text("未使用資料 "+code+" を解除")
                    expect(side("reference-remove")).to_be_disabled()
                    with page.expect_download() as pruned:
                        side("save").click()
                    assert json.loads(Path(pruned.value.path()).read_text(encoding="utf8")) == empty_doc
                    expect(side("reference-choice").locator("option[value='"+code+"']")).to_have_count(1)
                    side("reference-file").set_input_files({"name":"reference.json","mimeType":"application/json",
                                                          "buffer":json.dumps(reference).encode("utf8")})
                    side("reference-import").click()
                    expect(side("status")).to_contain_text("独立参考形状 1 件")
                    expect(side("live-results").locator("tr")).to_have_count(0)
                    side("live-query").fill(code)
                    side("live-submit").click()
                    expect(side("live-status")).to_contain_text("1 件")
                    side("live-results").get_by_role("button",name="登録部品を選択").click()
                    expect(side("new-part")).to_have_value(code)
                    expect(side("add-part")).to_be_enabled()
                    with page.expect_download() as selected:
                        side("save").click()
                    assert json.loads(Path(selected.value.path()).read_text(encoding="utf8")) == reserved_doc
                    page.unroute(search_pattern)
                    page.route(search_pattern, lambda route: route.fulfill(status=503,
                               headers={"Access-Control-Allow-Origin":"*"}))
                    side("live-submit").click()
                    expect(side("live-status")).to_contain_text("HTTP 503")
                    expect(side("live-submit")).to_be_enabled()
                    page.unroute(search_pattern)
                    side("part-query").fill("")
                    choices = [("C158012","-7","top"),(code,"7","bottom")]
                    if rotation == 180:
                        choices.reverse()
                    for index, (lcsc, x, face) in enumerate(choices):
                        side("new-part").select_option(lcsc)
                        side("new-x").fill(x)
                        side("new-y").fill("0")
                        side("new-face").select_option(face)
                        side("add-part").click()
                        if index == 0:
                            expect(side("status")).to_contain_text("単一実装または空の編集下書き（製造出力不可）")
                            expect(side("auto-review")).to_be_disabled()
                            expect(side("board")).to_be_disabled()
                            expect(side("sketch")).to_be_enabled()
                            expect(side("add")).to_be_enabled()
                    expect(side("zone-net")).to_be_enabled()
                    side("ref").select_option(ref)
                    side("angle").select_option(str(rotation))
                    side("face").select_option("bottom")
                    side("place").click()
                    def pin_value(ref, pin):
                        return json.dumps({"ref":ref,"pin":pin},separators=(",",":"))
                    side("net-from").select_option(pin_value("J1","1"))
                    side("net-to").select_option(pin_value(ref,"1"))
                    side("net-connect").click()
                    expect(side("status")).to_contain_text("1 未配線リンク")
                    expect(side("auto-review")).to_be_disabled()
                    side("net-new-name").fill("SIGNAL")
                    side("net-rename").click()
                    side("from").select_option(pin_value("J1","1"))
                    side("to").select_option(pin_value(ref,"1"))
                    side("start-layer").select_option(inner)
                    side("width").fill("0.25")
                    side("waypoints").fill(json.dumps(mixed["project"]["routes"][0]["waypoints"]))
                    side("add").click()
                    expect(side("status")).to_contain_text("0 未配線リンク")
                    expect(side("auto-review")).to_be_enabled()
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before_side
                    side("board-width").fill("44")
                    side("board-height").fill("34")
                    side("board-settings").click()
                    side("route").select_option("T1")
                    side("width").fill("0.3")
                    side("update").click()
                    with page.expect_download() as saved:
                        side("save").click()
                    committed = json.loads(Path(saved.value.path()).read_text(encoding="utf8"))
                    assert committed["project"]["board"]["width"] == 44
                    assert committed["project"]["routes"][0]["width"] == .3
                    assert committed["evidence"] == mixed["evidence"]
                    # Unfilled outlines are editable only in the mixed working
                    # copy. No nominal board/hosted manufacturing can escape.
                    expect(side("zone-net")).to_be_enabled()
                    side("zone-net").select_option("SIGNAL")
                    side("zone-layer").select_option(inner)
                    for axis, value in (("xMin","-4"),("yMin","-4"),("xMax","4"),("yMax","4")):
                        side("zone-"+axis).fill(value)
                    side("zone-add").click()
                    expect(side("zone-status")).to_contain_text("1 / 16")
                    expect(side("board")).to_be_disabled()
                    expect(side("plots")).to_be_disabled()
                    expect(side("parts-plots")).to_be_disabled()
                    expect(side("assembly-template")).to_be_disabled()
                    expect(side("sketch")).to_be_enabled()
                    expect(side("drag")).to_be_enabled()
                    outline = side("preview").locator("[data-side-zone='Z1']")
                    expect(outline).to_have_attribute("data-layer",inner)
                    expect(outline).to_have_attribute("fill","none")
                    side("view").select_option("top")
                    expect(outline).to_have_count(0)
                    side("view").select_option(inner)
                    expect(outline).to_have_count(1)
                    side("view").select_option("all")
                    side("zone-id").select_option("Z1")
                    side("zone-clearance").fill("0.25")
                    side("zone-update").click()
                    with page.expect_download() as zoned_save:
                        side("save").click()
                    zoned = json.loads(Path(zoned_save.value.path()).read_text(encoding="utf8"))
                    assert zoned["project"]["zones"] == [{"id":"Z1","net":"SIGNAL","layer":inner,"clearance":.25,
                        "bounds":{"xMin":-4,"yMin":-4,"xMax":4,"yMax":4}}]
                    assert {k:v for k,v in zoned["project"].items() if k!="zones"} == committed["project"]
                    assert zoned["evidence"] == committed["evidence"]
                    # Actual authenticated HTTP + KiCad fill and browser contour rendering.
                    endpoint = origin + "/api/common-mixed-four-layer-zone-preview"
                    expect(side("fill-run")).to_be_enabled()
                    with page.expect_response(lambda response: response.url == endpoint and
                                              response.request.method == "POST", timeout=245000) as fill_event:
                        side("fill-run").click()
                    fill_response = fill_event.value
                    assert fill_response.ok
                    assert json.loads(fill_response.request.post_data_buffer) == {"document":zoned,"localEvidence":False}
                    expect(side("fill-status")).to_contain_text("1 件の充填形状", timeout=245000)
                    filled = side("preview").locator("[data-side-filled-zone='Z1']")
                    expect(filled).to_have_count(1)
                    expect(filled).to_have_attribute("data-layer",inner)
                    assert filled.get_attribute("d").startswith("M")
                    expect(side("plots")).to_be_disabled()
                    expect(side("board")).to_be_disabled()
                    side("view").select_option("top")
                    expect(filled).to_have_count(0)
                    side("view").select_option(inner)
                    expect(filled).to_have_count(1)
                    side("view").select_option("all")
                    with page.expect_download() as fill_save:
                        side("save").click()
                    assert json.loads(Path(fill_save.value.path()).read_text(encoding="utf8")) == zoned
                    # Explicit zoned download uses a fresh independent fill, not the preview.
                    expect(side("zone-plots")).to_be_enabled()
                    expect(side("auto-review")).to_be_enabled()
                    expect(side("auto-review-status")).to_contain_text("部品表/配置補正は未対応")
                    with page.expect_download(timeout=390000) as zone_download:
                        side("auto-review").click()
                    assert zone_download.value.suggested_filename == "PCBWB-COMMON-MIXED-FOUR-LAYER-ZONED-DO-NOT-ORDER.zip"
                    expect(side("plots-status")).to_contain_text("銅箔付き混在4層参考ZIP取得")
                    with zipfile.ZipFile(zone_download.value.path()) as archive:
                        manifest = json.loads(archive.read("review-manifest.json"))
                        assert manifest["format"] == "pcbwb-common-mixed-four-layer-zone-fill-review"
                        assert manifest["orderReady"] is False
                        assert len([n for n in archive.namelist() if n.startswith("plots/")]) == 10
                        assert json.loads(archive.read("design.json")) == zoned
                    expect(side("plots")).to_be_disabled()
                    expect(side("assembly-combined")).to_be_disabled()
                    # Combined mixed artwork uses a separate authenticated route.
                    for face, y in (("top", "10"), ("bottom", "-10")):
                        side("silk-layer").select_option(face)
                        for key, value in (("x1","-3"),("y1",y),("x2","3"),("y2",y),("width","0.2")):
                            side("silk-"+key).fill(value)
                        side("silk-add").click()
                    expect(side("silk-status")).to_contain_text("2 / 500")
                    expect(side("fill-run")).to_be_enabled()
                    expect(side("zone-plots")).to_be_disabled()
                    expect(side("zoned-silk-plots")).to_be_enabled()
                    expect(side("board")).to_be_disabled()
                    expect(side("assembly-combined")).to_be_disabled()
                    expect(filled).to_have_count(0)
                    top_silk = side("preview").locator("[data-side-silk='S1']")
                    bottom_silk = side("preview").locator("[data-side-silk='S2']")
                    side("view").select_option("top")
                    expect(top_silk).to_have_count(1)
                    expect(bottom_silk).to_have_count(0)
                    side("view").select_option("bottom")
                    expect(top_silk).to_have_count(0)
                    expect(bottom_silk).to_have_count(1)
                    side("view").select_option("all")
                    side("silk-id").select_option("S1")
                    side("silk-width").fill("0.25")
                    side("silk-update").click()
                    expect(top_silk).to_have_attribute("stroke-width","0.25")
                    side("silk-width").fill("0.2")
                    side("silk-update").click()
                    with page.expect_download() as silk_save:
                        side("save").click()
                    silk_doc = json.loads(Path(silk_save.value.path()).read_text(encoding="utf8"))
                    assert {k:v for k,v in silk_doc["project"].items() if k!="silkscreen"} == zoned["project"]
                    assert silk_doc["evidence"] == zoned["evidence"]
                    # Text is persisted as an editable label plus exact mirrored strokes.
                    side("label-text").fill("R1")
                    side("label-layer").select_option("bottom")
                    for key, value in (("x","12"),("y","-13"),("height","1.2"),("width","0.15")):
                        side("label-"+key).fill(value)
                    side("label-add").click()
                    expect(side("label-status")).to_contain_text("1 文字")
                    with page.expect_download() as label_save:
                        side("save").click()
                    label_doc = json.loads(Path(label_save.value.path()).read_text(encoding="utf8"))
                    label = label_doc["project"]["silkLabels"][0]
                    assert label["text"] == "R1" and label["layer"] == "bottom"
                    for line in label_doc["project"]["silkscreen"]:
                        if line["id"] in label["lineIds"]:
                            assert line["from"]["x"] <= 12 and line["to"]["x"] <= 12
                            expect(side("silk-id").locator("option[value='"+line["id"]+"']")).to_have_count(0)
                    side("load").set_input_files({"name":"label.json","mimeType":"application/json",
                        "buffer":json.dumps(label_doc).encode("utf8")})
                    expect(side("label-id")).to_have_value("")
                    side("label-id").select_option(label["id"])
                    expect(side("label-text")).to_have_value("R1")
                    side("label-text").fill("GND")
                    side("label-update").click()
                    expect(side("label-text")).to_have_value("GND")
                    side("label-remove").click()
                    expect(side("label-status")).to_contain_text("0 文字")
                    with page.expect_download() as label_removed:
                        side("save").click()
                    assert json.loads(Path(label_removed.value.path()).read_text(encoding="utf8")) == silk_doc
                    side("silk-id").select_option("S1")
                    side("silk-x2").fill("999")
                    side("silk-update").click()
                    expect(side("status")).to_contain_text("変更拒否")
                    side("load").set_input_files({"name":"zoned-silk.json","mimeType":"application/json",
                        "buffer":json.dumps(silk_doc).encode("utf8")})
                    expect(side("silk-id")).to_have_value("")
                    expect(side("fill-run")).to_be_enabled()
                    silk_endpoint = origin + "/api/common-mixed-four-layer-zoned-silk-preview"
                    with page.expect_response(lambda response: response.url == silk_endpoint and
                                              response.request.method == "POST", timeout=245000) as silk_fill_event:
                        side("fill-run").click()
                    silk_fill_response = silk_fill_event.value
                    assert silk_fill_response.ok
                    assert json.loads(silk_fill_response.request.post_data_buffer) == {"document":silk_doc,"localEvidence":False}
                    # Chromium may evict a completed response body from its CDP cache.
                    # The real client checks the exact format and hashes before rendering;
                    # retain the HTTP status, exact request, and accepted-render assertions.
                    expect(side("fill-status")).to_contain_text("1 件の充填形状", timeout=245000)
                    expect(filled).to_have_count(1)
                    expect(top_silk).to_have_count(1)
                    expect(bottom_silk).to_have_count(1)
                    side("view").select_option(inner)
                    expect(filled).to_have_count(1)
                    expect(top_silk).to_have_count(0)
                    expect(bottom_silk).to_have_count(0)
                    side("view").select_option("all")
                    expect(side("zoned-silk-plots")).to_be_enabled()
                    with page.expect_download(timeout=390000) as silk_download:
                        side("zoned-silk-plots").click()
                    assert silk_download.value.suggested_filename == "PCBWB-COMMON-MIXED-FOUR-LAYER-ZONED-SILK-DO-NOT-ORDER.zip"
                    expect(side("plots-status")).to_contain_text("銅箔・両面シルク付き混在4層参考ZIP取得")
                    with zipfile.ZipFile(silk_download.value.path()) as archive:
                        manifest = json.loads(archive.read("review-manifest.json"))
                        assert manifest["format"] == "pcbwb-common-mixed-four-layer-zoned-silk-review"
                        assert manifest["orderReady"] is False
                        assert manifest["silkQualified"] is False
                        assert len(archive.namelist()) == 19
                        assert json.loads(archive.read("design.json")) == silk_doc
                    expect(side("zoned-silk-parts")).to_be_enabled()
                    expect(side("auto-review")).to_be_enabled()
                    expect(side("auto-review-status")).to_contain_text("部品表/配置基準点付き")
                    with page.expect_download(timeout=390000) as silk_parts_download:
                        side("auto-review").click()
                    assert silk_parts_download.value.suggested_filename == "PCBWB-COMMON-MIXED-FOUR-LAYER-ZONED-SILK-PARTS-DO-NOT-ORDER.zip"
                    expect(side("plots-status")).to_contain_text("銅箔・両面シルク・部品表付き混在4層参考ZIP取得")
                    with zipfile.ZipFile(silk_parts_download.value.path()) as archive:
                        from hashlib import sha256
                        manifest = json.loads(archive.read("review-manifest.json"))
                        assert manifest["format"] == "pcbwb-common-mixed-four-layer-zoned-silk-parts-review"
                        assert manifest["orderReady"] is False
                        assert len(archive.namelist()) == 22
                        assert len(manifest["files"]) == 21
                        assert json.loads(archive.read("design.json")) == silk_doc
                        for name, info in manifest["files"].items():
                            raw = archive.read(name)
                            assert len(raw) == info["bytes"]
                            assert sha256(raw).hexdigest() == info["sha256"]
                        audit = json.loads(archive.read("REVIEW_ONLY-anchor-audit.json"))
                        assert {p["side"] for p in audit["placements"]} == {"Top", "Bottom"}
                        assert audit["reviewPartsCount"] == len(silk_doc["project"]["components"])
                        assert all(audit[k] is False for k in ("centroidVerified", "rotationVerified", "assemblyVerified", "orderReady"))
                    expect(side("zoned-silk-correction")).to_be_enabled()
                    expect(side("assembly-fields").locator("input")).to_have_count(5 * audit["reviewPartsCount"])
                    side("zoned-silk-correction").click()
                    expect(side("assembly-status")).to_contain_text("補正値・根拠を全て入力")
                    for key, value in [("offsetXmm","0.25"),("offsetYmm","0.5"),
                                       ("angleOffsetDeg","15"),("datumSource","synthetic test datum"),
                                       ("orientationSource","synthetic test orientation")]:
                        fields = side("assembly-fields").locator(f'input[data-correction="{key}"]')
                        for i in range(fields.count()):
                            fields.nth(i).fill(value)
                    with page.expect_download(timeout=390000) as corrected:
                        side("zoned-silk-correction").click()
                    assert corrected.value.suggested_filename == "PCBWB-COMMON-MIXED-FOUR-LAYER-ZONED-SILK-JLCPCB-TABLES-DO-NOT-ORDER.zip"
                    expect(side("assembly-status")).to_contain_text("補正済みBOM/CPL参考ZIP取得（発注不可）")
                    with zipfile.ZipFile(corrected.value.path()) as archive:
                        corrected_manifest = json.loads(archive.read("review-manifest.json"))
                        assert len(archive.namelist()) == 5
                        assert corrected_manifest["mixedSides"] is True
                        assert corrected_manifest["orderReady"] is False
                        assert corrected_manifest["boardSha256"] == manifest["files"]["reference.kicad_pcb"]["sha256"]
                    expect(side("zoned-combined")).to_be_enabled()
                    with page.expect_download(timeout=390000) as combined:
                        side("zoned-combined").click()
                    assert combined.value.suggested_filename == "PCBWB-COMMON-MIXED-FOUR-LAYER-ZONED-COMBINED-DO-NOT-ORDER.zip"
                    expect(side("assembly-status")).to_contain_text("統合参考ZIP取得（発注不可）")
                    with zipfile.ZipFile(combined.value.path()) as bundle, zipfile.ZipFile(silk_parts_download.value.path()) as original, zipfile.ZipFile(corrected.value.path()) as tables:
                        combined_manifest = json.loads(bundle.read("combined-manifest.json"))
                        assert len(bundle.namelist()) == 28
                        assert combined_manifest["partsBundleSha256"] == sha256(Path(silk_parts_download.value.path()).read_bytes()).hexdigest()
                        assert all(combined_manifest[k] is False for k in ("orderReady", "assemblyVerified", "manufacturingQualified", "freshIndependentDrc", "freshGerberAudit"))
                        for name in original.namelist():
                            assert bundle.read("fabrication/" + name) == original.read(name)
                        for name in ("REVIEW_ONLY-JLCPCB-BOM.csv", "REVIEW_ONLY-JLCPCB-CPL.csv"):
                            assert bundle.read("assembly/" + name) == tables.read(name)
                        for name, info in combined_manifest["files"].items():
                            raw = bundle.read(name)
                            assert len(raw) == info["bytes"] and sha256(raw).hexdigest() == info["sha256"]
                    # Physical edits preserve both artwork and zones but invalidate
                    # all derived fill/assembly data. Reload the saved exact snapshot.
                    expect(side("sketch")).to_be_enabled()
                    expect(side("drag")).to_be_enabled()
                    side("route").select_option(silk_doc["project"]["routes"][0]["id"])
                    side("remove").click()
                    expect(filled).to_have_count(0)
                    expect(top_silk).to_have_count(1)
                    expect(bottom_silk).to_have_count(1)
                    expect(side("zoned-silk-correction")).to_be_disabled()
                    expect(side("zoned-combined")).to_be_disabled()
                    expect(side("auto-review")).to_be_disabled()
                    with page.expect_download() as physical_save:
                        side("save").click()
                    physical_doc = json.loads(Path(physical_save.value.path()).read_text(encoding="utf8"))
                    assert len(physical_doc["project"]["routes"]) == len(silk_doc["project"]["routes"]) - 1
                    assert {k:v for k,v in physical_doc["project"].items() if k!="routes"} == {k:v for k,v in silk_doc["project"].items() if k!="routes"}
                    assert physical_doc["evidence"] == silk_doc["evidence"]
                    side("load").set_input_files({"name":"zoned-silk-restored.json","mimeType":"application/json",
                        "buffer":json.dumps(silk_doc).encode("utf8")})
                    expect(side("fill-run")).to_be_enabled()
                    # Existing component/net controls also operate on the exact
                    # zoned/artwork working copy; no intermediate stripped save.
                    smd_code = next(c["lcsc"] for c in silk_doc["project"]["components"]
                                    if c["pcb"].get("side") == "bottom")
                    side("new-part").select_option(smd_code)
                    side("new-x").fill("12")
                    side("new-y").fill("6")
                    side("new-face").select_option("top")
                    side("add-part").click()
                    with page.expect_download() as logical_save:
                        side("save").click()
                    logical_doc = json.loads(Path(logical_save.value.path()).read_text(encoding="utf8"))
                    assert len(logical_doc["project"]["components"]) == len(silk_doc["project"]["components"]) + 1
                    assert logical_doc["evidence"] == silk_doc["evidence"]
                    for field in ("routes", "zones", "silkscreen", "nets"):
                        assert logical_doc["project"][field] == silk_doc["project"][field]
                    new_ref = logical_doc["project"]["components"][-1]["ref"]
                    side("ref").select_option(new_ref)
                    side("remove-part").click()
                    side("net-name").select_option(silk_doc["project"]["zones"][0]["net"])
                    side("net-new-name").fill("ZONE_RENAMED")
                    side("net-rename").click()
                    with page.expect_download() as rename_save:
                        side("save").click()
                    renamed_doc = json.loads(Path(rename_save.value.path()).read_text(encoding="utf8"))
                    assert renamed_doc["project"]["zones"][0]["net"] == "ZONE_RENAMED"
                    assert renamed_doc["project"]["routes"][0]["net"] == "ZONE_RENAMED"
                    assert renamed_doc["project"]["components"] == silk_doc["project"]["components"]
                    assert renamed_doc["project"]["silkscreen"] == silk_doc["project"]["silkscreen"]
                    side("load").set_input_files({"name":"zoned-silk-logical-restored.json","mimeType":"application/json",
                        "buffer":json.dumps(silk_doc).encode("utf8")})
                    expect(side("fill-run")).to_be_enabled()
                    # Board dimensions remain editable while both artwork and zones exist.
                    side("board-width").fill("48")
                    side("board-height").fill("36")
                    side("board-settings").click()
                    expect(side("board-width")).to_have_value("48")
                    expect(side("zoned-silk-plots")).to_be_enabled()
                    with page.expect_download() as resize_save:
                        side("save").click()
                    resized_doc = json.loads(Path(resize_save.value.path()).read_text(encoding="utf8"))
                    assert resized_doc["project"]["board"] == {"width":48,"height":36,"copperLayerCount":4}
                    assert {k:v for k,v in resized_doc["project"].items() if k!="board"} == {k:v for k,v in silk_doc["project"].items() if k!="board"}
                    assert resized_doc["evidence"] == silk_doc["evidence"]
                    side("board-width").fill("1")
                    side("board-settings").click()
                    expect(side("status")).to_contain_text("変更拒否")
                    with page.expect_download() as invalid_resize:
                        side("save").click()
                    assert json.loads(Path(invalid_resize.value.path()).read_text(encoding="utf8")) == resized_doc
                    side("load").set_input_files({"name":"zoned-silk-resize-restored.json","mimeType":"application/json",
                        "buffer":json.dumps(silk_doc).encode("utf8")})
                    expect(side("board-width")).to_have_value("44")
                    for silk_id in ("S1","S2"):
                        side("silk-id").select_option(silk_id)
                        side("silk-remove").click()
                        expect(filled).to_have_count(0)
                    expect(side("silk-status")).to_contain_text("0 / 500")
                    expect(side("zone-plots")).to_be_enabled()
                    expect(side("zoned-silk-plots")).to_be_disabled()
                    expect(side("zoned-silk-parts")).to_be_disabled()
                    expect(side("zoned-silk-correction")).to_be_disabled()
                    expect(side("zoned-combined")).to_be_disabled()
                    expect(side("assembly-fields").locator("input")).to_have_count(0)
                    with page.expect_download() as silk_removed:
                        side("save").click()
                    assert json.loads(Path(silk_removed.value.path()).read_text(encoding="utf8")) == zoned
                    # Loading the saved artwork deliberately clears zone selection.
                    # Re-select before editing, as a user must after any replacement.
                    expect(side("zone-id")).to_have_value("")
                    expect(side("zone-update")).to_be_disabled()
                    side("zone-id").select_option("Z1")
                    expect(side("zone-update")).to_be_enabled()
                    # The earlier fill was cleared by the artwork edits/reload.
                    # Obtain a new real fill so the zone-edit invalidation test is non-vacuous.
                    expect(side("fill-run")).to_be_enabled()
                    with page.expect_response(lambda response: response.url == endpoint and
                                              response.request.method == "POST", timeout=245000) as refill_event:
                        side("fill-run").click()
                    assert refill_event.value.ok
                    assert json.loads(refill_event.value.request.post_data_buffer) == {"document":zoned,"localEvidence":False}
                    expect(side("fill-status")).to_contain_text("1 件の充填形状", timeout=245000)
                    expect(filled).to_have_count(1)
                    side("zone-clearance").fill("0.26")
                    side("zone-update").click()
                    expect(side("zone-clearance")).to_have_value("0.26")
                    expect(filled).to_have_count(0)
                    expect(side("fill-status")).to_contain_text("充填未実行")
                    side("zone-clearance").fill("0.25")
                    side("zone-update").click()
                    expect(side("fill-clear")).to_be_disabled()
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before_side
                    side("zone-xMax").fill("999")
                    side("zone-update").click()
                    expect(side("status")).to_contain_text("変更拒否")
                    side("board-width").fill("1")
                    side("board-settings").click()
                    expect(side("status")).to_contain_text("変更拒否")
                    with page.expect_download() as rejected_save:
                        side("save").click()
                    assert json.loads(Path(rejected_save.value.path()).read_text(encoding="utf8")) == zoned
                    side("load").set_input_files({"name":"zoned.json","mimeType":"application/json",
                        "buffer":json.dumps(zoned).encode("utf8")})
                    expect(side("zone-status")).to_contain_text("1 / 16")
                    # Wait for the successful reload rather than a stale count.
                    expect(side("board-width")).to_have_value("44")
                    side("zone-id").select_option("Z1")
                    side("zone-remove").click()
                    expect(side("zone-status")).to_contain_text("0 / 16")
                    expect(outline).to_have_count(0)
                    expect(side("sketch")).to_be_enabled()
                    with page.expect_download() as restored_save:
                        side("save").click()
                    assert json.loads(Path(restored_save.value.path()).read_text(encoding="utf8")) == committed
                    expect(side("assembly-template")).to_be_enabled()
                    expect(side("assembly-submit")).to_be_disabled()
                    expect(side("assembly-combined")).to_be_disabled()
                    expect(side("plots-cancel")).to_be_disabled()
                    with page.expect_download(timeout=390000) as downloaded:
                        side("plots").click()
                    result = downloaded.value
                    assert result.suggested_filename == "PCBWB-COMMON-MIXED-FOUR-LAYER-DO-NOT-ORDER.zip"
                    expect(side("plots-status")).to_contain_text("混在4層参考ZIP取得（発注不可）")
                    expect(side("plots-cancel")).to_be_disabled()
                    with zipfile.ZipFile(result.path()) as archive:
                        assert archive.testzip() is None and len(archive.namelist()) == 16
                        manifest = json.loads(archive.read("review-manifest.json"))
                        assert manifest["format"] == "pcbwb-common-mixed-four-layer-fabrication-review"
                        assert manifest["orderReady"] is False and manifest["manufacturingQualified"] is False
                        assert json.loads(archive.read("design.json")) == committed
                        assert set(archive.namelist()) == set(manifest["files"]) | {"review-manifest.json"}
                        assert manifest["drc"]["errors"] == manifest["drc"]["unconnected"] == 0
                        assert manifest["drill"]["platedComponentHoles"] == 2
                        assert manifest["drill"]["platedViaHoles"] == 1
                        assert manifest["netAudit"]["serializedNetAssignmentsVerified"] is True
                        assert manifest["gerber"]["backPasteGeometry"]["padFlashes"] == 2
                        assert set(manifest["gerber"]["layers"]) == {"F.Cu","In1.Cu","In2.Cu","B.Cu"}
                        for name, identity in manifest["files"].items():
                            payload = archive.read(name)
                            assert len(payload) == identity["bytes"]
                            assert hashlib.sha256(payload).hexdigest() == identity["sha256"]
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before_side
                    print("Live Chromium mixed four-layer review ZIP verified:", ref, flush=True)
                    # Actual browser action against the authenticated KiCad service.
                    from copy import deepcopy
                    from scripts.manufacturing_server import (
                        COMMON_MIXED_FOUR_PARTS_FILENAME, validate_mixed_parts_delivery, Rejected)
                    expect(side("parts-plots")).to_be_enabled()
                    expect(side("auto-review")).to_be_enabled()
                    expect(side("auto-review-status")).to_contain_text("部品表/配置基準点付き")
                    with page.expect_download(timeout=390000) as downloaded:
                        side("auto-review").click()
                    parts_result = downloaded.value
                    assert parts_result.suggested_filename == COMMON_MIXED_FOUR_PARTS_FILENAME
                    expect(side("plots-status")).to_contain_text("参考部品 2 件")
                    expect(side("plots-cancel")).to_be_disabled()
                    with zipfile.ZipFile(parts_result.path()) as archive:
                        assert archive.testzip() is None and len(archive.namelist()) == 19
                        manifest = json.loads(archive.read("review-manifest.json"))
                        assert manifest["orderReady"] is False and manifest["manufacturingQualified"] is False
                        assert set(archive.namelist()) == set(manifest["files"]) | {"review-manifest.json"}
                        payload = {name:archive.read(name) for name in manifest["files"]}
                        assert json.loads(payload["design.json"]) == committed
                        for name, identity in manifest["files"].items():
                            assert len(payload[name]) == identity["bytes"]
                            assert hashlib.sha256(payload[name]).hexdigest() == identity["sha256"]
                        review = manifest["assemblyReview"]
                        assert review["count"] == len(committed["project"]["components"])
                        assert all(review[k] is False for k in ("centroidVerified","rotationVerified","assemblyVerified","orderReady"))
                        anchor = json.loads(payload["REVIEW_ONLY-anchor-audit.json"])
                        assert {p["ref"]:p["side"] for p in anchor["placements"]} == {"J1":"Top",ref:"Bottom"}
                        validate_mixed_parts_delivery(manifest,payload,allow_mixed_sides=True)
                        def reject_parts(m,p,**options):
                            try:
                                validate_mixed_parts_delivery(m,p,**options)
                            except Rejected:
                                return
                            raise AssertionError("Invalid mixed parts identity accepted")
                        reject_parts(manifest,payload)
                        changed = deepcopy(anchor)
                        next(p for p in changed["placements"] if p["ref"] == ref)["side"] = "Top"
                        reject_parts(manifest,{**payload,"REVIEW_ONLY-anchor-audit.json":json.dumps(changed).encode()},allow_mixed_sides=True)
                        changed = deepcopy(manifest)
                        changed["assemblyReview"]["centroidVerified"] = True
                        reject_parts(changed,payload,allow_mixed_sides=True)
                        # Re-hash a tampered archive so the browser must reject the
                        # semantic side/approval mismatch, not just a stale digest.
                        import base64
                        import io
                        def altered_parts_zip(change):
                            m = deepcopy(manifest)
                            files = dict(payload)
                            change(m, files)
                            for name, data in files.items():
                                m["files"][name] = {"bytes":len(data),"sha256":hashlib.sha256(data).hexdigest()}
                            buffer = io.BytesIO()
                            with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as out:
                                for name, data in files.items():
                                    out.writestr(name, data)
                                out.writestr("review-manifest.json", json.dumps(m).encode())
                            return buffer.getvalue()
                        def wrong_side(m, files):
                            changed = deepcopy(anchor)
                            next(p for p in changed["placements"] if p["ref"] == ref)["side"] = "Top"
                            files["REVIEW_ONLY-anchor-audit.json"] = json.dumps(changed).encode()
                        def promoted(m, files):
                            m["assemblyReview"]["centroidVerified"] = True
                        def browser_check(data, parts):
                            return page.evaluate("""async ([encoded,doc,parts])=>{
                              const {hostedCommonMixedFourPlotSummary}=await import('./browser-independent-review-project.js');
                              const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
                              const source=new TextEncoder().encode(JSON.stringify({document:doc,localEvidence:false}));
                              const catalog=await (await fetch('catalog.json')).json();
                              try {
                                const s=await hostedCommonMixedFourPlotSummary(bytes,source,catalog,{partsReview:parts});
                                return {accepted:true,partsCount:s.partsCount??null};
                              } catch { return {accepted:false}; }
                            }""",[base64.b64encode(data).decode(),committed,parts])
                        genuine = Path(parts_result.path()).read_bytes()
                        assert browser_check(genuine,True) == {"accepted":True,"partsCount":2}
                        assert browser_check(genuine,False) == {"accepted":False}
                        assert browser_check(Path(result.path()).read_bytes(),True) == {"accepted":False}
                        assert browser_check(altered_parts_zip(wrong_side),True) == {"accepted":False}
                        assert browser_check(altered_parts_zip(promoted),True) == {"accepted":False}
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before_side
                    print("Live Chromium mixed four-layer parts and anchor review verified:", ref, flush=True)
                    # Complete the actual new browser workflow for both mount families.
                    # These offsets and references are synthetic, not part qualification.
                    side("assembly-template").click()
                    expect(side("assembly-status")).to_contain_text("2 部品の補正根拠", timeout=390000)
                    expect(side("assembly-fields").locator("fieldset")).to_have_count(2)
                    expect(side("assembly-fields").locator("input")).to_have_count(10)
                    expect(side("assembly-submit")).to_be_disabled()
                    expect(side("assembly-combined")).to_be_enabled()
                    side("assembly-combined").click()
                    expect(side("assembly-status")).to_contain_text("補正値・根拠を全て入力")
                    for key, value in (("offsetXmm","0.3"),("offsetYmm","0.2"),
                                       ("angleOffsetDeg","15"),("datumSource","synthetic fixture offset only"),
                                       ("orientationSource","synthetic fixture angle only")):
                        fields = side("assembly-fields").locator(f'input[data-correction="{key}"]')
                        expect(fields).to_have_count(2)
                        for field in fields.all():
                            field.fill(value)
                    with page.expect_download(timeout=390000) as downloaded:
                        side("assembly-combined").click()
                    expect(side("assembly-status")).to_contain_text("2 部品・Gerber 9 層の統合参考ZIP取得（発注不可）")
                    assert downloaded.value.suggested_filename == "PCBWB-COMMON-MIXED-FOUR-LAYER-ASSEMBLY-DO-NOT-ORDER.zip"
                    import csv
                    with zipfile.ZipFile(downloaded.value.path()) as archive:
                        assert archive.testzip() is None and len(archive.namelist()) == 24
                        request = json.loads(archive.read("source-request.json"))
                        assert request["document"] == committed and request["localEvidence"] is False
                        assert json.loads(archive.read("design.json")) == committed
                        for row in request["corrections"]["placements"]:
                            assert (row["offsetXmm"],row["offsetYmm"],row["angleOffsetDeg"]) == (.3,.2,15)
                            assert row["datumSource"] == "synthetic fixture offset only"
                            assert row["orientationSource"] == "synthetic fixture angle only"
                        m = json.loads(archive.read("review-manifest.json"))
                        a = json.loads(archive.read("assembly-preview/preview-manifest.json"))
                        assert m["drc"]["errors"] == m["drc"]["unconnected"] == 0
                        assert m["orderReady"] is False and m["manufacturingQualified"] is False
                        for flag in ("orderReady","assemblyVerified","centroidVerified","rotationVerified",
                                     "sourceAuthenticated","stockVerified","factoryOriginVerified","partIdentityVerified"):
                            assert a[flag] is False
                        assert set(archive.namelist()) == (set(m["files"]) | {"review-manifest.json","source-request.json",
                            "assembly-preview/preview-manifest.json"} | {"assembly-preview/"+n for n in a["files"]})
                        for name, identity in m["files"].items():
                            data = archive.read(name)
                            assert len(data) == identity["bytes"]
                            assert hashlib.sha256(data).hexdigest() == identity["sha256"]
                        for name, digest in a["files"].items():
                            assert hashlib.sha256(archive.read("assembly-preview/"+name)).hexdigest() == digest
                        for field, name in (("boardSha256","reference.kicad_pcb"),("catalogSha256","catalog.json"),
                                            ("commonDocumentSha256","design.json"),
                                            ("outlineSha256","plots/"+m["gerber"]["outlineIdentity"]["file"])):
                            assert a[field] == hashlib.sha256(archive.read(name)).hexdigest()
                        rows = {}
                        for kind in ("BOM","CPL"):
                            rows[kind] = list(csv.DictReader(io.StringIO(archive.read(
                                "assembly-preview/REVIEW_ONLY-JLCPCB-"+kind+".csv").decode("utf8"))))
                            assert {row["Designator"] for row in rows[kind]} == {"J1",ref}
                            assert len(rows[kind]) == 2
                        assert {row["Designator"]:row["Layer"] for row in rows["CPL"]} == {"J1":"Top",ref:"Bottom"}
                        report = json.loads(archive.read("assembly-preview/corrections-review.json"))
                        by_ref = {row["ref"]:row for row in report["placements"]}
                        for row in rows["CPL"]:
                            p = by_ref[row["Designator"]]
                            assert float(row["Mid X"]) == p["candidateXmm"]
                            assert float(row["Mid Y"]) == p["candidateYmm"]
                            assert float(row["Rotation"]) == p["candidateRotationDeg"]
                    # A physical board edit must invalidate the correction snapshot.
                    side("board-width").fill("46")
                    side("board-settings").click()
                    expect(side("assembly-fields").locator("input")).to_have_count(0)
                    expect(side("assembly-combined")).to_be_disabled()
                    expect(side("assembly-submit")).to_be_disabled()
                    expect(side("assembly-template")).to_be_enabled()
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before_side
                    print("Live Chromium mixed four-layer combined assembly ZIP verified:", ref, flush=True)

                # Graphical through-via commit -> authenticated combined artwork ZIP ->
                # independent KiCad DRC, Gerber and Excellon audit. Two mount families.
                artwork = page.locator("#common-silk-panel")
                if not artwork.evaluate("(el)=>el.open"):
                    artwork.locator(":scope > summary").click()
                def control(name):
                    return page.locator("#common-silk-" + name)
                def save_artwork(real_download=False):
                    # Repeated state assertions inspect the exact Blob emitted by the
                    # real save handler, without exhausting the browser download path.
                    # Keep actual Playwright file downloads at both fixture boundaries.
                    button = control("save")
                    expect(button).to_be_enabled()
                    if real_download:
                        with page.expect_download() as event:
                            button.click()
                        assert event.value.suggested_filename == "DO_NOT_ORDER-common-silk.json"
                        return json.loads(Path(event.value.path()).read_text(encoding="utf8"))
                    raw = button.evaluate("""button=>{
                        const create=URL.createObjectURL;
                        const blobs=new Map(), hits=[];
                        const intercept=e=>{
                            const a=e.target;
                            if(!(a instanceof HTMLAnchorElement)||a.download!=="DO_NOT_ORDER-common-silk.json")return;
                            e.preventDefault();
                            hits.push(blobs.get(a.href));
                        };
                        URL.createObjectURL=function(blob){const url=create.call(URL,blob);blobs.set(url,blob);return url;};
                        document.addEventListener("click",intercept,true);
                        try{button.click();}finally{
                            document.removeEventListener("click",intercept,true);
                            URL.createObjectURL=create;
                        }
                        if(hits.length!==1||!(hits[0] instanceof Blob))throw Error("Expected one artwork JSON Blob");
                        return hits[0].text();
                    }""")
                    return json.loads(raw)
                for four, fixture_name in ((False, "local-smd.json"), (True, "local-mixed.json")):
                    source = json.loads((fixture_dir / fixture_name).read_text(encoding="utf8"))
                    if four:
                        page.locator("#mixed-load").set_input_files(fixture_dir / fixture_name)
                        expect(page.locator("#mixed-status")).to_contain_text("未配線リンク 0")
                        page.locator("#common-four-copy").click()
                        source = json.loads(four_json.input_value())
                    assert source["project"]["schemaVersion"] == (4 if four else 3)
                    source["project"]["silkscreen"] = [
                        {"id":"S1","layer":"bottom","width":.2,"from":{"x":10,"y":-8},"to":{"x":13,"y":-8}},
                        {"id":"S2","layer":"top","width":.2,"from":{"x":-13,"y":8},"to":{"x":-10,"y":8}}]
                    # Actual hosted external edit, then carry that exact candidate through
                    # the existing graphical via and independent fabrication workflow.
                    control("load").set_input_files(dict(name="external-base.json",mimeType="application/json",
                                                         buffer=json.dumps(source).encode()))
                    expect(control("status")).to_contain_text("共通"+("4" if four else "2")+"層")
                    source = save_artwork(real_download=True)
                    snapshot = page.evaluate("(d)=>JSON.stringify(d)", source)
                    digest = hashlib.sha256(snapshot.encode("utf8")).hexdigest()
                    edit = {"type":"update-silk-line","id":"S2","layer":"top","width":.2,
                            "from":{"x":-12.5,"y":8},"to":{"x":-10,"y":8}}
                    envelope = {"document":source,"localEvidence":True,
                                "patch":{"version":1,"baseSha256":digest,"edits":[edit]}}
                    def external_edit(body):
                        return page.evaluate("""async body=>{
                            const raw=JSON.stringify(body);
                            const res=await fetch('/api/common-artwork-edit',{
                                method:'POST',credentials:'same-origin',
                                headers:{'Content-Type':'application/json'},body:raw});
                            return {status:res.status,raw,payload:await res.json()};
                        }""", body)
                    for bad in (
                        {**envelope,"localEvidence":False},
                        {**envelope,"patch":{**envelope["patch"],"baseSha256":"0"*64}},
                        {**envelope,"patch":{**envelope["patch"],"edits":[edit,{"type":"remove-route","id":"missing"}]}}
                    ):
                        failed = external_edit(bad)
                        assert failed["status"] == 422 and "documentJson" not in failed["payload"]
                    response = external_edit(envelope)
                    assert response["status"] == 200, response["payload"]
                    candidate = response["payload"]
                    assert candidate["sourceSha256"] == hashlib.sha256(response["raw"].encode("utf8")).hexdigest()
                    assert candidate["baseSha256"] == digest
                    assert candidate["resultSha256"] == hashlib.sha256(candidate["documentJson"].encode("utf8")).hexdigest()
                    assert candidate["orderReady"] is False and candidate["independentDrcExecuted"] is False
                    assert candidate["localEvidence"] is True
                    assert page.evaluate("(d)=>JSON.stringify(d)", source) == snapshot
                    expected_edit = json.loads(snapshot)
                    expected_edit["project"]["silkscreen"][1]["from"]["x"] = -12.5
                    source = json.loads(candidate["documentJson"])
                    assert source == expected_edit
                    bundle = {"requestJson":response["raw"],"response":candidate}
                    def stage_external(value):
                        control("external-load").set_input_files(dict(name="external-candidate.json",
                            mimeType="application/json",buffer=json.dumps(value).encode()))
                    for bad in (
                        {**bundle,"response":{**candidate,"orderReady":True}},
                        {**bundle,"response":{**candidate,"sourceSha256":"0"*64}},
                        {**bundle,"response":{**candidate,"resultSha256":"0"*64}},
                    ):
                        stage_external(bad)
                        expect(control("external-status")).to_contain_text("外部候補拒否")
                        expect(control("external-adopt")).to_be_disabled()
                        assert save_artwork() == json.loads(snapshot)
                    # Rehash a different but valid design: the local replay must still reject it.
                    forged = {**candidate,"documentJson":snapshot,"resultSha256":digest}
                    stage_external({**bundle,"response":forged})
                    expect(control("external-status")).to_contain_text("ローカル再実行と候補が一致しません")
                    stage_external(bundle)
                    expect(control("external-adopt")).to_be_enabled()
                    assert json.loads(control("external-edits").input_value()) == [edit]
                    assert save_artwork() == json.loads(snapshot)
                    control("external-cancel").click()
                    expect(control("external-adopt")).to_be_disabled()
                    stage_external(bundle)
                    expect(control("external-adopt")).to_be_enabled()
                    control("external-adopt").click()
                    expect(control("external-status")).to_contain_text("外部候補採用済み")
                    assert save_artwork() == source
                    control("undo").click()
                    assert save_artwork() == json.loads(snapshot)
                    stage_external(bundle)
                    expect(control("external-adopt")).to_be_enabled()
                    control("redo").click()
                    expect(control("external-adopt")).to_be_disabled()
                    stage_external(bundle)
                    expect(control("external-status")).to_contain_text("編集元が一致しません")
                    assert save_artwork() == source
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before
                    print("Live authenticated external artwork adoption verified:", fixture_name, flush=True)
                    before = save_artwork()
                    assert before == source
                    route_model = before["project"]["routes"][0]
                    assert route_model["layer"] == "top" and route_model["waypoints"] == []
                    control("view").select_option("all")
                    graph = control("preview")
                    def pad_y(pin):
                        key = json.dumps({"ref":pin["ref"],"pin":pin["pin"]},separators=(",",":"))
                        return graph.locator("[data-common-silk-pad]").evaluate_all("""(pads,key)=>{
                            const p=pads.find(e=>e.getAttribute('data-common-silk-pad')===key);
                            if(!p)throw Error('Missing exact pad');
                            const y=p.tagName.toLowerCase()==='circle' ? +p.getAttribute('cy') :
                                +p.getAttribute('y') + +p.getAttribute('height')/2;
                            return Math.round(-y*4)/4;
                        }""",key)
                    points = [(-3,pad_y(route_model["from"])),(3,pad_y(route_model["to"]))]
                    control("route").select_option(route_model["id"])
                    control("graphic-mode").select_option("edit-route")
                    control("via-diameter").fill(".7")
                    control("via-drill").fill(".3")
                    expected_points = []
                    for i,(x,y) in enumerate(points):
                        via = {"diameter":.7,"drill":.3}
                        if four:
                            via["toLayer"] = "inner1" if i==0 else "top"
                            control("via-layer").select_option(via["toLayer"])
                        control("via-next").check()
                        # Real SVG coordinate transformation, dispatch to the board background.
                        client = graph.evaluate("""(svg,p)=>{
                            const q=new DOMPoint(p[0],-p[1]).matrixTransform(svg.getScreenCTM());
                            return {clientX:q.x,clientY:q.y};
                        }""",[x,y])
                        graph.locator("rect").first.dispatch_event("click",client)
                        expected_points.append({"x":x,"y":y,"via":via})
                        assert json.loads(control("route-points").input_value()) == expected_points
                        expect(control("via-next")).not_to_be_checked()
                    expect(graph.locator("[data-common-silk-draft-via]")).to_have_count(2)
                    control("route-check").click()
                    expect(control("route-check-status")).to_contain_text("2 穴")
                    assert save_artwork() == before
                    control("route-submit").click()
                    expect(control("via-rule-status")).to_contain_text("2 穴")
                    expected = json.loads(json.dumps(before))
                    expected["project"]["routes"][0]["waypoints"] = expected_points
                    assert save_artwork() == expected
                    control("undo").click()
                    assert save_artwork() == before
                    control("redo").click()
                    assert save_artwork() == expected
                    # Same-net zone anchored at the first via, and retained artwork.
                    control("zone-select").select_option("")
                    control("zone-net").select_option(route_model["net"])
                    control("zone-layer").select_option("inner1" if four else "bottom")
                    x,y = points[0]
                    for k,v in {"xMin":x-1.2,"xMax":x+1.2,"yMin":y-1.2,"yMax":y+1.2}.items():
                        control("zone-"+k).fill(str(v))
                    control("zone-clearance").fill(".3")
                    control("zone-submit").click()
                    expect(control("status")).to_contain_text("未充填ゾーン 1")
                    committed = save_artwork(real_download=True)
                    assert {**committed,"project":{k:v for k,v in committed["project"].items() if k!="zones"}} == expected
                    with page.expect_download(timeout=390000) as event:
                        control("plots").click()
                    with zipfile.ZipFile(event.value.path()) as archive:
                        assert archive.testzip() is None
                        assert json.loads(archive.read("design.json")) == committed
                        manifest = json.loads(archive.read("review-manifest.json"))
                        assert manifest["copperLayers"] == (4 if four else 2)
                        assert manifest["drc"]["errors"] == manifest["drc"]["unconnected"] == 0
                        assert manifest["gerberVerified"] is True and manifest["orderReady"] is False
                        drill = manifest["plotEvidence"]["drill"]
                        assert drill["platedViaHoles"] == 2
                        assert drill["platedComponentHoles"] == (2 if four else 0)
                        assert hashlib.sha256(archive.read("plots/"+drill["file"])).hexdigest() == drill["sha256"]
                        for name,record in manifest["files"].items():
                            payload = archive.read(name)
                            assert len(payload) == record["bytes"]
                            assert hashlib.sha256(payload).hexdigest() == record["sha256"]
                    assert save_artwork() == committed
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before
                    print("Live Chromium graphical via to combined fabrication verified:",fixture_name,flush=True)
                    # Separate parts ZIP and blank correction input, both bound to
                    # this exact committed design. No guessed correction values.
                    expect(control("correction-template")).to_be_disabled()
                    expect(control("parts")).to_be_enabled()
                    with page.expect_download(timeout=390000) as event:
                        control("parts").click()
                    parts_download = event.value
                    assert parts_download.suggested_filename == (
                        "PCBWB-COMMON-" + ("FOUR" if four else "TWO") +
                        "-LAYER-ZONED-SILK-PARTS-DO-NOT-ORDER.zip")
                    with zipfile.ZipFile(parts_download.path()) as archive:
                        assert archive.testzip() is None
                        assert json.loads(archive.read("design.json")) == committed
                        raw_manifest = archive.read("review-manifest.json")
                        parts_manifest = json.loads(raw_manifest)
                        assert len(archive.namelist()) == (21 if four else 19)
                        assert parts_manifest["orderReady"] is False
                        assert parts_manifest["assemblyReview"]["count"] == len(committed["project"]["components"])
                        assert parts_manifest["drc"]["errors"] == parts_manifest["drc"]["unconnected"] == 0
                    expect(control("correction-template")).to_be_enabled()
                    expect(control("plots-status")).to_contain_text("入力JSON保存可能")
                    with page.expect_download() as event:
                        control("correction-template").click()
                    template_download = event.value
                    assert template_download.suggested_filename == "DO_NOT_ORDER-common-artwork-corrections.json"
                    template = json.loads(Path(template_download.path()).read_text(encoding="utf8"))
                    fresh = json.loads(subprocess.check_output(
                        ["python3", "-m", "scripts.common_artwork_assembly_candidate",
                         str(parts_download.path())], cwd=ROOT, timeout=120))
                    assert template == fresh
                    assert template["reviewManifestSha256"] == hashlib.sha256(raw_manifest).hexdigest()
                    for row in template["placements"]:
                        assert all(row[k] is None for k in (
                            "offsetXmm","offsetYmm","angleOffsetDeg","datumSource","orientationSource"))
                    expect(control("correction-editor")).to_be_visible()
                    dnp = control("correction-rows").locator("[data-variant-dnp]")
                    assert dnp.count() == len(template["placements"]) >= 2
                    control("variant-save").click()
                    expect(control("variant-status")).to_contain_text("保存不可")
                    for checkbox in dnp.all():
                        checkbox.check()
                    control("variant-save").click()
                    expect(control("variant-status")).to_contain_text("保存不可")
                    for checkbox in dnp.all():
                        checkbox.uncheck()
                    dnp.first.check()
                    with page.expect_download() as event:
                        control("variant-save").click()
                    assert event.value.suggested_filename == "DO_NOT_ORDER-common-artwork-variant.json"
                    selection = json.loads(Path(event.value.path()).read_text(encoding="utf8"))
                    assert selection == {
                        "format": "pcbwb-common-artwork-assembly-variant-input", "version": 1,
                        **{key: template[key] for key in ("revisionSha256","boardSha256","reviewManifestSha256")},
                        "excludedRefs": [template["placements"][0]["ref"]]}
                    expect(control("variant-status")).to_contain_text("保存済み")
                    # Local names store intent only; neither the design nor the checked template changes.
                    control("variant-name").fill("Fixture A")
                    control("variant-named-save").click()
                    expect(control("variant-status")).to_contain_text("ブラウザ保存済み")
                    dnp.first.uncheck()
                    dnp.nth(1).check()
                    control("variant-name").fill("Fixture B")
                    control("variant-named-save").click()
                    expect(control("variant-status")).to_contain_text("ブラウザ保存済み")
                    control("variant-name").fill("Fixture A")
                    control("variant-named-save").click()
                    expect(control("variant-status")).to_contain_text("保存不可")
                    control("variant-named-refresh").click()
                    expect(control("variant-named-list").locator("option")).to_have_count(2)
                    with page.expect_download() as archive_event:
                        control("variant-archive-export").click()
                    assert archive_event.value.suggested_filename == "DO_NOT_ORDER-common-named-dnp-archive.json"
                    archive = json.loads(Path(archive_event.value.path()).read_text(encoding="utf8"))
                    assert [entry["name"] for entry in archive["entries"]] == ["Fixture A", "Fixture B"]
                    with page.expect_download() as project_event:
                        control("variant-project-export").click()
                    assert project_event.value.suggested_filename == "DO_NOT_ORDER-common-artwork-project-variants.json"
                    portable_project = json.loads(Path(project_event.value.path()).read_text(encoding="utf8"))
                    assert json.loads(portable_project["documentJson"]) == committed
                    assert json.loads(portable_project["archiveJson"]) == archive
                    assert portable_project["revisionSha256"] == template["revisionSha256"]
                    assert portable_project["boardSha256"] == template["boardSha256"]
                    def load_project_variants(payload):
                        control("variant-project-import").set_input_files(
                            {"name": "portable-project.json", "mimeType": "application/json",
                             "buffer": json.dumps(payload).encode("utf8")})
                    load_project_variants(portable_project)
                    expect(control("variant-status")).to_contain_text("一括読込不可")
                    expect(control("variant-named-list").locator("option")).to_have_count(2)
                    def load_archive(payload):
                        control("variant-archive-import").set_input_files(
                            {"name": "named-dnp.json", "mimeType": "application/json",
                             "buffer": json.dumps(payload).encode("utf8")})
                    load_archive(archive)
                    expect(control("variant-status")).to_contain_text("一括読込不可")
                    expect(control("variant-named-list").locator("option")).to_have_count(2)
                    control("variant-named-list").select_option("Fixture A")
                    control("variant-named-restore").click()
                    expect(dnp.first).to_be_checked()
                    expect(dnp.nth(1)).not_to_be_checked()
                    expect(control("variant-status")).to_contain_text("復元")
                    control("variant-named-delete").click()
                    expect(control("variant-named-list").locator("option")).to_have_count(1)
                    expect(dnp.first).to_be_checked()
                    control("variant-named-list").select_option("Fixture B")
                    control("variant-named-restore").click()
                    expect(dnp.first).not_to_be_checked()
                    expect(dnp.nth(1)).to_be_checked()
                    control("variant-named-delete").click()
                    expect(control("variant-named-list").locator("option")).to_have_count(0)
                    expect(dnp.nth(1)).to_be_checked()
                    foreign_project = json.loads(portable_project["documentJson"])
                    foreign_project["project"]["board"]["width"] += 1
                    load_project_variants({**portable_project, "documentJson": json.dumps(foreign_project)})
                    expect(control("variant-status")).to_contain_text("一括読込不可")
                    expect(control("variant-named-list").locator("option")).to_have_count(0)
                    load_project_variants(portable_project)
                    expect(control("variant-status")).to_contain_text("一括追加済み")
                    expect(control("variant-named-list").locator("option")).to_have_count(2)
                    expect(dnp.nth(1)).to_be_checked()
                    # Retain the existing stand-alone archive success case.
                    for name in ("Fixture A", "Fixture B"):
                        control("variant-named-list").select_option(name)
                        control("variant-named-delete").click()
                    load_archive(archive)
                    expect(control("variant-status")).to_contain_text("一括追加済み")
                    expect(control("variant-named-list").locator("option")).to_have_count(2)
                    expect(dnp.nth(1)).to_be_checked()
                    control("variant-named-list").select_option("Fixture A")
                    control("variant-named-restore").click()
                    expect(dnp.first).to_be_checked()
                    expect(dnp.nth(1)).not_to_be_checked()
                    control("variant-named-delete").click()
                    control("variant-named-list").select_option("Fixture B")
                    control("variant-named-restore").click()
                    control("variant-named-delete").click()
                    expect(control("variant-named-list").locator("option")).to_have_count(0)
                    expect(dnp.nth(1)).to_be_checked()
                    dnp.nth(1).uncheck()
                    def restore_variant(payload):
                        control("variant-load").set_input_files(
                            {"name": "variant.json", "mimeType": "application/json",
                             "buffer": json.dumps(payload).encode("utf8")})
                    restore_variant(selection)
                    expect(control("variant-status")).to_contain_text("読込済み")
                    expect(dnp.first).to_be_checked()
                    dnp.first.uncheck()
                    stale = {**selection, "reviewManifestSha256": "0"*64}
                    if stale["reviewManifestSha256"] == selection["reviewManifestSha256"]:
                        stale["reviewManifestSha256"] = "1"*64
                    restore_variant(stale)
                    expect(control("variant-status")).to_contain_text("読込不可")
                    expect(dnp.first).not_to_be_checked()
                    control("variant-rebind").check()
                    restore_variant(stale)
                    expect(control("variant-status")).to_contain_text("選択のみ引継ぎ")
                    expect(dnp.first).to_be_checked()
                    expect(control("variant-rebind")).not_to_be_checked()
                    for key in ("revisionSha256", "boardSha256"):
                        invalid = {**selection, key: "0"*64}
                        if invalid[key] == selection[key]:
                            invalid[key] = "1"*64
                        control("variant-rebind").check()
                        restore_variant(invalid)
                        expect(control("variant-status")).to_contain_text("読込不可")
                        expect(dnp.first).to_be_checked()
                        control("variant-rebind").uncheck()
                    restore_variant({**selection, "excludedRefs": ["NO_SUCH_PART"]})
                    expect(control("variant-status")).to_contain_text("読込不可")
                    expect(dnp.first).to_be_checked()
                    dnp.first.uncheck()
                    control("correction-complete").click()
                    expect(control("correction-status")).to_contain_text("保存不可")
                    control("correction-review").click()
                    expect(control("correction-status")).to_contain_text("取得不可")
                    # Restore only an exact-snapshot draft; rejected files must not mutate inputs.
                    def restore_correction(payload):
                        control("correction-load").set_input_files(
                            {"name": "correction.json", "mimeType": "application/json",
                             "buffer": json.dumps(payload).encode("utf8")})
                    def correction_field(ref, key):
                        return control("correction-rows").locator(
                            '[data-correction-ref="'+ref+'"] [data-correction-field="'+key+'"]')
                    first = template["placements"][0]["ref"]
                    draft = json.loads(json.dumps(template))
                    draft["placements"][0].update(offsetXmm=0, offsetYmm=-0.25,
                                                   datumSource="Synthetic test datum")
                    draft["placements"].reverse()
                    restore_correction(draft)
                    expect(control("correction-status")).to_contain_text("読込済み")
                    expect(correction_field(first,"offsetXmm")).to_have_value("0")
                    expect(correction_field(first,"offsetYmm")).to_have_value("-0.25")
                    expect(correction_field(first,"angleOffsetDeg")).to_have_value("")
                    with page.expect_download() as event:
                        control("correction-draft").click()
                    roundtrip = json.loads(Path(event.value.path()).read_text(encoding="utf8"))
                    draft["placements"].reverse()
                    assert roundtrip == draft
                    for key in ("reviewManifestSha256","boardSha256","revisionSha256"):
                        invalid = json.loads(json.dumps(template))
                        invalid[key] = "0"*64 if invalid[key] != "0"*64 else "1"*64
                        restore_correction(invalid)
                        expect(control("correction-status")).to_contain_text("読込不可")
                        expect(correction_field(first,"offsetYmm")).to_have_value("-0.25")
                    invalid = json.loads(json.dumps(template))
                    invalid["placements"][0]["manufacturerPart"] += " altered"
                    restore_correction(invalid)
                    expect(control("correction-status")).to_contain_text("部品識別情報")
                    expect(correction_field(first,"offsetYmm")).to_have_value("-0.25")
                    restore_correction(template)
                    expect(control("correction-status")).to_contain_text("読込済み")
                    expect(correction_field(first,"offsetYmm")).to_have_value("")
                    for group in control("correction-rows").locator("[data-correction-ref]").all():
                        for key,value in (("offsetXmm","0"),("offsetYmm","0"),("angleOffsetDeg","0"),
                                          ("datumSource","Synthetic test datum"),("orientationSource","Synthetic test orientation")):
                            group.locator('[data-correction-field="'+key+'"]').fill(value)
                    with page.expect_download() as event:
                        control("correction-complete").click()
                    filled_download = event.value
                    assert filled_download.suggested_filename == "DO_NOT_ORDER-common-artwork-corrections-filled.json"
                    filled = json.loads(Path(filled_download.path()).read_text(encoding="utf8"))
                    expected = json.loads(json.dumps(template))
                    for row in expected["placements"]:
                        row.update(offsetXmm=0, offsetYmm=0, angleOffsetDeg=0,
                                   datumSource="Synthetic test datum", orientationSource="Synthetic test orientation")
                    assert filled == expected
                    restore_correction(template)
                    expect(control("correction-status")).to_contain_text("読込済み")
                    expect(correction_field(first,"offsetXmm")).to_have_value("")
                    restore_correction(filled)
                    expect(control("correction-status")).to_contain_text("読込済み")
                    expect(correction_field(first,"offsetXmm")).to_have_value("0")
                    result = json.loads(subprocess.check_output(
                        ["python3", "-m", "scripts.common_artwork_assembly_candidate", str(parts_download.path()),
                         "--corrections", str(filled_download.path()), "--verify-origin"], cwd=ROOT, timeout=120))
                    assert result["orderReady"] is False and result["freshIndependentPosAudit"] is True
                    with page.expect_download(timeout=240000) as event:
                        control("correction-review").click()
                    tables = event.value
                    assert tables.suggested_filename == "PCBWB-COMMON-JLCPCB-TABLES-DO-NOT-ORDER.zip"
                    with zipfile.ZipFile(tables.path()) as archive:
                        assert archive.testzip() is None
                        report = json.loads(archive.read("correction-review.json"))
                        assert report == result
                        manifest = json.loads(archive.read("review-manifest.json"))
                        assert manifest["orderReady"] is False and manifest["count"] == len(expected["placements"])
                        assert set(archive.namelist()) == {"review-manifest.json", "correction-review.json", "DO_NOT_ORDER.txt", "REVIEW_ONLY-JLCPCB-BOM.csv", "REVIEW_ONLY-JLCPCB-CPL.csv"}
                    expect(control("correction-status")).to_contain_text("補正再検証済み参考BOM/CPL ZIP取得")
                    control("variant-review").click()
                    expect(control("variant-status")).to_contain_text("取得不可")
                    control("variant-rebind").check()
                    restore_variant(stale)
                    expect(control("variant-status")).to_contain_text("選択のみ引継ぎ")
                    expect(dnp.first).to_be_checked()
                    with page.expect_download(timeout=240000) as event:
                        control("variant-review").click()
                    variant = event.value
                    assert variant.suggested_filename == "PCBWB-COMMON-JLCPCB-VARIANT-DO-NOT-ORDER.zip"
                    with zipfile.ZipFile(variant.path()) as archive:
                        assert archive.testzip() is None
                        vm = json.loads(archive.read("review-manifest.json"))
                        selection = json.loads(archive.read("assembly-variant.json"))
                        assert vm["excludedRefs"] == selection["excludedRefs"] == [first]
                        assert vm["count"] == len(expected["placements"])-1
                        assert all(vm[k] is False for k in ("orderReady","assemblyVerified","physicalDesignChanged","pasteAdjusted"))
                        assert json.loads(archive.read("correction-review.json")) == result
                    expect(control("variant-status")).to_contain_text("DNP再検証済み参考BOM/CPL ZIP取得")

                    assert save_artwork() == committed
                    control("undo").click()
                    expect(control("correction-template")).to_be_disabled()
                    expect(control("correction-editor")).to_be_hidden()
                    assert control("correction-rows").locator("input").count() == 0
                    control("redo").click()
                    expect(control("correction-template")).to_be_disabled()
                    expect(control("correction-editor")).to_be_hidden()
                    assert save_artwork() == committed
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before
                    control("load").set_input_files(
                        {"name": "portable-project.json", "mimeType": "application/json",
                         "buffer": json.dumps(portable_project).encode("utf8")})
                    expect(control("status")).to_contain_text("DNP設定は未読込")
                    expect(control("correction-template")).to_be_disabled()
                    assert save_artwork() == committed
                    # Opening a project alone cannot restore a checked parts snapshot.
                    with page.expect_download(timeout=390000) as regenerated:
                        control("parts").click()
                    with zipfile.ZipFile(regenerated.value.path()) as fresh_zip, zipfile.ZipFile(parts_download.path()) as original_zip:
                        assert json.loads(fresh_zip.read("design.json")) == committed
                        for name in ("design.json", "bare.kicad_pcb", "reference.kicad_pcb"):
                            old, new = original_zip.read(name), fresh_zip.read(name)
                            if old != new:
                                # These are synthetic CI fixtures only. Keep the exact-byte gate
                                # and expose a bounded diff to diagnose KiCad-added fields/order.
                                delta = difflib.unified_diff(old.decode("utf8").splitlines(),
                                    new.decode("utf8").splitlines(), fromfile="original", tofile="regenerated", n=2)
                                print("\n".join(line[:500] for line in itertools.islice(delta, 100)), flush=True)
                            assert old == new, (fixture_name, name, hashlib.sha256(old).hexdigest(), hashlib.sha256(new).hexdigest())
                        bare = fresh_zip.read("bare.kicad_pcb").decode("utf8")
                        filled = fresh_zip.read("reference.kicad_pcb").decode("utf8")
                        fields = re.findall(r'\(property "(?:Datasheet|Description)" ""[^\n]*\(uuid "([^"]+)"\)\)', bare)
                        assert len(fields) == 2 * len(expected["placements"])
                        assert len(set(fields)) == len(fields)
                        assert all(uid in filled for uid in fields)
                        assert hashlib.sha256(fresh_zip.read("reference.kicad_pcb")).hexdigest() == portable_project["boardSha256"]
                    expect(control("correction-template")).to_be_enabled()
                    expect(control("variant-named-list").locator("option")).to_have_count(0)
                    load_project_variants(portable_project)
                    expect(control("variant-status")).to_contain_text("一括追加済み")
                    expect(control("variant-named-list").locator("option")).to_have_count(2)
                    expect(dnp.first).not_to_be_checked()
                    expect(dnp.nth(1)).not_to_be_checked()
                    for name in ("Fixture A", "Fixture B"):
                        control("variant-named-list").select_option(name)
                        control("variant-named-delete").click()
                    assert page.evaluate("(key)=>localStorage.getItem(key)", KEY) == ordinary_before
                    print("Live Chromium parts ZIP, portable project and CLI-equivalent correction template verified:", fixture_name, flush=True)

                # Explicit upload only; invalid archives must never look verified.
                verifier = context.new_page()
                verification_posts = []
                verifier.on("pageerror", lambda error: errors.append(str(error)))
                verifier.on("request", lambda request: verification_posts.append(request.url)
                            if request.method == "POST" else None)
                try:
                    verifier.goto(origin + "/catalog-zip-verify.html")
                    control_verify = verifier.locator("#verify")
                    expect(control_verify).to_be_disabled()
                    for name in ("combined", "source"):
                        verifier.locator("#" + name).set_input_files(
                            {"name": name + ".zip", "mimeType": "application/zip", "buffer": b"invalid zip"})
                    expect(control_verify).to_be_enabled()
                    assert not verification_posts
                    verifier.once("dialog", lambda dialog: dialog.dismiss())
                    control_verify.click()
                    assert not verification_posts
                    endpoint = origin + "/api/catalog-combined-verify"
                    verifier.once("dialog", lambda dialog: dialog.accept())
                    with verifier.expect_response(lambda response: response.url == endpoint and
                                                  response.request.method == "POST") as result:
                        control_verify.click()
                    assert result.value.status == 422
                    expect(verifier.locator("#status")).to_contain_text("検証できませんでした")
                    assert verification_posts == [endpoint]
                    expect(control_verify).to_be_enabled()
                    save_report = verifier.locator("#save-report")
                    expect(save_report).to_be_disabled()
                    # The optional workflow handoff contains actual 2/4-layer KiCad
                    # archives produced and independently checked earlier in this job.
                    fixture_root = os.environ.get("PCBWB_CATALOG_VERIFY_FIXTURES")
                    if fixture_root:
                        for layers in (2, 4):
                            pair = Path(fixture_root) / str(layers)
                            before = len(verification_posts)
                            for name in ("combined", "source"):
                                verifier.locator("#" + name).set_input_files(str(pair / (name + ".zip")))
                            expect(save_report).to_be_disabled()
                            assert len(verification_posts) == before
                            verifier.once("dialog", lambda dialog: dialog.accept())
                            with verifier.expect_response(lambda response: response.url == endpoint and
                                                          response.request.method == "POST") as success:
                                control_verify.click()
                            assert success.value.status == 200
                            expect(verifier.locator("#status")).to_contain_text("独立整合性検証: 成功")
                            expect(save_report).to_be_enabled()
                            with verifier.expect_download() as event:
                                save_report.click()
                            assert event.value.suggested_filename == "REVIEW_ONLY-catalog-verification.json"
                            report = json.loads(Path(event.value.path()).read_text(encoding="utf8"))
                            assert report == {
                                "format": "pcbwb-catalog-combined-verification-report", "version": 1,
                                "combinedArchiveSha256": hashlib.sha256((pair / "combined.zip").read_bytes()).hexdigest(),
                                "sourceArchiveSha256": hashlib.sha256((pair / "source.zip").read_bytes()).hexdigest(),
                                "componentCount": 3, "groupCount": 2, "archiveByteParity": True,
                                "catalogIdentityParity": True, "placementCorrectionParity": True,
                                "freshIndependentDrc": False, "archiveAuthenticated": False, "orderReady": False}
                            assert len(verification_posts) == before + 1
                            verifier.locator("#source").set_input_files([])
                            expect(save_report).to_be_disabled()
                            expect(control_verify).to_be_disabled()
                            expect(verifier.locator("#status")).not_to_contain_text("独立整合性検証: 成功")
                            print("Live Chromium independently verified and saved catalog ZIP report:", layers, flush=True)
                finally:
                    verifier.close()
                check_local_identity_browser(context, origin, fixture_dir)
                assert not errors, errors
                context.close()
                browser.close()
                print("Chromium rejected invalid design and corrupted delivery", flush=True)
        finally:
            server.shutdown()
            thread.join()


if __name__ == "__main__":
    run()
