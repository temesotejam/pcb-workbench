"""Real Chromium interaction smoke test against the generated static site.
Run after bun run build; pip install playwright==1.51.0; playwright install chromium.
No external service, order API or user storage is used.
"""
import functools
import http.server
import json
import math
from pathlib import Path
import tempfile
import subprocess
import threading
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
KEY = "pcb-workbench.native-project.v1"


def run():
    server = http.server.ThreadingHTTPServer(
        ("127.0.0.1", 0),
        functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT / "dist"),
    )
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(viewport={"width": 1440, "height": 1000}, accept_downloads=True)
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            dialog_policy = {"accept": True}
            def handle_dialog(dialog):
                if dialog_policy["accept"]:
                    dialog.accept(dialog_policy.get("prompt_text") if dialog.type == "prompt" else None)
                else:
                    dialog.dismiss()
            page.on("dialog", handle_dialog)
            page.goto(f"http://127.0.0.1:{server.server_port}/editor.html")
            expect(page.locator("#controls")).to_be_visible()

            def saved():
                return page.evaluate("(key) => JSON.parse(localStorage.getItem(key))", KEY)

            def place(ref, view, x):
                field = page.get_by_label(f"{ref} {view} x", exact=True)
                field.fill(str(x))
                field.locator("..").get_by_role("button", name="適用").click()

            # The informational catalog must use the same external identity gate as editors.
            catalog_page = context.new_page()
            catalog_page.on("pageerror", lambda error: errors.append(str(error)))
            catalog_page.goto(f"http://127.0.0.1:{server.server_port}/index.html")
            catalog_page.locator("#library-toggle").click()
            catalog_page.locator("#catalog-query").fill("LM358")
            lm = catalog_page.locator("#catalog-local tr").filter(has_text="C5423")
            expect(lm).to_have_count(1)
            lm.get_by_text("ピン配置の根拠（未認証）", exact=True).click()
            expect(lm.get_by_role("link", name="データシート")).to_have_attribute("href", "https://www.ti.com/lit/ds/symlink/lm358.pdf")
            expect(lm).to_contain_text("1: OUT1")
            # Use a deterministic published-preview fixture; not a live supplier claim.
            reference = json.loads((ROOT / "tests/fixtures/ti-d0008a-land-example.json").read_text())
            catalog_page.route("**/footprint-preview.json", lambda route: route.fulfill(json={
                "version": 1, "parts": {"C5423": {
                    "source": "exact LCSC footprint resolver", "geometryReviewed": False,
                    "pads": [], "previewPads": [dict(p, shape="rect") for p in reference["pads"]]
                }}
            }))
            lm.get_by_text("ランド寸法比較（参考）", exact=True).click()
            land = lm.get_by_label("C5423 ランド寸法JSON")
            def upload_land(data):
                land.set_input_files({"name": "reference.json", "mimeType": "application/json",
                                      "buffer": json.dumps(data).encode()})
            upload_land(reference)
            expect(lm.get_by_role("status")).to_contain_text("参考許容差内（未認証・発注不可）")
            expect(lm.locator("pre")).to_contain_text("8: 中心")
            altered = dict(reference, pads=[dict(p, width=p["width"] + .2) for p in reference["pads"]])
            upload_land(altered)
            expect(lm.get_by_role("status")).to_contain_text("寸法差あり")
            upload_land(dict(reference, lcsc="C99"))
            expect(lm.get_by_role("status")).to_contain_text("比較不可")
            expect(lm.locator("pre")).to_have_text("")
            lm.get_by_text("メーカー寸法JSONを作成", exact=True).click()
            lm.get_by_role("button", name="寸法JSONを保存").click()
            expect(lm).to_contain_text("作成不可")
            lm.get_by_label("C5423 寸法資料URL", exact=True).fill(reference["source"])
            lm.get_by_label("C5423 寸法図面", exact=True).fill(reference["drawing"])
            for pad in reference["pads"]:
                for key in ("x", "y", "width", "height", "rotation"):
                    lm.get_by_label(f'C5423 ランド {pad["pin"]} {key}', exact=True).fill(str(pad[key]))
            with catalog_page.expect_download() as authored:
                lm.get_by_role("button", name="寸法JSONを保存").click()
            assert authored.value.suggested_filename == "C5423-land-pattern-reference.json"
            generated = json.loads(Path(authored.value.path()).read_text())
            assert generated == reference
            upload_land(generated)
            expect(lm.get_by_role("status")).to_contain_text("参考許容差内（未認証・発注不可）")
            lm.get_by_label("C5423 ランド 1 width", exact=True).fill("")
            lm.get_by_role("button", name="寸法JSONを保存").click()
            expect(lm).to_contain_text("作成不可")
            catalog_page.unroute("**/footprint-preview.json")
            # Two registered THT identities, explicit synthetic observations, no supplier claims.
            catalog_page.locator("#catalog-query").fill("B2B-XH-A")
            tht = catalog_page.locator("#catalog-local tr").filter(has_text="C158012")
            expect(tht).to_have_count(1)
            tht.get_by_text("丸形THT寸法比較（参考）", exact=True).click()
            tht_ref = {"format": "pcbwb-round-tht-reference", "version": 1, "units": "mm",
                       "manufacturerPart": "B2B-XH-A(LF)(SN)", "package": "Plugin,P=2.5mm",
                       "source": "https://example.org/test", "drawing": "Synthetic", "datum": "Mounting-side",
                       "pads": [{"pin": "1", "x": 1.25, "y": 0, "diameter": 1.8, "drill": 1},
                                {"pin": "2", "x": -1.25, "y": 0, "diameter": 1.8, "drill": 1}]}
            def upload_tht(row, id, data):
                row.get_by_label(id + " THT寸法JSON").set_input_files({
                    "name": "reference.json", "mimeType": "application/json", "buffer": json.dumps(data).encode()})
            upload_tht(tht, "C158012", tht_ref)
            expect(tht.get_by_role("status")).to_contain_text("参考許容差内")
            expect(tht.locator("pre")).to_contain_text("ピン間隔差最大 0.0000 mm")
            upload_tht(tht, "C158012", dict(tht_ref, pads=[dict(p, drill=1.1) for p in tht_ref["pads"]]))
            expect(tht.get_by_role("status")).to_contain_text("寸法差あり")
            upload_tht(tht, "C158012", dict(tht_ref, manufacturerPart="wrong"))
            expect(tht.get_by_role("status")).to_contain_text("比較不可")
            expect(tht.locator("pre")).to_have_text("")
            catalog_page.locator("#catalog-query").fill("B4B-XH-A")
            tht4 = catalog_page.locator("#catalog-local tr").filter(has_text="C144395")
            expect(tht4).to_have_count(1)
            tht4.get_by_text("丸形THT寸法比較（参考）", exact=True).click()
            tht4_ref = dict(tht_ref, manufacturerPart="B4B-XH-A(LF)(SN)",
                            pads=[{"pin": str(i+1), "x": 3.75-i*2.5, "y": 0, "diameter": 1.8, "drill": .9} for i in range(4)])
            upload_tht(tht4, "C144395", tht4_ref)
            expect(tht4.get_by_role("status")).to_contain_text("参考許容差内")
            expect(tht4.locator("pre")).to_contain_text("4: 中心")
            # Detached published observation; no routing/qualification admission.
            observed = {"format": "pcbwb-round-tht-observation", "version": 1, "lcsc": "C144395",
                        "manufacturerPart": tht4_ref["manufacturerPart"], "package": tht4_ref["package"],
                        "source": "exact LCSC footprint resolver", "units": "mm", "pads": tht4_ref["pads"],
                        "geometryReviewed": False, "sourceAuthenticated": False, "orderReady": False}
            def observation_reply(route):
                route.fulfill(json={"version": 1, "parts": {"C144395": observed}})
            catalog_page.route("**/round-tht-observations.json", observation_reply)
            compare_observed = tht4.get_by_role("button", name="取得形状と登録モデルを比較")
            compare_observed.click()
            expect(tht4.get_by_role("status")).to_contain_text("参考許容差内（取得形状")
            expect(tht4.locator("pre")).to_contain_text("メーカー図面ではありません")
            observed["pads"] = [dict(p, drill=1.0) for p in tht4_ref["pads"]]
            compare_observed.click()
            expect(tht4.get_by_role("status")).to_contain_text("寸法差あり")
            observed["orderReady"] = True
            compare_observed.click()
            expect(tht4.get_by_role("status")).to_contain_text("取得形状比較不可")
            expect(tht4.locator("pre")).to_have_text("")
            catalog_page.unroute("**/round-tht-observations.json")
            requests = []
            def catalog_search(route):
                requests.append(route.request.url)
                route.fulfill(json={"components": [
                    {"lcsc": 5423, "mfr": "LM358DR", "package": "SOIC-8", "stock": 7},
                    {"lcsc": 5423, "mfr": "CONFLICT", "package": "SOIC-8", "stock": 7},
                    {"lcsc": 99, "mfr": "SYNTHETIC", "package": "SOIC-8", "stock": 2},
                ]})
            catalog_page.route("https://jlcsearch.tscircuit.com/api/search?**", catalog_search)
            catalog_page.locator("#catalog-query").fill("test")
            catalog_page.locator("#catalog-package").fill("SOIC-8")
            catalog_page.locator("#catalog-submit").click()
            expect(catalog_page.locator("#catalog-status")).to_contain_text("2 件")
            assert requests and "package=SOIC-8" in requests[-1]
            conflict = catalog_page.locator("#catalog-live tr").filter(has_text="C5423")
            expect(conflict.get_by_role("button", name="情報矛盾")).to_be_disabled()
            expect(conflict).not_to_contain_text("CONFLICT")
            expect(conflict).not_to_contain_text("LM358DR")
            with catalog_page.expect_download() as review:
                catalog_page.locator("#catalog-live").get_by_role("button", name="調査依頼JSON").click()
            request = json.loads(Path(review.value.path()).read_text())
            assert review.value.suggested_filename == "C99-review-request.json"
            assert request["candidate"]["lcsc"] == "C99" and request["orderReady"] is False
            assert request["reason"] == "not-registered" and request["query"] == "test"
            catalog_page.close()

            # Ordinary history uses a separate browser context; never touch user storage.
            history_context = browser.new_context()
            history_page = history_context.new_page()
            history_page.on("pageerror", lambda error: errors.append(str(error)))
            history_page.on("dialog", lambda dialog: dialog.accept())
            history_page.goto(f"http://127.0.0.1:{server.server_port}/editor.html")
            expect(history_page.locator("#controls")).to_be_visible()
            undo, redo = history_page.locator("#undo"), history_page.locator("#redo")
            expect(undo).to_be_disabled()
            expect(redo).to_be_disabled()
            history_page.locator("#part").select_option("C17414")
            history_page.locator("#add-component button").click()
            first = history_page.evaluate("(key) => JSON.parse(localStorage.getItem(key))", KEY)
            history_page.locator("#part").select_option("C14663")
            history_page.locator("#add-component button").click()
            second = history_page.evaluate("(key) => JSON.parse(localStorage.getItem(key))", KEY)
            assert len(second["components"]) == 2
            undo.click()
            assert history_page.evaluate("(key) => JSON.parse(localStorage.getItem(key))", KEY) == first
            redo.click()
            assert history_page.evaluate("(key) => JSON.parse(localStorage.getItem(key))", KEY) == second
            undo.click()
            history_page.locator("#part").select_option("C17414")
            history_page.locator("#add-component button").click()
            expect(redo).to_be_disabled()
            # A changed storage value must not be overwritten by a history restore.
            history_page.evaluate("(key) => localStorage.setItem(key, 'external revision')", KEY)
            undo.click()
            expect(history_page.locator("#status")).to_contain_text("別の画面で保存内容が変わりました")
            assert history_page.evaluate("(key) => localStorage.getItem(key)", KEY) == "external revision"
            history_page.locator("#new").click()
            expect(undo).to_be_disabled()
            expect(redo).to_be_disabled()
            history_context.close()


            # Registered THT geometry in the ordinary editor is display-only.
            tht_context = browser.new_context()
            tht_page = tht_context.new_page()
            tht_page.on("pageerror", lambda error: errors.append(str(error)))
            tht_page.goto(f"http://127.0.0.1:{server.server_port}/editor.html")
            expect(tht_page.locator("#controls")).to_be_visible()
            for code, ref, count, drill in [("C158012", "J1", 2, 1.0), ("C144395", "J2", 4, 0.9)]:
                tht_page.locator("#part-query").fill(code)
                tht_page.locator("#part").select_option(code)
                tht_page.locator("#add-component button").click()
                group = tht_page.locator(f'#pcb-view [data-ref="{ref}"]')
                expect(group.locator("[data-preview-pad]")).to_have_count(count)
                expect(group.locator("[data-preview-drill]")).to_have_count(count)
                expect(group.locator("[data-pad]")).to_have_count(0)
                assert abs(float(group.locator("[data-preview-drill]").first.get_attribute("r")) - drill/2) < 1e-9
                expect(tht_page.locator("#footprint-status")).to_contain_text("THT参考ランド・穴（配線/製造不可）")
                inspector = tht_page.locator(f'[data-pin-inspector="{ref}"]')
                inspector.locator("summary").click()
                expect(inspector.locator('[data-inspection-pin="1"]')).to_contain_text(f"参考穴径 φ{drill:.3f} mm")
            # New components initially overlap at the origin. Give both real schematic
            # pins and PCB lands distinct locations before exercising pointer events.
            for ref, x in [("J1", -8), ("J2", 8)]:
                for view in ["schematic", "pcb"]:
                    field = tht_page.get_by_label(f"{ref} {view} x", exact=True)
                    field.fill(str(x))
                    field.locator("..").get_by_role("button", name="適用").click()
            tht_page.locator('#schematic-view [data-ref="J1"] [data-pin="1"]').click()
            tht_page.locator('#schematic-view [data-ref="J2"] [data-pin="4"]').click()
            expect(tht_page.locator("#pcb-view [data-preview-ratline]")).to_have_count(1)
            expect(tht_page.locator("#route-from option[value='J1:1']")).to_have_count(0)
            expect(tht_page.locator("#route-to option[value='J2:4']")).to_have_count(0)
            before_tht_reload = tht_page.evaluate("(key) => localStorage.getItem(key)", KEY)
            tht_page.reload()
            expect(tht_page.locator("#pcb-view [data-preview-drill]")).to_have_count(6)
            expect(tht_page.locator("#pcb-view [data-preview-ratline]")).to_have_count(1)
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            # Copy directly from the ordinary editor; no hand-written migration bundle.
            with tht_page.expect_download() as copy_result:
                tht_page.locator("#round-tht-copy").click()
            expect(tht_page.locator("#round-tht-copy-status")).to_contain_text("コピーJSON保存")
            assert copy_result.value.suggested_filename.startswith("DO_NOT_ORDER-")
            copy_path = Path(copy_result.value.path())
            copy_doc = json.loads(copy_path.read_text(encoding="utf8"))
            assert copy_doc["format"] == "pcbwb-detached-round-tht-board"
            assert copy_doc["nets"][0]["pins"] == json.loads(before_tht_reload)["nets"][0]["pins"]
            detached = tht_context.new_page()
            detached.on("pageerror", lambda error: errors.append(str(error)))
            detached.goto(f"http://127.0.0.1:{server.server_port}/round-tht-editor.html")
            detached.locator("#file").set_input_files(copy_path)
            expect(detached.locator("#save")).to_be_enabled()
            expect(detached.locator("#board")).to_be_enabled()
            assert json.loads(detached.locator("#input").input_value()) == copy_doc
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            # Direct ordinary output must be byte-identical to the detached board
            # from the same snapshot, not a second geometry implementation.
            with detached.expect_download() as detached_board:
                detached.locator("#board").click()
            with tht_page.expect_download() as direct_board:
                tht_page.locator("#round-tht-board-export").click()
            expect(tht_page.locator("#round-tht-board-status")).to_contain_text("未配線リンク 1")
            expect(tht_page.locator("#round-tht-board-status")).to_contain_text("発注不可")
            assert direct_board.value.suggested_filename == "DO_NOT_ORDER-round-tht-review.kicad_pcb"
            assert Path(direct_board.value.path()).read_bytes() == Path(detached_board.value.path()).read_bytes()
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            detached.close()
            # Same ordinary page: persistent schema-3 review is explicitly separate
            # from legacy autosave and retains schematic data on file round-trip.
            tht_page.locator("#persistent-mixed-panel > summary").click()
            tht_page.locator("#mixed-new").click()
            expect(tht_page.locator("#mixed-controls")).to_be_enabled()
            expect(tht_page.locator("#mixed-preview [data-mixed-board]")).to_have_count(1)
            expect(tht_page.locator("#mixed-preview [data-pad]")).to_have_count(0)
            tht_page.locator("#mixed-board").click()
            expect(tht_page.locator("#mixed-status")).to_contain_text("対応部品の配置が必要")
            tht_page.locator("#mixed-fabrication").click()
            expect(tht_page.locator("#mixed-fabrication-status")).to_contain_text("登録THT部品")
            # Mock the external service; never claim current stock or promote a part.
            mixed_search_url = "https://jlcsearch.tscircuit.com/api/search?**"
            mixed_search_fixture = {"components": [
                {"lcsc": 158012, "mfr": "B2B-XH-A(LF)(SN)", "package": "Plugin,P=2.5mm", "stock": 0},
                {"lcsc": 65189, "mfr": "2N7002,215", "package": "SOT-23"},
                {"lcsc": 23654, "mfr": "wrong", "package": "SOT-23-5"},
                {"lcsc": 999999999999, "mfr": "TEST-ONLY", "package": "SOT-23"},
            ]}
            tht_page.route(mixed_search_url, lambda route: route.fulfill(
                json=mixed_search_fixture, headers={"Access-Control-Allow-Origin": "*"}))
            tht_page.locator("#mixed-live-query").locator("xpath=ancestor::details[1]").locator("summary").click()
            tht_page.locator("#mixed-live-query").fill("test")
            tht_page.locator("#mixed-live-submit").click()
            expect(tht_page.locator("#mixed-live-status")).to_contain_text("4 件")
            mixed_rows = tht_page.locator("#mixed-live-results tbody tr")
            expect(mixed_rows).to_have_count(4)
            mixed_rows.nth(0).get_by_role("button", name="配置候補を確認").click()
            expect(tht_page.locator("#mixed-part")).to_have_value("C158012")
            expect(tht_page.locator("#mixed-component-add")).to_be_enabled()
            mixed_rows.nth(1).get_by_role("button", name="配置候補を確認").click()
            expect(tht_page.locator("#mixed-live-status")).to_contain_text("独立参考形状の固定")
            expect(tht_page.locator("#mixed-component-add")).to_be_disabled()
            expect(tht_page.locator("#mixed-part option[value='C65189']")).to_have_count(0)
            tht_page.locator("#mixed-reference-file").locator("xpath=ancestor::details[1]").locator("summary").click()
            expect(mixed_rows.nth(2)).to_contain_text("型番・パッケージ要確認")
            expect(mixed_rows.nth(3)).to_contain_text("未登録")
            with tht_page.expect_download() as mixed_request:
                mixed_rows.nth(3).get_by_role("button", name="確認依頼JSON").click()
            mixed_request_json = json.loads(Path(mixed_request.value.path()).read_text())
            assert mixed_request_json["orderReady"] is False
            assert mixed_request_json["reason"] == "not-registered"
            assert mixed_request_json["candidate"]["lcsc"] == "C999999999999"
            assert "stock" not in mixed_request_json["candidate"]
            tht_page.unroute(mixed_search_url)
            tht_page.route(mixed_search_url, lambda route: route.fulfill(
                status=503, body="test failure", headers={"Access-Control-Allow-Origin": "*"}))
            tht_page.locator("#mixed-live-submit").click()
            expect(tht_page.locator("#mixed-live-status")).to_contain_text("HTTP 503")
            expect(mixed_rows).to_have_count(0)
            expect(tht_page.locator("#mixed-live-submit")).to_be_enabled()
            expect(tht_page.locator("#mixed-undo")).to_be_disabled()
            expect(tht_page.locator("#mixed-preview [data-pad]")).to_have_count(0)
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            tht_page.unroute(mixed_search_url)
            # Direct placement is explicit and still subject to the authoritative model.
            tht_page.route(mixed_search_url, lambda route: route.fulfill(
                json=mixed_search_fixture, headers={"Access-Control-Allow-Origin": "*"}))
            tht_page.locator("#mixed-live-submit").click()
            expect(mixed_rows).to_have_count(4)
            expect(mixed_rows.nth(2).get_by_role("button", name="現在のPCB座標に追加")).to_have_count(0)
            expect(mixed_rows.nth(3).get_by_role("button", name="現在のPCB座標に追加")).to_have_count(0)
            tht_page.locator("#mixed-place-x").fill("0")
            tht_page.locator("#mixed-place-y").fill("0")
            mixed_rows.nth(1).get_by_role("button", name="現在のPCB座標に追加").click()
            expect(tht_page.locator("#mixed-status")).to_contain_text("変更拒否")
            expect(tht_page.locator("#mixed-preview [data-pad]")).to_have_count(0)
            mixed_rows.nth(0).get_by_role("button", name="現在のPCB座標に追加").click()
            expect(tht_page.locator("#mixed-preview [data-pad]")).to_have_count(2)
            with tht_page.expect_download() as direct_search_board:
                tht_page.locator("#mixed-board").click()
            assert "(kicad_pcb" in Path(direct_search_board.value.path()).read_text(encoding="utf8")
            tht_page.locator("#mixed-undo").click()
            expect(tht_page.locator("#mixed-preview [data-pad]")).to_have_count(0)
            expect(tht_page.locator("#mixed-undo")).to_be_disabled()
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            tht_page.unroute(mixed_search_url)
            # Filter the actual registered, placement-eligible catalog without editing the design.
            query = tht_page.locator("#mixed-part-query")
            query.fill("ＪＳＴ C158012")
            expect(tht_page.locator("#mixed-part option[value='C158012']")).to_have_count(1)
            expect(tht_page.locator("#mixed-part option[value='C144395']")).to_have_count(0)
            tht_page.locator("#mixed-part").select_option("C158012")
            expect(tht_page.locator("#mixed-component-add")).to_be_enabled()
            query.fill("JST")
            expect(tht_page.locator("#mixed-part")).to_have_value("C158012")
            query.fill("C65189")
            expect(tht_page.locator("#mixed-part-search-status")).to_contain_text("0 件")
            expect(tht_page.locator("#mixed-component-add")).to_be_disabled()
            expect(tht_page.locator("#mixed-undo")).to_be_disabled()
            query.fill("")
            expect(tht_page.locator("#mixed-part option[value='C144395']")).to_have_count(1)
            for code, x in [("C158012", -7), ("C144395", 7)]:
                tht_page.locator("#mixed-part").select_option(code)
                tht_page.locator("#mixed-place-x").fill(str(x))
                tht_page.locator("#mixed-place-y").fill("0")
                tht_page.locator("#mixed-component-add").click()
            expect(tht_page.locator("#mixed-preview [data-pad]")).to_have_count(6)
            tht_page.locator("#mixed-from").select_option('{"ref":"J1","pin":"1"}')
            tht_page.locator("#mixed-to").select_option('{"ref":"J2","pin":"1"}')
            tht_page.locator("#mixed-connect").click()
            tht_page.locator("#mixed-add").click()
            with tht_page.expect_download() as blank_created:
                tht_page.locator("#mixed-save").click()
            created_path = Path(blank_created.value.path())
            created_doc = json.loads(created_path.read_text(encoding="utf8"))
            assert len(created_doc["project"]["components"]) == 2
            assert len(created_doc["project"]["routes"]) == 1

            # Separate common schema 4 editor: plated endpoints can route directly on an inner layer.
            tht_page.locator("#common-four-panel > summary").click()
            tht_page.locator("#common-four-copy").click()
            four_json = tht_page.locator("#common-four-json")
            four_save = tht_page.locator("#common-four-save")
            four_board = tht_page.locator("#common-four-board")
            four_view = tht_page.locator("#common-four-preview")
            four_doc = json.loads(four_json.input_value())
            assert four_doc["project"]["schemaVersion"] == 4
            assert four_doc["project"]["board"]["copperLayerCount"] == 4
            assert four_doc["project"]["components"] == created_doc["project"]["components"]
            assert four_doc["project"]["nets"] == created_doc["project"]["nets"]
            assert four_doc["evidence"] == created_doc["evidence"]
            # Direct controls use the same validated schema-4 snapshot, not the schema-3 editor.
            route_controls = tht_page.locator("#common-four-route-controls")
            expect(route_controls).not_to_have_attribute("disabled", "")
            expect(tht_page.locator("#common-four-add-route")).to_be_enabled()
            original_four = json.loads(json.dumps(four_doc))
            original_route = original_four["project"]["routes"][0]
            tht_page.locator("#common-four-route").select_option(original_route["id"])
            tht_page.locator("#common-four-remove-route").click()
            assert not json.loads(four_json.input_value())["project"]["routes"]
            # Hosted route is a detached preview until explicitly adopted.
            import hashlib
            auto_source = json.loads(four_json.input_value())
            auto_route = dict(original_route, layer="top", width=.25, waypoints=[])
            auto_url = "**/api/common-four-layer-route"
            auto_state = {"bad": False}
            def mock_four_route(route):
                if route.request.method == "GET":
                    return route.fulfill(json={"service":"pcbwb-common-four-layer-route-v1",
                        "orderReady":False,"independentDrc":False,"copperLayers":4,
                        "candidateOnly":True,"localEvidenceOptIn":True})
                raw = route.request.post_data_buffer
                envelope = json.loads(raw)
                assert envelope == {"document":auto_source,"localEvidence":False}
                candidate = json.loads(json.dumps(auto_source))
                candidate["project"]["routes"].append(auto_route)
                return route.fulfill(json={"format":"pcbwb-common-four-layer-route-candidate","version":1,
                    "sourceSha256":"0"*64 if auto_state["bad"] else hashlib.sha256(raw).hexdigest(),
                    "candidate":candidate,"addedRoutes":1,"localEvidence":False,
                    "independentDrc":False,"orderReady":False})
            tht_page.route(auto_url,mock_four_route)
            auto_run = tht_page.locator("#common-four-auto-run")
            auto_adopt = tht_page.locator("#common-four-auto-adopt")
            auto_clear = tht_page.locator("#common-four-auto-clear")
            auto_status = tht_page.locator("#common-four-auto-status")
            # Browser cancellation must abort a stalled fetch, not merely hide a future response.
            tht_page.evaluate("""() => {
                const original=window.fetch;
                window.__restoreFourFetch=()=>{window.fetch=original;};
                window.fetch=(url,opts)=>{
                    if (!String(url).endsWith("/api/common-four-layer-route")) return original(url,opts);
                    window.__fourPending=true;
                    return new Promise((resolve,reject)=>{
                        const signal=opts?.signal;
                        if(!signal){reject(new Error("missing abort signal"));return;}
                        if(signal.aborted){reject(new DOMException("Aborted","AbortError"));return;}
                        signal.addEventListener("abort",()=>{
                            window.__fourAborted=true;
                            reject(new DOMException("Aborted","AbortError"));
                        },{once:true});
                    });
                };
            }""")
            auto_run.click()
            tht_page.wait_for_function("window.__fourPending === true")
            auto_clear.click()
            tht_page.wait_for_function("window.__fourAborted === true")
            expect(auto_run).to_be_enabled()
            expect(auto_adopt).to_be_disabled()
            expect(auto_status).to_contain_text("候補を破棄しました")
            assert json.loads(four_json.input_value()) == auto_source
            tht_page.evaluate("window.__restoreFourFetch()")
            auto_state["bad"] = True
            auto_run.click()
            expect(auto_status).to_contain_text("自動配線不可")
            expect(auto_adopt).to_be_disabled()
            auto_state["bad"] = False
            auto_run.click()
            expect(auto_adopt).to_be_enabled()
            expect(four_view.locator("[data-common-four-auto-segment]")).to_have_count(1)
            assert json.loads(four_json.input_value()) == auto_source
            auto_clear.click()
            expect(auto_adopt).to_be_disabled()
            expect(four_view.locator("[data-common-four-auto-segment]")).to_have_count(0)
            auto_run.click()
            expect(auto_adopt).to_be_enabled()
            four_json.fill(four_json.input_value()+" ")
            expect(auto_adopt).to_be_disabled()
            tht_page.locator("#common-four-reset").click()
            auto_run.click()
            expect(auto_adopt).to_be_enabled()
            auto_adopt.click()
            expect(auto_status).to_contain_text("候補を確定設計に反映")
            assert json.loads(four_json.input_value())["project"]["routes"] == [auto_route]
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            tht_page.locator("#common-four-route").select_option(auto_route["id"])
            tht_page.locator("#common-four-remove-route").click()
            tht_page.unroute(auto_url)
            # Explicit pad-click mode takes precedence over waypoint mode.
            tht_page.locator("#common-four-click-route").check()
            pad_mode = tht_page.locator("#common-four-pad-click")
            def click_four_pad(side):
                pin = original_route[side]
                key = pin["ref"] + ":" + pin["pin"]
                pad_mode.select_option(side)
                four_view.locator("[data-common-four-pad=" + json.dumps(key) + "]").click()
                expect(tht_page.locator("#common-four-" + side)).to_have_value(
                    json.dumps(pin, separators=(",", ":")))
                expect(pad_mode).to_have_value("")
            click_four_pad("from")
            expect(tht_page.locator("#common-four-to")).to_have_value("")
            tht_page.locator("#common-four-click-route").uncheck()
            tht_page.locator("#common-four-start-layer").select_option("inner1")
            tht_page.locator("#common-four-via-layer").select_option("inner2")
            tht_page.locator("#common-four-point-x").fill("0")
            tht_page.locator("#common-four-point-y").fill("3")
            tht_page.locator("#common-four-via").click()
            expect(four_view.locator("[data-common-four-draft]")).to_have_count(1)
            expect(tht_page.locator("#common-four-route-status")).to_contain_text("inner2")
            # Click a model coordinate through the actual SVG screen transform; then undo.
            tht_page.locator("#common-four-click-route").check()
            four_view.scroll_into_view_if_needed()
            screen_point = four_view.evaluate("""svg => {
                const p = new DOMPoint(2, -3).matrixTransform(svg.getScreenCTM());
                return {x: p.x, y: p.y};
            }""")
            tht_page.mouse.click(screen_point["x"], screen_point["y"])
            expect(tht_page.locator("#common-four-route-status")).to_contain_text("中継点 2 個")
            tht_page.locator("#common-four-pop").click()
            expect(tht_page.locator("#common-four-route-status")).to_contain_text("中継点 1 個")
            tht_page.locator("#common-four-click-route").uncheck()
            # Selecting the end pad preserves the already drafted via.
            click_four_pad("to")
            expect(four_view.locator("[data-common-four-draft] polyline")).to_have_count(1)
            # Same-layer via is rejected and does not append a second point.
            tht_page.locator("#common-four-via").click()
            expect(tht_page.locator("#common-four-route-status")).to_contain_text("変更拒否")
            tht_page.locator("#common-four-add-route").click()
            direct_four = json.loads(four_json.input_value())
            route = direct_four["project"]["routes"][0]
            assert route["layer"] == "inner1"
            assert route["waypoints"] == [{"x": 0, "y": 3,
                                          "via": {"diameter": .7, "drill": .3, "toLayer": "inner2"}}]
            expect(four_view.locator('[data-common-four-segment][data-layer="inner1"]')).to_have_count(1)
            expect(four_view.locator('[data-common-four-segment][data-layer="inner2"]')).to_have_count(1)
            expect(four_view.locator("[data-common-four-via]")).to_have_count(1)
            with tht_page.expect_download() as via_board:
                four_board.click()
            via_text = Path(via_board.value.path()).read_text()
            assert '(layer "In1.Cu")' in via_text and '(layer "In2.Cu")' in via_text
            # Edit an existing route without deleting it or changing its logical endpoints.
            tht_page.locator("#common-four-route").select_option(route["id"])
            tht_page.locator("#common-four-edit-route").click()
            expect(tht_page.locator("#common-four-add-route")).to_contain_text(route["id"])
            point_select = tht_page.locator("#common-four-edit-point")
            point_select.select_option("0")
            expect(tht_page.locator("#common-four-point-x")).to_have_value("0")
            expect(tht_page.locator("#common-four-point-y")).to_have_value("3")
            tht_page.locator("#common-four-point-x").fill("10000")
            tht_page.locator("#common-four-move-point").click()
            expect(tht_page.locator("#common-four-route-status")).to_contain_text("変更拒否")
            assert json.loads(four_json.input_value()) == direct_four
            tht_page.locator("#common-four-point-x").fill("1")
            tht_page.locator("#common-four-point-y").fill("4")
            tht_page.locator("#common-four-move-point").click()
            expect(tht_page.locator("#common-four-route-status")).to_contain_text("移動")
            draft_via = four_view.locator("[data-common-four-draft] circle").last
            expect(draft_via).to_have_attribute("cx", "1")
            expect(draft_via).to_have_attribute("cy", "-4")
            assert json.loads(four_json.input_value()) == direct_four
            # Cancel keeps the original committed geometry.
            tht_page.locator("#common-four-cancel").click()
            assert json.loads(four_json.input_value()) == direct_four
            tht_page.locator("#common-four-edit-route").click()
            point_select.select_option("0")
            tht_page.locator("#common-four-click-route").check()
            tht_page.locator("#common-four-move-click").check()
            four_view.scroll_into_view_if_needed()
            # MouseEvent client coordinates may be integral CSS pixels. Select an actual
            # pixel and calculate its expected 0.1 mm grid point before clicking, rather
            # than assuming a fractional screen coordinate arrives unchanged.
            move_screen = four_view.evaluate("""svg => {
                const m = svg.getScreenCTM();
                const p = new DOMPoint(1, -4).matrixTransform(m);
                const x = Math.round(p.x), y = Math.round(p.y);
                const q = new DOMPoint(x, y).matrixTransform(m.inverse());
                return {x, y, modelX: q.x, modelY: -q.y};
            }""")
            moved_x = math.floor(move_screen["modelX"] * 10 + .5) / 10
            moved_y = math.floor(move_screen["modelY"] * 10 + .5) / 10
            assert abs(moved_x - 1) <= .15 and abs(moved_y - 4) <= .15, move_screen
            tht_page.mouse.click(move_screen["x"], move_screen["y"])
            expect(tht_page.locator("#common-four-route-status")).to_contain_text("移動")
            assert float(tht_page.locator("#common-four-point-x").input_value()) == moved_x
            assert float(tht_page.locator("#common-four-point-y").input_value()) == moved_y
            assert json.loads(four_json.input_value()) == direct_four
            # Full model admission must reject an invalid edit atomically.
            edit_width = tht_page.locator("#common-four-width")
            edit_width.fill("-1")
            tht_page.locator("#common-four-add-route").click()
            expect(tht_page.locator("#common-four-route-status")).to_contain_text("変更拒否")
            assert json.loads(four_json.input_value()) == direct_four
            edit_width.fill(str(route["width"]))
            tht_page.locator("#common-four-add-route").click()
            updated_four = json.loads(four_json.input_value())
            expected_four = json.loads(json.dumps(direct_four))
            expected_four["project"]["routes"][0]["waypoints"][0].update(x=moved_x, y=moved_y)
            assert updated_four == expected_four, (updated_four, expected_four)
            via_marker = four_view.locator("[data-common-four-via]")
            expect(via_marker).to_have_count(1)
            assert float(via_marker.get_attribute("cx")) == moved_x
            assert float(via_marker.get_attribute("cy")) == -moved_y
            # Exact numeric revision must still commit the precise coordinate independent of screen resolution.
            tht_page.locator("#common-four-route").select_option(route["id"])
            tht_page.locator("#common-four-edit-route").click()
            point_select.select_option("0")
            assert float(tht_page.locator("#common-four-point-x").input_value()) == moved_x
            assert float(tht_page.locator("#common-four-point-y").input_value()) == moved_y
            tht_page.locator("#common-four-point-x").fill("1.25")
            tht_page.locator("#common-four-point-y").fill("4.25")
            tht_page.locator("#common-four-move-point").click()
            assert json.loads(four_json.input_value()) == updated_four
            tht_page.locator("#common-four-add-route").click()
            expected_four["project"]["routes"][0]["waypoints"][0].update(x=1.25, y=4.25)
            updated_four = json.loads(four_json.input_value())
            assert updated_four == expected_four, (updated_four, expected_four)
            expect(via_marker).to_have_attribute("cx", "1.25")
            expect(via_marker).to_have_attribute("cy", "-4.25")
            # Removing the only layer-transition via is a draft operation; cancel restores it.
            tht_page.locator("#common-four-route").select_option(route["id"])
            tht_page.locator("#common-four-edit-route").click()
            point_select.select_option("0")
            tht_page.locator("#common-four-delete-point").click()
            assert json.loads(four_json.input_value()) == updated_four
            tht_page.locator("#common-four-cancel").click()
            assert json.loads(four_json.input_value()) == updated_four
            tht_page.locator("#common-four-click-route").uncheck()
            four_json.fill(json.dumps(original_four))
            # Playwright does not classify the fieldset itself as a disabled control.
            expect(route_controls).to_have_attribute("disabled", "")
            expect(tht_page.locator("#common-four-add-route")).to_be_disabled()
            expect(pad_mode).to_be_disabled()
            tht_page.locator("#common-four-apply").click()
            assert json.loads(four_json.input_value()) == original_four
            expect(tht_page.locator("#common-four-add-route")).to_be_enabled()
            expect(pad_mode).to_be_enabled()
            four_doc["project"]["routes"][0]["layer"] = "inner1"
            four_json.fill(json.dumps(four_doc))
            expect(four_save).to_be_disabled()
            expect(four_board).to_be_disabled()
            tht_page.locator("#common-four-apply").click()
            expect(four_view.locator('[data-common-four-segment][data-layer="inner1"]')).to_have_count(1)
            expect(four_save).to_be_enabled()
            tht_page.locator("#common-four-view-layer").select_option("inner2")
            expect(four_view.locator("[data-common-four-segment]")).to_have_count(0)
            expect(four_view.locator("[data-common-four-pad]")).to_have_count(6)
            tht_page.locator("#common-four-view-layer").select_option("inner1")
            with tht_page.expect_download() as four_pcb:
                four_board.click()
            assert '(layer "In1.Cu")' in Path(four_pcb.value.path()).read_text()
            bad_four = json.loads(json.dumps(four_doc))
            bad_four["project"]["routes"][0]["layer"] = "inner3"
            four_json.fill(json.dumps(bad_four))
            tht_page.locator("#common-four-apply").click()
            expect(tht_page.locator("#common-four-status")).to_contain_text("拒否")
            expect(four_view.locator('[data-common-four-segment][data-layer="inner1"]')).to_have_count(1)
            expect(four_save).to_be_disabled()
            tht_page.locator("#common-four-reset").click()
            assert json.loads(four_json.input_value()) == four_doc
            four_doc["project"]["zones"] = [
                {"id": "Z1", "net": four_doc["project"]["nets"][0]["name"], "layer": "inner2",
                 "clearance": .25, "bounds": {"xMin": -3, "yMin": -3, "xMax": 3, "yMax": 3}}]
            four_json.fill(json.dumps(four_doc))
            tht_page.locator("#common-four-apply").click()
            tht_page.locator("#common-four-view-layer").select_option("inner2")
            expect(four_view.locator('[data-common-four-zone="Z1"]')).to_have_count(1)
            expect(four_board).to_be_disabled()
            # Combined working copy must retain zones and existing copper, including inner layers.
            tht_page.locator("#common-silk-panel > summary").click()
            tht_page.locator("#common-silk-copy-four").click()
            combined_status = tht_page.locator("#common-silk-status")
            expect(combined_status).to_contain_text("未充填ゾーン 1")
            expect(tht_page.locator("#common-silk-board")).to_be_disabled()
            tht_page.locator("#common-silk-view").select_option("inner2")
            expect(tht_page.locator("#common-silk-preview [data-common-silk-zone]")).to_have_count(1)
            tht_page.locator("#common-silk-zone-select").select_option("Z1")
            tht_page.locator("#common-silk-zone-clearance").fill(".35")
            tht_page.locator("#common-silk-zone-submit").click()
            tht_page.locator("#common-silk-view").select_option("all")
            tht_page.locator("#common-silk-submit").click()
            expect(tht_page.locator("#common-silk-preview [data-common-silk-stroke]")).to_have_count(1)
            with tht_page.expect_download() as combined_saved:
                tht_page.locator("#common-silk-save").click()
            combined_doc = json.loads(Path(combined_saved.value.path()).read_text())
            assert combined_doc["project"]["zones"][0]["clearance"] == .35
            assert combined_doc["project"]["routes"] == four_doc["project"]["routes"]
            assert combined_doc["evidence"] == four_doc["evidence"]
            # Unified route controls must operate on the artwork copy, not the four-layer source.
            route = combined_doc["project"]["routes"][0]
            tht_page.locator("#common-silk-route").select_option(route["id"])
            expect(tht_page.locator("#common-silk-route-from")).to_be_disabled()
            candidate_check = tht_page.locator("#common-silk-route-check")
            candidate_status = tht_page.locator("#common-silk-route-check-status")
            candidate_check.click()
            expect(candidate_status).to_contain_text("未確定候補を含む全体")
            expect(candidate_status).to_contain_text("独立DRCではありません")
            expect(candidate_status).to_contain_text("0.2 mm")
            assert "候補検査未完了:" not in candidate_status.inner_text()
            with tht_page.expect_download() as candidate_saved:
                tht_page.locator("#common-silk-save").click()
            assert json.loads(Path(candidate_saved.value.path()).read_text()) == combined_doc
            # Both committed and candidate reports count physical holes, not copper layers.
            via_rule_status = tht_page.locator("#common-silk-via-rule-status")
            rule_drill = tht_page.locator("#common-silk-rule-drill")
            hole_count = sum("via" in w for r in combined_doc["project"]["routes"] for w in r["waypoints"])
            expect(via_rule_status).to_contain_text(f"{hole_count} 穴")
            expect(candidate_status).to_contain_text(f"{hole_count} 穴")
            rule_drill.fill("1")
            expect(candidate_status).to_have_text("候補未検査")
            expect(via_rule_status).to_contain_text("最小穴径 1")
            candidate_check.click()
            expect(candidate_status).to_contain_text("最小穴径 1")
            rule_drill.fill(".3")
            expect(candidate_status).to_have_text("候補未検査")
            candidate_points = tht_page.locator("#common-silk-route-points")
            candidate_points.fill("invalid")
            expect(candidate_status).to_have_text("候補未検査")
            candidate_check.click()
            expect(candidate_status).to_contain_text("候補検査未完了:")
            candidate_points.fill(json.dumps(route["waypoints"]))
            candidate_check.click()
            expect(candidate_status).to_contain_text("0.2 mm")
            tht_page.locator("#common-silk-clearance").fill(".4")
            expect(candidate_status).to_have_text("候補未検査")
            candidate_check.click()
            expect(candidate_status).to_contain_text("0.4 mm")
            tht_page.locator("#common-silk-clearance").fill(".2")
            tht_page.locator("#common-silk-route-submit").click()
            expect(candidate_status).to_have_text("候補未検査")
            expect(combined_status).to_contain_text("未充填ゾーン 1")
            tht_page.locator("#common-silk-component").select_option(route["from"]["ref"])
            tht_page.locator("#common-silk-place").click()
            expect(combined_status).to_contain_text("拒否")
            tht_page.locator("#common-silk-route").select_option(route["id"])
            tht_page.locator("#common-silk-route-remove").click()
            expect(combined_status).to_contain_text("未充填ゾーン 1")
            with tht_page.expect_download() as without_route:
                tht_page.locator("#common-silk-save").click()
            detached = json.loads(Path(without_route.value.path()).read_text())
            assert len(detached["project"]["routes"]) == len(combined_doc["project"]["routes"]) - 1
            for field in ("zones", "silkscreen", "nets", "components"):
                assert detached["project"][field] == combined_doc["project"][field]
            assert detached["evidence"] == combined_doc["evidence"]
            assert json.loads(four_json.input_value()) == four_doc
            tht_page.locator("#common-silk-undo").click()
            with tht_page.expect_download() as undone:
                tht_page.locator("#common-silk-save").click()
            assert json.loads(Path(undone.value.path()).read_text()) == combined_doc
            tht_page.locator("#common-silk-redo").click()
            with tht_page.expect_download() as redone:
                tht_page.locator("#common-silk-save").click()
            assert json.loads(Path(redone.value.path()).read_text()) == detached
            tht_page.locator("#common-silk-undo").click()
            batch = tht_page.locator("#common-silk-batch")
            remove = {"type": "remove-route", "id": route["id"]}
            batch.fill(json.dumps([remove, {"type": "remove-route", "id": "missing"}]))
            tht_page.locator("#common-silk-batch-submit").click()
            expect(combined_status).to_contain_text("edit 2 rejected")
            expect(tht_page.locator("#common-silk-redo")).to_be_enabled()
            with tht_page.expect_download() as rejected:
                tht_page.locator("#common-silk-save").click()
            assert json.loads(Path(rejected.value.path()).read_text()) == combined_doc
            batch.fill(json.dumps([remove]))
            tht_page.locator("#common-silk-batch-submit").click()
            expect(combined_status).to_contain_text("未充填ゾーン 1")
            expect(tht_page.locator("#common-silk-redo")).to_be_disabled()
            with tht_page.expect_download() as batched:
                tht_page.locator("#common-silk-save").click()
            assert json.loads(Path(batched.value.path()).read_text()) == detached
            # Graphical staging uses the SVG screen transform, not CSS pixel ratios.
            mode = tht_page.locator("#common-silk-graphic-mode")
            graph = tht_page.locator("#common-silk-preview")
            graphic_status = tht_page.locator("#common-silk-graphic-status")
            tht_page.locator("#common-silk-view").select_option("all")
            tht_page.locator("#common-silk-component").select_option(route["from"]["ref"])
            def click_graph_point(x, y):
                client = graph.evaluate("(svg, p) => { const q = new DOMPoint(p[0], -p[1]).matrixTransform(svg.getScreenCTM()); return {clientX:q.x, clientY:q.y}; }", [x, y])
                graph.locator("rect").first.dispatch_event("click", client)
            def click_graph_pad(pin):
                key = json.dumps({"ref": pin["ref"], "pin": pin["pin"]}, separators=(",", ":"))
                pads = graph.locator("[data-common-silk-pad]")
                idx = pads.evaluate_all("(pads, key) => pads.findIndex(p => p.getAttribute('data-common-silk-pad') === key)", key)
                assert idx >= 0
                pads.nth(idx).click()
            mode.select_option("place")
            click_graph_point(.5, .75)
            expect(tht_page.locator("#common-silk-pcb-x")).to_have_value("0.5")
            expect(tht_page.locator("#common-silk-pcb-y")).to_have_value("0.75")
            tht_page.locator("#common-silk-graphic-cancel").click()
            expect(mode).to_have_value("none")
            original_component = next(c for c in detached["project"]["components"] if c["ref"] == route["from"]["ref"])
            assert float(tht_page.locator("#common-silk-pcb-x").input_value()) == original_component["pcb"]["x"]
            mode.select_option("route")
            click_graph_pad(route["from"])
            click_graph_pad(route["from"])
            expect(graphic_status).to_contain_text("図上指定拒否")
            click_graph_point(.5, .75)
            assert json.loads(tht_page.locator("#common-silk-route-points").input_value()) == [{"x": .5, "y": .75}]
            expect(graph.locator("[data-common-silk-draft-route]")).to_have_count(1)
            click_graph_pad(route["to"])
            expect(graphic_status).to_contain_text("終点")
            with tht_page.expect_download() as staged:
                tht_page.locator("#common-silk-save").click()
            assert json.loads(Path(staged.value.path()).read_text()) == detached
            tht_page.locator("#common-silk-graphic-cancel").click()
            expect(graph.locator("[data-common-silk-draft-route]")).to_have_count(0)
            expect(tht_page.locator("#common-silk-route-points")).to_have_value("[]")
            mode.select_option("route")
            click_graph_pad(route["from"])
            click_graph_pad(route["to"])
            # Reuse the original known-valid geometry, including any via waypoints.
            tht_page.locator("#common-silk-route-layer").select_option(route["layer"])
            tht_page.locator("#common-silk-route-width").fill(str(route["width"]))
            tht_page.locator("#common-silk-route-points").fill(json.dumps(route["waypoints"]))
            candidate_check.click()
            expect(candidate_status).to_contain_text("0.2 mm")
            assert "候補検査未完了:" not in candidate_status.inner_text()
            with tht_page.expect_download() as new_candidate_saved:
                tht_page.locator("#common-silk-save").click()
            assert json.loads(Path(new_candidate_saved.value.path()).read_text()) == detached
            tht_page.locator("#common-silk-route-submit").click()
            expect(mode).to_have_value("none")
            with tht_page.expect_download() as graphical:
                tht_page.locator("#common-silk-save").click()
            graphical_doc = json.loads(Path(graphical.value.path()).read_text())
            assert len(graphical_doc["project"]["routes"]) == len(detached["project"]["routes"]) + 1
            assert any(all(v == candidate[k] for k, v in route.items() if k != "id") for candidate in graphical_doc["project"]["routes"])
            for field in ("zones", "silkscreen", "nets", "components"):
                assert graphical_doc["project"][field] == detached["project"][field]
            assert graphical_doc["evidence"] == detached["evidence"]
            tht_page.locator("#common-silk-undo").click()
            with tht_page.expect_download() as graph_undone:
                tht_page.locator("#common-silk-save").click()
            assert json.loads(Path(graph_undone.value.path()).read_text()) == detached
            tht_page.once("dialog", lambda dialog: dialog.accept())
            tht_page.locator("#common-silk-load").set_input_files(combined_saved.value.path())
            expect(tht_page.locator("#common-silk-route").locator("option")).to_have_count(len(combined_doc["project"]["routes"]) + 1)
            expect(tht_page.locator("#common-silk-undo")).to_be_disabled()
            expect(tht_page.locator("#common-silk-redo")).to_be_disabled()
            # Real pointer drag keeps the grabbed pad offset and never changes the document until submit.
            def drag_graph_pad(pin, dx, dy):
                key = json.dumps({"ref": pin["ref"], "pin": pin["pin"]}, separators=(",", ":"))
                pad = graph.locator("[data-common-silk-pad]")
                idx = pad.evaluate_all("(pads, key) => pads.findIndex(p => p.getAttribute('data-common-silk-pad') === key)", key)
                assert idx >= 0
                pad = pad.nth(idx)
                pad.scroll_into_view_if_needed()
                coords = pad.evaluate("""(pad, delta) => {
                    const r = pad.getBoundingClientRect(), svg = pad.ownerSVGElement;
                    const x = r.x+r.width/2, y = r.y+r.height/2;
                    const m = svg.getScreenCTM();
                    return [x,y,x+m.a*delta[0]-m.c*delta[1],y+m.b*delta[0]-m.d*delta[1]];
                }""", [dx, dy])
                tht_page.mouse.move(coords[0], coords[1])
                tht_page.mouse.down()
                tht_page.mouse.move(coords[2], coords[3], steps=5)
                tht_page.mouse.up()

            mode.select_option("drag")
            click_graph_pad(route["from"])
            expect(graphic_status).to_contain_text("接続配線")
            ref = route["from"]["ref"]
            attached = [r for r in combined_doc["project"]["routes"] if ref in (r["from"]["ref"], r["to"]["ref"])]
            batch.fill(json.dumps([{"type": "remove-route", "id": r["id"]} for r in attached]))
            tht_page.locator("#common-silk-batch-submit").click()
            with tht_page.expect_download() as drag_source:
                tht_page.locator("#common-silk-save").click()
            drag_doc = json.loads(Path(drag_source.value.path()).read_text())
            assert not any(ref in (r["from"]["ref"], r["to"]["ref"]) for r in drag_doc["project"]["routes"])
            original = next(c["pcb"] for c in drag_doc["project"]["components"] if c["ref"] == ref)
            dx = -1 if original["x"] > 0 else 1
            expected_x = math.floor((original["x"] + dx)*4+.5)/4
            expected_y = math.floor(original["y"]*4+.5)/4
            for cancel in (True, False):
                mode.select_option("drag")
                drag_graph_pad(route["from"], dx, 0)
                expect(graphic_status).to_contain_text("配置候補")
                assert float(tht_page.locator("#common-silk-pcb-x").input_value()) == expected_x
                assert float(tht_page.locator("#common-silk-pcb-y").input_value()) == expected_y
                assert graph.locator("[data-common-silk-drag-pad]").count() > 0
                with tht_page.expect_download() as drag_staged:
                    tht_page.locator("#common-silk-save").click()
                assert json.loads(Path(drag_staged.value.path()).read_text()) == drag_doc
                if cancel:
                    graph.press("Escape")
                    expect(mode).to_have_value("none")
                    expect(graph.locator("[data-common-silk-drag-pad]")).to_have_count(0)
                    assert float(tht_page.locator("#common-silk-pcb-x").input_value()) == original["x"]
                else:
                    tht_page.locator("#common-silk-place").click()
                    expect(mode).to_have_value("none")
                    with tht_page.expect_download() as drag_committed:
                        tht_page.locator("#common-silk-save").click()
                    expected = json.loads(json.dumps(drag_doc))
                    next(c["pcb"] for c in expected["project"]["components"] if c["ref"] == ref).update(x=expected_x, y=expected_y)
                    assert json.loads(Path(drag_committed.value.path()).read_text()) == expected
                    tht_page.locator("#common-silk-undo").click()
                    with tht_page.expect_download() as drag_undone:
                        tht_page.locator("#common-silk-save").click()
                    assert json.loads(Path(drag_undone.value.path()).read_text()) == drag_doc
            tht_page.once("dialog", lambda dialog: dialog.accept())
            tht_page.locator("#common-silk-load").set_input_files(combined_saved.value.path())
            expect(tht_page.locator("#common-silk-route").locator("option")).to_have_count(len(combined_doc["project"]["routes"]) + 1)
            expect(tht_page.locator("#common-silk-undo")).to_be_disabled()
            expect(tht_page.locator("#common-silk-redo")).to_be_disabled()
            # Existing-route graphical edits are staged and cancellation restores the exact form.
            tht_page.locator("#common-silk-route").select_option(route["id"])
            mode.select_option("edit-route")
            route_points = tht_page.locator("#common-silk-route-points")
            original_points = json.loads(route_points.input_value())
            assert original_points == route["waypoints"]
            click_graph_point(.5, .75)
            staged_points = json.loads(route_points.input_value())
            assert staged_points == original_points + [{"x": .5, "y": .75}]
            handles = graph.locator("[data-common-silk-waypoint]")
            expect(handles).to_have_count(len(staged_points))
            handles.last.dispatch_event("click")
            expect(graphic_status).to_contain_text("移動先")
            click_graph_point(.75, 1)
            assert json.loads(route_points.input_value()) == original_points + [{"x": .75, "y": 1}]
            with tht_page.expect_download() as existing_staged:
                tht_page.locator("#common-silk-save").click()
            assert json.loads(Path(existing_staged.value.path()).read_text()) == combined_doc
            tht_page.locator("#common-silk-graphic-cancel").click()
            assert json.loads(route_points.input_value()) == original_points
            expect(handles).to_have_count(0)
            expect(mode).to_have_value("none")
            # Changing modes also discards staged geometry, without changing the document.
            mode.select_option("edit-route")
            click_graph_point(.5, .75)
            mode.select_option("none")
            assert json.loads(route_points.input_value()) == original_points
            expect(tht_page.locator("#common-silk-undo")).to_be_disabled()
            # One-shot via staging uses the same geometry checks as the route model.
            via_next = tht_page.locator("#common-silk-via-next")
            via_layer = tht_page.locator("#common-silk-via-layer")
            via_diameter = tht_page.locator("#common-silk-via-diameter")
            via_drill = tht_page.locator("#common-silk-via-drill")
            mode.select_option("edit-route")
            expect(via_layer).to_be_enabled()
            terminal_layer = route["layer"]
            for waypoint in original_points:
                if "via" in waypoint:
                    terminal_layer = waypoint["via"]["toLayer"]
            via_layer.select_option(terminal_layer)
            via_next.check()
            click_graph_point(.5, .75)
            expect(graphic_status).to_contain_text("図上指定拒否")
            assert json.loads(route_points.input_value()) == original_points
            expect(via_next).to_be_checked()
            via_layer.select_option("bottom" if terminal_layer != "bottom" else "top")
            via_diameter.fill(".6")
            via_drill.fill(".6")
            click_graph_point(.5, .75)
            expect(graphic_status).to_contain_text("図上指定拒否")
            assert json.loads(route_points.input_value()) == original_points
            via_drill.fill(".3")
            click_graph_point(.5, .75)
            expect(via_next).not_to_be_checked()
            destination = via_layer.input_value()
            assert json.loads(route_points.input_value()) == original_points + [
                {"x": .5, "y": .75, "via": {"diameter": .6, "drill": .3, "toLayer": destination}}]
            expect(graph.locator("[data-common-silk-draft-via]")).to_have_count(
                sum("via" in point for point in original_points) + 1)
            via_next.check()
            tht_page.locator("#common-silk-route-submit").click()
            expect(combined_status).to_contain_text("拒否")
            with tht_page.expect_download() as via_staged:
                tht_page.locator("#common-silk-save").click()
            assert json.loads(Path(via_staged.value.path()).read_text()) == combined_doc
            tht_page.locator("#common-silk-graphic-cancel").click()
            assert json.loads(route_points.input_value()) == original_points
            expect(via_next).not_to_be_checked()
            expect(graph.locator("[data-common-silk-draft-via]")).to_have_count(0)
            # The new-route path also accepts one-shot via geometry after the first pad.
            mode.select_option("route")
            tht_page.locator("#common-silk-route-layer").select_option("top")
            click_graph_pad(route["from"])
            via_layer.select_option("inner2")
            via_next.check()
            click_graph_point(.5, .75)
            assert json.loads(route_points.input_value()) == [
                {"x": .5, "y": .75, "via": {"diameter": .6, "drill": .3, "toLayer": "inner2"}}]
            expect(graph.locator("[data-common-silk-draft-via]")).to_have_count(1)
            tht_page.locator("#common-silk-graphic-cancel").click()
            assert json.loads(route_points.input_value()) == []
            # Synthetic service tests exercise real browser ZIP validation, not KiCad geometry.
            import hashlib
            import io
            import zipfile
            def exercise_combined_download(expected):
                url = "**/api/common-zoned-silk-plots"
                state = {"bad": False, "posts": 0}
                four = expected["project"]["schemaVersion"] == 4
                digest = lambda data: hashlib.sha256(data).hexdigest()
                encoded = lambda value: json.dumps(value).encode("utf8")
                def combined_route(route):
                    if route.request.method == "GET":
                        route.fulfill(json={"service": "pcbwb-common-zoned-silk-plots-v1",
                            "orderReady": False, "copperLayers": [2, 4], "localEvidenceOptIn": True,
                            "assemblyVerified": False, "silkQualified": False})
                        return
                    raw = route.request.post_data_buffer
                    request = json.loads(raw)
                    assert request == {"document": expected, "localEvidence": False}
                    state["posts"] += 1
                    payload = {name: b"synthetic" for name in ("bare.kicad_pcb", "reference.kicad_pcb",
                        "reference.kicad_dru", "DO_NOT_ORDER.txt")}
                    payload["design.json"] = encoded(expected)
                    payload["drc.json"] = encoded({"violations": [], "unconnected_items": []})
                    def plot(name):
                        path = "plots/reference-" + name
                        payload[path] = b"synthetic"
                        return {"file": path.split("/")[1], "sha256": digest(payload[path])}
                    layers = {"top": "F.Cu", "bottom": "B.Cu"}
                    if four:
                        layers.update({"inner1": "In1.Cu", "inner2": "In2.Cu"})
                    parity = [{"id": z["id"], "net": z["net"], "layer": layers[z["layer"]],
                               "filledPolygons": 1} for z in expected["project"]["zones"]]
                    copper = {l: {**plot(l), "regions": sum(z["layer"] == l for z in parity)}
                              for l in layers.values()}
                    legend = {}
                    for side, layer in [("Top", "top"), ("Bot", "bottom")]:
                        name = "legend/reference-" + side
                        payload[name] = b"synthetic"
                        legend[side] = {"file": name, "side": side, "sha256": digest(payload[name]),
                            "strokes": sum(s["layer"] == layer for s in expected["project"]["silkscreen"]),
                            "silkQualified": False, "orderReady": False}
                    if state["bad"]:
                        legend["Top"]["strokes"] += 1
                    manifest = {"format": "pcbwb-common-zoned-silk-review", "version": 1,
                        "scope": "filled-board-silk-plot-review-only", "copperLayers": 4 if four else 2,
                        "localEvidence": False, "gerberVerified": True, "silkQualified": False,
                        "sourceModelParityVerified": False, "partIdentityVerified": False,
                        "assemblyVerified": False, "orderReady": False, "zoneParity": parity,
                        "drc": {"errors": 0, "unconnected": 0},
                        "plotEvidence": {"filledBoardSha256": digest(payload["reference.kicad_pcb"]),
                            "drill": {**plot("drill"), "orderReady": False, "platingQualified": False},
                            "gerber": {"orderReady": False, "outlineGeometryVerified": True,
                                "layers": copper, "maskGeometry": {l: plot(l) for l in ("F.Mask", "B.Mask")},
                                "outlineIdentity": plot("outline"), "frontPasteGeometry": plot("paste")},
                            "silkscreenParity": legend}}
                    manifest["files"] = {n: {"bytes": len(v), "sha256": digest(v)} for n, v in payload.items()}
                    payload["review-manifest.json"] = encoded(manifest)
                    out = io.BytesIO()
                    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as bundle:
                        for name, data in payload.items():
                            bundle.writestr(name, data)
                    body = out.getvalue()
                    route.fulfill(body=body, headers={"Content-Type": "application/zip",
                        "X-PCBWB-Source-SHA256": digest(raw), "X-PCBWB-Bundle-SHA256": digest(body)})
                tht_page.route(url, combined_route)
                button = tht_page.locator("#common-silk-plots")
                status = tht_page.locator("#common-silk-plots-status")
                try:
                    expect(button).to_be_enabled()
                    with tht_page.expect_download() as result:
                        button.click()
                    expect(status).to_contain_text("統合製造参考ZIP取得")
                    assert "DO-NOT-ORDER" in result.value.suggested_filename
                    with zipfile.ZipFile(result.value.path()) as bundle:
                        assert json.loads(bundle.read("design.json")) == expected
                    state["bad"] = True
                    button.click()
                    expect(status).to_contain_text("取得不可")
                    expect(button).to_be_enabled()
                    assert state["posts"] == 2
                finally:
                    tht_page.unroute(url, combined_route)
            exercise_combined_download(combined_doc)
            assert json.loads(four_json.input_value()) == four_doc
            tht_page.once("dialog", lambda dialog: dialog.accept())
            tht_page.locator("#common-silk-load").set_input_files(combined_saved.value.path())
            expect(combined_status).to_contain_text("未充填ゾーン 1")
            tht_page.locator("#common-silk-zone-select").select_option("Z1")
            tht_page.locator("#common-silk-zone-remove").click()
            expect(combined_status).to_contain_text("未充填ゾーン 0")
            expect(tht_page.locator("#common-silk-plots")).to_be_disabled()
            expect(tht_page.locator("#common-silk-board")).to_be_enabled()
            expect(tht_page.locator("#common-silk-preview [data-common-silk-stroke]")).to_have_count(1)
            assert json.loads(four_json.input_value()) == four_doc
            tht_page.locator("#common-silk-panel > summary").click()
            # Actual browser rendering with synthetic same-origin four-layer response.
            import hashlib as four_hashlib
            four_url = "**/api/common-four-layer-zone-preview"
            four_state = {"bad": False}
            def four_fill_route(route):
                if route.request.method == "GET":
                    route.fulfill(json={"service": "pcbwb-common-four-layer-zone-preview-v1",
                                        "orderReady": False, "copperLayers": 4,
                                        "previewOnly": True, "localEvidenceOptIn": True})
                    return
                raw = route.request.post_data_buffer
                request = json.loads(raw)
                assert request["localEvidence"] is False
                assert request["document"] == four_doc
                route.fulfill(json={"format": "pcbwb-common-four-layer-zone-preview", "version": 1,
                    "orderReady": False, "localEvidence": False,
                    "requestSha256": "0"*64 if four_state["bad"] else four_hashlib.sha256(raw).hexdigest(),
                    "designSha256": "1"*64, "filledBoardSha256": "2"*64, "manifestSha256": "3"*64,
                    "zones": [{**{k: z[k] for k in ("id", "net", "layer")},
                               "contours": [[[-1,-1],[1,-1],[1,1],[-1,1]]]}
                              for z in request["document"]["project"]["zones"]]})
            tht_page.route(four_url, four_fill_route)
            four_fill = tht_page.locator("#common-four-fill-run")
            four_fill_status = tht_page.locator("#common-four-fill-status")
            filled = four_view.locator("[data-common-four-filled-zone]")
            four_fill.click()
            expect(four_fill_status).to_contain_text("1 件の充填形状")
            expect(filled).to_have_count(1)
            expect(filled).to_have_attribute("data-layer", "inner2")
            tht_page.locator("#common-four-view-layer").select_option("inner1")
            expect(filled).to_have_count(0)
            tht_page.locator("#common-four-view-layer").select_option("all")
            expect(filled).to_have_count(1)
            tht_page.locator("#common-four-fill-clear").click()
            expect(filled).to_have_count(0)
            four_state["bad"] = True
            four_fill.click()
            expect(four_fill_status).to_contain_text("充填不可")
            expect(filled).to_have_count(0)
            four_state["bad"] = False
            four_fill.click()
            expect(filled).to_have_count(1)
            four_json.fill(json.dumps(four_doc))
            expect(filled).to_have_count(0)
            expect(four_fill).to_be_disabled()
            tht_page.locator("#common-four-apply").click()
            expect(four_fill).to_be_enabled()
            expect(four_fill_status).to_contain_text("充填未実行")
            tht_page.unroute(four_url)
            # Synthetic transport + real browser ZIP verification; actual KiCad
            # plot geometry is covered by the manufacturing workflow.
            import io
            import zipfile
            four_plot_url = "**/api/common-four-layer-zone-plots"
            four_plot_state = {"bad": True}
            def four_plot_route(route):
                if route.request.method == "GET":
                    route.fulfill(json={"service": "pcbwb-common-four-layer-zone-plots-v1",
                                        "orderReady": False, "copperLayers": 4, "gerberLayers": 8,
                                        "localEvidenceOptIn": True, "assemblyVerified": False, "manifestFiles": 15})
                    return
                raw = route.request.post_data_buffer
                request = json.loads(raw)
                assert request == {"document": four_doc, "localEvidence": False}
                def encode(v):
                    return json.dumps(v).encode()
                def sha(v):
                    return four_hashlib.sha256(v).hexdigest()
                payload = {"design.json": encode(request["document"]), "bare.kicad_pcb": b"bare",
                           "reference.kicad_pcb": b"filled", "reference.kicad_dru": b"rules",
                           "drc.json": encode({"violations": [], "unconnected_items": []}),
                           "DO_NOT_ORDER.txt": b"DO NOT ORDER"}
                def audit(name):
                    filename = "reference-" + name
                    payload["plots/" + filename] = name.encode()
                    return {"file": filename, "sha256": sha(name.encode())}
                layers = {layer: {**audit(layer), "regions": int(layer == "In2.Cu")}
                          for layer in ("F.Cu", "In1.Cu", "In2.Cu", "B.Cu")}
                gerber = {"orderReady": False, "outlineGeometryVerified": True, "layers": layers,
                          "maskGeometry": {k: audit(k) for k in ("F.Mask", "B.Mask")},
                          "outlineIdentity": audit("Edge.Cuts"), "frontPasteGeometry": audit("F.Paste")}
                drill = {**audit("drill"), "orderReady": False, "platingQualified": False}
                manifest = {"format": "pcbwb-common-four-layer-zone-fill-review", "version": 1,
                            "scope": "filled-board-plot-review-only", "localEvidence": False,
                            "gerberVerified": True, "sourceModelParityVerified": False,
                            "partIdentityVerified": False, "assemblyVerified": False, "orderReady": False,
                            "files": {n: {"bytes": len(v), "sha256": sha(v)} for n, v in payload.items()},
                            "drc": {"errors": 0, "unconnected": 0},
                            "zoneParity": [{"id": "Z1", "net": four_doc["project"]["zones"][0]["net"],
                                            "layer": "In2.Cu", "filledPolygons": 1}],
                            "plotEvidence": {"filledBoardSha256": sha(payload["reference.kicad_pcb"]),
                                             "drill": drill, "gerber": gerber}}
                stream = io.BytesIO()
                with zipfile.ZipFile(stream, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                    for n, v in payload.items():
                        archive.writestr(n, v)
                    archive.writestr("review-manifest.json", encode(manifest))
                body = stream.getvalue()
                route.fulfill(body=body, headers={"Content-Type": "application/zip",
                              "X-PCBWB-Source-SHA256": sha(raw),
                              "X-PCBWB-Bundle-SHA256": "0"*64 if four_plot_state["bad"] else sha(body)})
            tht_page.route(four_plot_url, four_plot_route)
            four_plots = tht_page.locator("#common-four-plots")
            four_plot_status = tht_page.locator("#common-four-plots-status")
            four_plots.click()
            expect(four_plot_status).to_contain_text("取得不可")
            four_plot_state["bad"] = False
            with tht_page.expect_download() as four_zip:
                four_plots.click()
            assert four_zip.value.suggested_filename == "PCBWB-COMMON-FOUR-LAYER-ZONED-DO-NOT-ORDER.zip"
            expect(four_plot_status).to_contain_text("4層銅箔参考ZIP取得")
            with zipfile.ZipFile(four_zip.value.path()) as archive:
                assert len(archive.namelist()) == 16
                assert json.loads(archive.read("design.json")) == four_doc
            four_json.fill(json.dumps(four_doc))
            expect(four_plots).to_be_disabled()
            expect(four_plot_status).to_contain_text("未取得")
            tht_page.locator("#common-four-apply").click()
            expect(four_plots).to_be_enabled()
            tht_page.unroute(four_plot_url)
            with tht_page.expect_download() as four_saved:
                four_save.click()
            assert json.loads(Path(four_saved.value.path()).read_text()) == four_doc
            with tht_page.expect_download() as unchanged_two:
                tht_page.locator("#mixed-save").click()
            assert json.loads(Path(unchanged_two.value.path()).read_text()) == created_doc
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            tht_page.locator("#common-four-panel > summary").click()

            # Common copper preview: synthetic transport, real browser SVG and edit invalidation.
            import hashlib as fill_hashlib
            zone_doc = json.loads(json.dumps(created_doc))
            net = zone_doc["project"]["nets"][0]["name"]
            zone_doc["project"]["zones"] = [
                {"id": "Z1", "net": net, "layer": "top", "clearance": .25,
                 "bounds": {"xMin": -3, "yMin": -3, "xMax": 3, "yMax": 3}},
                {"id": "Z2", "net": net, "layer": "bottom", "clearance": .25,
                 "bounds": {"xMin": -3, "yMin": -3, "xMax": 3, "yMax": 3}},
            ]
            tht_page.locator("#mixed-load").set_input_files({
                "name": "zoned.json", "mimeType": "application/json",
                "buffer": json.dumps(zone_doc).encode("utf8")})
            expect(tht_page.locator("#mixed-preview [data-mixed-zone]")).to_have_count(2)
            tht_page.locator("#common-silk-panel > summary").click()
            tht_page.once("dialog", lambda dialog: dialog.accept())
            tht_page.locator("#common-silk-copy-two").click()
            expect(combined_status).to_contain_text("未充填ゾーン 2")
            # Native option.disabled is authoritative; this pinned Playwright
            # version's enabled matcher does not classify HTML option elements.
            for control, legal in (("zone-layer", ("top", "bottom")),
                                   ("view", ("all", "top", "bottom"))):
                select = tht_page.locator("#common-silk-" + control)
                assert select.evaluate("(el) => [...el.options].filter(o => !o.disabled).map(o => o.value)") == list(legal)
                assert select.input_value() in legal
                for layer in ("inner1", "inner2"):
                    option = select.locator(f"option[value={layer}]")
                    assert option.evaluate("(el) => el.disabled") is True
            tht_page.locator("#common-silk-zone-layer").select_option("top")
            tht_page.locator("#common-silk-zone-submit").click()
            expect(combined_status).to_contain_text("未充填ゾーン 3")
            tht_page.locator("#common-silk-submit").click()
            expect(tht_page.locator("#common-silk-preview [data-common-silk-stroke]")).to_have_count(1)
            with tht_page.expect_download() as combined_two_saved:
                tht_page.locator("#common-silk-save").click()
            combined_two = json.loads(Path(combined_two_saved.value.path()).read_text())
            assert combined_two["project"]["zones"][:2] == zone_doc["project"]["zones"]
            assert combined_two["project"]["routes"] == zone_doc["project"]["routes"]
            assert combined_two["evidence"] == zone_doc["evidence"]
            # Two-layer via has implicit alternating copper layers, no toLayer.
            two_route = combined_two["project"]["routes"][0]
            tht_page.locator("#common-silk-route").select_option(two_route["id"])
            candidate_check.click()
            expect(candidate_status).to_contain_text("0.2 mm")
            assert "候補検査未完了:" not in candidate_status.inner_text()
            with tht_page.expect_download() as two_candidate_saved:
                tht_page.locator("#common-silk-save").click()
            assert json.loads(Path(two_candidate_saved.value.path()).read_text()) == combined_two
            two_holes = sum("via" in w for r in combined_two["project"]["routes"] for w in r["waypoints"])
            expect(via_rule_status).to_contain_text(f"{two_holes} 穴")
            expect(candidate_status).to_contain_text(f"{two_holes} 穴")
            mode.select_option("edit-route")
            expect(candidate_status).to_have_text("候補未検査")
            expect(via_layer).to_be_disabled()
            via_diameter.fill(str(max(.6, two_route["width"])))
            via_drill.fill(".3")
            via_next.check()
            click_graph_point(.5, .75)
            expect(via_next).not_to_be_checked()
            assert json.loads(route_points.input_value()) == two_route["waypoints"] + [
                {"x": .5, "y": .75, "via": {"diameter": max(.6, two_route["width"]), "drill": .3}}]
            tht_page.locator("#common-silk-graphic-cancel").click()
            assert json.loads(route_points.input_value()) == two_route["waypoints"]
            with tht_page.expect_download() as via_two_cancelled:
                tht_page.locator("#common-silk-save").click()
            assert json.loads(Path(via_two_cancelled.value.path()).read_text()) == combined_two
            # Two-layer working copy also stages a real drag without altering the source.
            ref = two_route["from"]["ref"]
            attached = [r for r in combined_two["project"]["routes"] if ref in (r["from"]["ref"], r["to"]["ref"])]
            batch.fill(json.dumps([{"type": "remove-route", "id": r["id"]} for r in attached]))
            tht_page.locator("#common-silk-batch-submit").click()
            with tht_page.expect_download() as two_drag_source:
                tht_page.locator("#common-silk-save").click()
            two_drag_doc = json.loads(Path(two_drag_source.value.path()).read_text())
            assert not any(ref in (r["from"]["ref"], r["to"]["ref"]) for r in two_drag_doc["project"]["routes"])
            original = next(c["pcb"] for c in two_drag_doc["project"]["components"] if c["ref"] == ref)
            tht_page.locator("#common-silk-view").select_option("all")
            mode.select_option("drag")
            drag_graph_pad(two_route["from"], -1 if original["x"] > 0 else 1, 0)
            expect(graphic_status).to_contain_text("配置候補")
            assert graph.locator("[data-common-silk-drag-pad]").count() > 0
            mode.select_option("none")
            expect(graph.locator("[data-common-silk-drag-pad]")).to_have_count(0)
            with tht_page.expect_download() as two_drag_cancelled:
                tht_page.locator("#common-silk-save").click()
            assert json.loads(Path(two_drag_cancelled.value.path()).read_text()) == two_drag_doc
            tht_page.locator("#common-silk-undo").click()
            with tht_page.expect_download() as two_drag_undone:
                tht_page.locator("#common-silk-save").click()
            assert json.loads(Path(two_drag_undone.value.path()).read_text()) == combined_two
            exercise_combined_download(combined_two)
            tht_page.locator("#common-silk-panel > summary").click()
            tht_page.locator("#mixed-fill-run").locator("xpath=ancestor::details[1]").locator("summary").click()
            fill_url = "**/api/common-zone-preview"
            fill_state = {"bad": False}
            def common_fill_route(route):
                if route.request.method == "GET":
                    route.fulfill(json={"service": "pcbwb-common-zone-preview-v1",
                                        "orderReady": False, "copperLayers": 2,
                                        "previewOnly": True, "localEvidenceOptIn": True})
                    return
                raw = route.request.post_data_buffer
                request = json.loads(raw)
                assert request["localEvidence"] is False
                reply = {"format": "pcbwb-common-zone-preview", "version": 1, "orderReady": False,
                         "localEvidence": False, "requestSha256": "0"*64 if fill_state["bad"] else fill_hashlib.sha256(raw).hexdigest(),
                         "designSha256": "1"*64, "filledBoardSha256": "2"*64, "manifestSha256": "3"*64,
                         "zones": [{**{k: z[k] for k in ("id", "net", "layer")},
                                    "contours": [[[-1,-1],[1,-1],[1,1],[-1,1]]]}
                                   for z in request["document"]["project"]["zones"]]}
                route.fulfill(json=reply)
            tht_page.route(fill_url, common_fill_route)
            tht_page.locator("#mixed-fill-run").click()
            expect(tht_page.locator("#mixed-fill-status")).to_contain_text("2 件の充填形状")
            expect(tht_page.locator("#mixed-preview [data-mixed-filled-zone='Z1']")).to_have_count(1)
            expect(tht_page.locator("#mixed-preview [data-mixed-filled-zone='Z2']")).to_have_count(0)
            tht_page.locator("#mixed-fill-layer").select_option("bottom")
            expect(tht_page.locator("#mixed-preview [data-mixed-filled-zone='Z2']")).to_have_count(1)
            fill_state["bad"] = True
            tht_page.locator("#mixed-fill-run").click()
            expect(tht_page.locator("#mixed-fill-status")).to_contain_text("充填不可")
            expect(tht_page.locator("#mixed-preview [data-mixed-filled-zone]")).to_have_count(0)
            fill_state["bad"] = False
            tht_page.locator("#mixed-fill-run").click()
            expect(tht_page.locator("#mixed-preview [data-mixed-filled-zone='Z2']")).to_have_count(1)
            tht_page.locator("#mixed-name").fill("Changed after fill")
            tht_page.locator("#mixed-settings").click()
            expect(tht_page.locator("#mixed-preview [data-mixed-filled-zone]")).to_have_count(0)
            expect(tht_page.locator("#mixed-fill-status")).to_contain_text("充填未実行")
            tht_page.unroute(fill_url)
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            tht_page.locator("#mixed-load").set_input_files(created_path)
            expect(tht_page.locator("#mixed-preview [data-mixed-zone]")).to_have_count(0)
            # Logical interchange is a new draft, not a routed project restore.
            with tht_page.expect_download() as common_netlist:
                tht_page.locator("#mixed-netlist").click()
            netlist_path = Path(common_netlist.value.path())
            logical = json.loads(netlist_path.read_text(encoding="utf8"))
            assert common_netlist.value.suggested_filename == "DO_NOT_ORDER-common-logical-netlist.json"
            assert logical["orderReady"] is False and len(logical["components"]) == 2
            assert len(logical["nets"]) == 1 and "routes" not in logical
            invalid = json.loads(json.dumps(logical))
            invalid["components"][0]["manufacturerPart"] = "wrong"
            tht_page.locator("#mixed-load").set_input_files({
                "name": "invalid.json", "mimeType": "application/json",
                "buffer": json.dumps(invalid).encode("utf8")})
            expect(tht_page.locator("#mixed-status")).to_contain_text("読込拒否")
            with tht_page.expect_download() as unchanged:
                tht_page.locator("#mixed-save").click()
            assert json.loads(Path(unchanged.value.path()).read_text(encoding="utf8")) == created_doc
            tht_page.once("dialog", lambda dialog: dialog.accept())
            tht_page.locator("#mixed-load").set_input_files(netlist_path)
            expect(tht_page.locator("#mixed-status")).to_contain_text("仮配置・未配線")
            with tht_page.expect_download() as rebuilt:
                tht_page.locator("#mixed-save").click()
            rebuilt_doc = json.loads(Path(rebuilt.value.path()).read_text(encoding="utf8"))
            assert rebuilt_doc["project"]["routes"] == []
            assert rebuilt_doc["project"]["schemaVersion"] == 3
            with tht_page.expect_download() as logical_again:
                tht_page.locator("#mixed-netlist").click()
            assert json.loads(Path(logical_again.value.path()).read_text(encoding="utf8")) == logical
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            tht_page.locator("#mixed-load").set_input_files(created_path)
            expect(tht_page.locator("#mixed-preview [data-pad]")).to_have_count(6)
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            expect(tht_page.locator("#mixed-undo")).to_be_disabled()  # await completed reload
            expect(tht_page.locator("#mixed-live-query")).to_have_value("")
            expect(tht_page.locator("#mixed-live-status")).to_have_text("")
            # Direct independent SMD evidence with existing copper.
            tht_page.locator("#mixed-reference-file").locator("xpath=ancestor::details[1]").locator("summary").click()
            reference_path = ROOT / "site" / "reference-c65189.json"
            tht_page.locator("#mixed-reference-file").set_input_files(reference_path)
            # Playwright dismisses unhandled dialogs. Test both deliberate choices.
            tht_page.once("dialog", lambda dialog: dialog.dismiss())
            tht_page.locator("#mixed-reference-import").click()
            expect(tht_page.locator("#mixed-status")).to_contain_text("独立資料追加を取消")
            expect(tht_page.locator("#mixed-part option[value='C65189']")).to_have_count(0)
            expect(tht_page.locator("#mixed-preview [data-pad]")).to_have_count(6)
            expect(tht_page.locator("#mixed-undo")).to_be_disabled()
            with tht_page.expect_download() as canceled_reference:
                tht_page.locator("#mixed-save").click()
            assert json.loads(Path(canceled_reference.value.path()).read_text(encoding="utf8")) == created_doc
            tht_page.once("dialog", lambda dialog: dialog.accept())
            tht_page.locator("#mixed-reference-import").click()
            expect(tht_page.locator("#mixed-status")).to_contain_text("独立参考形状 1 件")
            expect(tht_page.locator("#mixed-part option[value='C65189']")).to_have_count(1)
            expect(tht_page.locator("#mixed-preview [data-pad]")).to_have_count(6)
            tht_page.route(mixed_search_url, lambda route: route.fulfill(
                json=mixed_search_fixture, headers={"Access-Control-Allow-Origin": "*"}))
            tht_page.locator("#mixed-live-query").fill("C65189")
            tht_page.locator("#mixed-live-submit").click()
            expect(mixed_rows).to_have_count(1)
            mixed_rows.nth(0).get_by_role("button", name="配置候補を確認").click()
            expect(tht_page.locator("#mixed-part")).to_have_value("C65189")
            expect(tht_page.locator("#mixed-component-add")).to_be_enabled()
            query.fill("")
            tht_page.unroute(mixed_search_url)
            tht_page.locator("#mixed-undo").click()
            expect(tht_page.locator("#mixed-part option[value='C65189']")).to_have_count(0)
            tht_page.locator("#mixed-redo").click()
            expect(tht_page.locator("#mixed-part option[value='C65189']")).to_have_count(1)
            tht_page.locator("#mixed-reference-file").set_input_files(reference_path)
            tht_page.once("dialog", lambda dialog: dialog.accept())
            tht_page.locator("#mixed-reference-import").click()
            expect(tht_page.locator("#mixed-status")).to_contain_text("追加拒否")
            # Explicit unused-reference lifecycle, with existing copper and history.
            unused = tht_page.locator("#mixed-reference-unused")
            remove_reference = tht_page.locator("#mixed-reference-remove")
            unused.select_option("C65189")
            tht_page.once("dialog", lambda dialog: dialog.dismiss())
            remove_reference.click()
            expect(unused).to_have_value("C65189")
            tht_page.once("dialog", lambda dialog: dialog.accept())
            remove_reference.click()
            expect(unused.locator("option[value='C65189']")).to_have_count(0)
            expect(remove_reference).to_be_disabled()
            expect(tht_page.locator("#mixed-reference-count")).to_contain_text("0 / 16")
            expect(tht_page.locator("#mixed-part option[value='C65189']")).to_have_count(0)
            with tht_page.expect_download() as pruned_reference:
                tht_page.locator("#mixed-save").click()
            assert json.loads(Path(pruned_reference.value.path()).read_text(encoding="utf8")) == created_doc
            tht_page.locator("#mixed-undo").click()
            expect(unused.locator("option[value='C65189']")).to_have_count(1)
            tht_page.locator("#mixed-redo").click()
            expect(unused.locator("option[value='C65189']")).to_have_count(0)
            tht_page.locator("#mixed-undo").click()
            expect(unused.locator("option[value='C65189']")).to_have_count(1)
            query.fill("nexperia 2n7002")
            expect(tht_page.locator("#mixed-part option[value='C65189']")).to_have_count(1)
            expect(tht_page.locator("#mixed-part option[value='C158012']")).to_have_count(0)
            tht_page.locator("#mixed-part").select_option("C65189")
            query.fill("")
            expect(tht_page.locator("#mixed-part")).to_have_value("C65189")
            tht_page.locator("#mixed-place-x").fill("0")
            tht_page.locator("#mixed-place-y").fill("9")
            tht_page.locator("#mixed-component-add").click()
            expect(tht_page.locator("#mixed-preview [data-pad]")).to_have_count(9)
            expect(unused.locator("option[value='C65189']")).to_have_count(0)
            expect(remove_reference).to_be_disabled()
            expect(tht_page.locator("#mixed-reference-count")).to_contain_text("配置済み 1 件")
            with tht_page.expect_download() as with_reference:
                tht_page.locator("#mixed-save").click()
            reference_doc = json.loads(Path(with_reference.value.path()).read_text(encoding="utf8"))
            assert reference_doc["project"]["routes"] == created_doc["project"]["routes"]
            assert reference_doc["evidence"][0]["candidate"]["lcsc"] == "C65189"
            # A logical bundle carries used frozen evidence across workspaces.
            # Isolate this download-heavy scenario from the legacy mixed-editor tests.
            portable_page = tht_page.context.new_page()
            portable_page.goto(tht_page.url)
            expect(portable_page.locator("#controls")).to_be_visible()
            portable_page.locator("#persistent-mixed-panel > summary").click()
            portable_page.locator("#mixed-load").set_input_files(Path(with_reference.value.path()))
            expect(portable_page.locator("#mixed-preview [data-pad]")).to_have_count(9)
            with portable_page.expect_download() as portable_download:
                portable_page.locator("#mixed-logical-bundle").click()
            portable_path = Path(portable_download.value.path())
            portable = json.loads(portable_path.read_text(encoding="utf8"))
            assert portable_download.value.suggested_filename == "DO_NOT_ORDER-common-logical-bundle.json"
            assert portable["orderReady"] is False
            assert portable["evidence"] == reference_doc["evidence"]
            assert "routes" not in portable["netlist"]
            # Restore the earlier THT-only document (no independent SMD evidence).
            portable_page.locator("#mixed-load").set_input_files(created_path)
            expect(portable_page.locator("#mixed-preview [data-pad]")).to_have_count(6)
            for invalid_bundle, reason in [
                ({**portable, "orderReady": True}, "invalid portable logical bundle"),
                ({**portable, "evidence": []}, "freeze an explicit independent SMD reference first"),
                ({**portable, "evidence": portable["evidence"] * 2}, "duplicate draft evidence"),
            ]:
                portable_page.locator("#mixed-load").set_input_files({
                    "name": "invalid-bundle.json", "mimeType": "application/json",
                    "buffer": json.dumps(invalid_bundle).encode("utf8")})
                expect(portable_page.locator("#mixed-status")).to_contain_text(reason)
                with portable_page.expect_download() as still_tht:
                    portable_page.locator("#mixed-save").click()
                assert json.loads(Path(still_tht.value.path()).read_text(encoding="utf8")) == created_doc
            portable_page.once("dialog", lambda dialog: dialog.accept())
            portable_page.locator("#mixed-load").set_input_files(portable_path)
            expect(portable_page.locator("#mixed-status")).to_contain_text("参考形状付き論理読込：")
            expect(portable_page.locator("#mixed-preview [data-pad]")).to_have_count(9)
            with portable_page.expect_download() as portable_rebuilt:
                portable_page.locator("#mixed-save").click()
            portable_doc = json.loads(Path(portable_rebuilt.value.path()).read_text(encoding="utf8"))
            assert portable_doc["evidence"] == portable["evidence"]
            assert portable_doc["project"]["routes"] == []
            with portable_page.expect_download() as portable_roundtrip:
                portable_page.locator("#mixed-logical-bundle").click()
            assert json.loads(Path(portable_roundtrip.value.path()).read_text(encoding="utf8")) == portable
            assert portable_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            portable_page.close()
            tht_page.bring_to_front()
            # Mixed netlist import must retain explicitly frozen evidence,
            # never manufacture new reference geometry from the netlist.
            with tht_page.expect_download() as mixed_logical:
                tht_page.locator("#mixed-netlist").click()
            mixed_logical_path = Path(mixed_logical.value.path())
            tht_page.once("dialog", lambda dialog: dialog.dismiss())
            tht_page.locator("#mixed-load").set_input_files(mixed_logical_path)
            expect(tht_page.locator("#mixed-status")).to_contain_text("論理ネットリスト読込を取消")
            with tht_page.expect_download() as cancelled:
                tht_page.locator("#mixed-save").click()
            assert json.loads(Path(cancelled.value.path()).read_text(encoding="utf8")) == reference_doc
            tht_page.once("dialog", lambda dialog: dialog.accept())
            tht_page.locator("#mixed-load").set_input_files(mixed_logical_path)
            expect(tht_page.locator("#mixed-status")).to_contain_text("論理ネットリスト読込：")
            expect(tht_page.locator("#mixed-preview [data-pad]")).to_have_count(9)
            try:
                with tht_page.expect_download() as mixed_rebuilt:
                    tht_page.locator("#mixed-save").click()
            except Exception as exc:
                raise AssertionError("mixed save download failed; status: " + tht_page.locator("#mixed-status").inner_text()) from exc
            mixed_rebuilt_doc = json.loads(Path(mixed_rebuilt.value.path()).read_text(encoding="utf8"))
            assert mixed_rebuilt_doc["evidence"] == reference_doc["evidence"]
            assert mixed_rebuilt_doc["project"]["routes"] == []
            tht_page.locator("#mixed-load").set_input_files(Path(with_reference.value.path()))
            expect(tht_page.locator("#mixed-undo")).to_be_disabled()
            expect(tht_page.locator("#mixed-preview [data-pad]")).to_have_count(9)
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            tht_page.locator("#mixed-start").click()
            expect(tht_page.locator("#mixed-controls")).to_be_enabled()
            tht_page.locator("#mixed-fabrication").click()
            expect(tht_page.locator("#mixed-fabrication-status")).to_contain_text("未配線リンク")
            expect(tht_page.locator("#mixed-fabrication")).to_be_enabled()
            expect(tht_page.locator("#mixed-parts-fabrication")).to_be_enabled()
            tht_page.locator("#mixed-parts-fabrication").click()
            expect(tht_page.locator("#mixed-fabrication-status")).to_contain_text("未配線リンク")
            expect(tht_page.locator("#mixed-fabrication")).to_be_enabled()
            expect(tht_page.locator("#mixed-parts-fabrication")).to_be_enabled()
            tht_page.locator("#mixed-from").select_option('{"ref":"J1","pin":"1"}')
            tht_page.locator("#mixed-to").select_option('{"ref":"J2","pin":"4"}')
            tht_page.locator("#mixed-layer").select_option("bottom")
            tht_page.locator("#mixed-add").click()
            expect(tht_page.locator("#mixed-preview [data-layer=bottom]")).to_have_count(1)
            expect(tht_page.locator("#mixed-status")).to_contain_text("未配線リンク 0")
            # Common editor history and board settings, with exact ordinary autosave isolation.
            old_name = tht_page.locator("#mixed-name").input_value()
            old_width = tht_page.locator("#mixed-board-width").input_value()
            expect(tht_page.locator("#mixed-redo")).to_be_disabled()
            tht_page.locator("#mixed-name").fill("Mixed resize review")
            tht_page.locator("#mixed-board-width").fill(str(float(old_width) + 4))
            tht_page.locator("#mixed-settings").click()
            expect(tht_page.locator("#mixed-preview [data-layer=bottom]")).to_have_count(1)
            assert float(tht_page.locator("#mixed-preview [data-mixed-board]").get_attribute("width")) == float(old_width) + 4
            tht_page.locator("#mixed-board-width").fill("5")
            tht_page.locator("#mixed-settings").click()
            expect(tht_page.locator("#mixed-status")).to_contain_text("変更拒否")
            tht_page.locator("#mixed-undo").click()
            expect(tht_page.locator("#mixed-name")).to_have_value(old_name)
            expect(tht_page.locator("#mixed-board-width")).to_have_value(old_width)
            tht_page.locator("#mixed-undo").click()
            expect(tht_page.locator("#mixed-preview [data-layer=bottom]")).to_have_count(0)
            expect(tht_page.locator("#mixed-undo")).to_be_disabled()
            tht_page.locator("#mixed-redo").click()
            expect(tht_page.locator("#mixed-preview [data-layer=bottom]")).to_have_count(1)
            tht_page.locator("#mixed-redo").click()
            expect(tht_page.locator("#mixed-name")).to_have_value("Mixed resize review")
            tht_page.locator("#mixed-undo").click()
            expect(tht_page.locator("#mixed-name")).to_have_value(old_name)
            expect(tht_page.locator("#mixed-fabrication-status")).to_contain_text("独立製造検証未実行")
            # AI batch preview, failure atomicity, explicit commit and one-step undo.
            tht_page.locator("#mixed-transaction-template").locator("xpath=ancestor::details[1]").locator("summary").click()
            tht_page.locator("#mixed-transaction-template").click()
            tx = json.loads(tht_page.locator("#mixed-transaction-input").input_value())
            tx["edits"] = [
                {"type":"board-settings","name":"AI interim","width":float(old_width)+2,"height":tx["baseDocument"]["project"]["board"]["height"]},
                {"type":"board-settings","name":"AI final","width":float(old_width)+4,"height":tx["baseDocument"]["project"]["board"]["height"]},
            ]
            bad = dict(tx, edits=[tx["edits"][0], dict(tx["edits"][1], width=5)])
            tht_page.locator("#mixed-transaction-input").fill(json.dumps(bad, ensure_ascii=False))
            tht_page.locator("#mixed-transaction-preview").click()
            expect(tht_page.locator("#mixed-transaction-status")).to_contain_text("edit 2 rejected")
            expect(tht_page.locator("#mixed-transaction-apply")).to_be_disabled()
            expect(tht_page.locator("#mixed-name")).to_have_value(old_name)
            tht_page.locator("#mixed-transaction-input").fill(json.dumps(tx, ensure_ascii=False))
            tht_page.locator("#mixed-transaction-preview").click()
            expect(tht_page.locator("#mixed-transaction-status")).to_contain_text("2 操作の候補")
            expect(tht_page.locator("#mixed-name")).to_have_value(old_name)
            # A rejected design operation also invalidates the candidate epoch.
            tht_page.locator("#mixed-board-width").fill("5")
            tht_page.locator("#mixed-settings").click()
            expect(tht_page.locator("#mixed-status")).to_contain_text("変更拒否")
            expect(tht_page.locator("#mixed-transaction-apply")).to_be_disabled()
            expect(tht_page.locator("#mixed-transaction-result")).to_have_value("")
            expect(tht_page.locator("#mixed-name")).to_have_value(old_name)
            tht_page.locator("#mixed-transaction-preview").click()
            expect(tht_page.locator("#mixed-transaction-apply")).to_be_enabled()
            # Editing the input invalidates a previously verified candidate.
            tht_page.locator("#mixed-transaction-input").fill(json.dumps(tx, ensure_ascii=False) + "\n")
            expect(tht_page.locator("#mixed-transaction-apply")).to_be_disabled()
            expect(tht_page.locator("#mixed-transaction-result")).to_have_value("")
            tht_page.locator("#mixed-transaction-preview").click()
            expect(tht_page.locator("#mixed-transaction-apply")).to_be_enabled()
            tht_page.locator("#mixed-transaction-apply").click()
            expect(tht_page.locator("#mixed-name")).to_have_value("AI final")
            expect(tht_page.locator("#mixed-preview [data-layer=bottom]")).to_have_count(1)
            tht_page.locator("#mixed-undo").click()
            expect(tht_page.locator("#mixed-name")).to_have_value(old_name)
            expect(tht_page.locator("#mixed-board-width")).to_have_value(old_width)
            tht_page.locator("#mixed-transaction-preview").click()
            expect(tht_page.locator("#mixed-transaction-apply")).to_be_enabled()
            tht_page.locator("#mixed-redo").click()
            expect(tht_page.locator("#mixed-transaction-apply")).to_be_disabled()
            tht_page.locator("#mixed-undo").click()
            expect(tht_page.locator("#mixed-name")).to_have_value(old_name)
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            tht_page.locator("#mixed-fabrication").click()
            expect(tht_page.locator("#mixed-fabrication-status")).to_contain_text("SMDランド")
            expect(tht_page.locator("#mixed-fabrication")).to_be_enabled()
            expect(tht_page.locator("#mixed-parts-fabrication")).to_be_enabled()
            tht_page.locator("#mixed-parts-fabrication").click()
            expect(tht_page.locator("#mixed-fabrication-status")).to_contain_text("SMDランド")
            expect(tht_page.locator("#mixed-fabrication")).to_be_enabled()
            expect(tht_page.locator("#mixed-parts-fabrication")).to_be_enabled()
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            tht_page.locator("#mixed-add").click()
            expect(tht_page.locator("#mixed-status")).to_contain_text("変更拒否")
            expect(tht_page.locator("#mixed-preview [data-layer=bottom]")).to_have_count(1)
            tht_page.locator("#mixed-route").select_option("T1")
            tht_page.locator("#mixed-x").fill("0")
            tht_page.locator("#mixed-y").fill("3")
            tht_page.locator("#mixed-waypoint").click()
            expect(tht_page.locator("#mixed-preview [data-layer=bottom]")).to_have_count(2)
            with tht_page.expect_download() as mixed_json:
                tht_page.locator("#mixed-save").click()
            mixed_path = Path(mixed_json.value.path())
            mixed_doc = json.loads(mixed_path.read_text(encoding="utf8"))
            assert mixed_doc["format"] == "pcbwb-persistent-mixed-review"
            assert mixed_doc["project"]["schemaVersion"] == 3
            assert mixed_doc["project"]["nets"] == json.loads(before_tht_reload)["nets"]
            assert mixed_doc["project"]["components"] == json.loads(before_tht_reload)["components"]
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            tht_page.reload()
            expect(tht_page.locator("#controls")).to_be_visible()
            tht_page.locator("#persistent-mixed-panel > summary").click()
            tht_page.locator("#mixed-load").set_input_files(mixed_path)
            expect(tht_page.locator("#mixed-preview [data-layer=bottom]")).to_have_count(2)
            tht_page.locator("#mixed-route").select_option("T1")
            tht_page.locator("#mixed-pop").click()
            expect(tht_page.locator("#mixed-preview [data-layer=bottom]")).to_have_count(1)
            with tht_page.expect_download() as mixed_board:
                tht_page.locator("#mixed-board").click()
            assert mixed_board.value.suggested_filename == "DO_NOT_ORDER-mixed-workspace.kicad_pcb"
            tht_page.locator("#mixed-route").select_option("T1")
            tht_page.locator("#mixed-remove").click()
            expect(tht_page.locator("#mixed-preview [data-layer=bottom]")).to_have_count(0)
            expect(tht_page.locator("#mixed-status")).to_contain_text("未配線リンク 1")
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            # Save a named copy, restore it in a second tab, and reject a stale update.
            tht_page.locator("#mixed-named-copy").click()
            expect(tht_page.locator("#mixed-named-status")).to_contain_text("保存済み r1")
            tht_page.locator("#mixed-named-delete").click()
            expect(tht_page.locator("#mixed-named-status")).to_contain_text("先にバックアップ")
            with tht_page.expect_download() as saved_r1:
                tht_page.locator("#mixed-named-backup").click()
            assert saved_r1.value.suggested_filename.endswith("-r1.json")
            first_backup = json.loads(Path(saved_r1.value.path()).read_text(encoding="utf8"))
            named_tab = tht_context.new_page()
            named_tab.on("pageerror", lambda error: errors.append(str(error)))
            named_tab.goto(f"http://127.0.0.1:{server.server_port}/editor.html")
            expect(named_tab.locator("#controls")).to_be_visible()
            named_tab.locator("#persistent-mixed-panel > summary").click()
            named_tab.locator("#mixed-named-open").click()
            expect(named_tab.locator("#mixed-named-status")).to_contain_text("保存版を開きました r1")
            expect(named_tab.locator("#mixed-preview [data-pad]")).to_have_count(6)
            expect(named_tab.locator("#mixed-status")).to_contain_text("未配線リンク 1")
            named_tab.locator("#mixed-name").fill("Named winner")
            named_tab.locator("#mixed-settings").click()
            named_tab.locator("#mixed-named-update").click()
            expect(named_tab.locator("#mixed-named-status")).to_contain_text("保存済み r2")
            tht_page.locator("#mixed-named-update").click()
            expect(tht_page.locator("#mixed-named-status")).to_contain_text("another tab")
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            # An old backup is not permission to delete the newer revision.
            tht_page.locator("#mixed-named-delete").click()
            expect(tht_page.locator("#mixed-named-status")).to_contain_text("先にバックアップ")
            with tht_page.expect_download() as saved_r2:
                tht_page.locator("#mixed-named-backup").click()
            backup_path = Path(saved_r2.value.path())
            backup_doc = json.loads(backup_path.read_text(encoding="utf8"))
            assert saved_r2.value.suggested_filename.endswith("-r2.json")
            assert backup_doc == dict(first_backup, project=dict(first_backup["project"], name="Named winner"))
            # Cancel, then confirm deletion. The stale open canvas must survive.
            tht_page.once("dialog", lambda dialog: dialog.dismiss())
            tht_page.locator("#mixed-named-delete").click()
            expect(tht_page.locator("#mixed-named-count")).to_contain_text("1 件")
            tht_page.once("dialog", lambda dialog: dialog.accept())
            tht_page.locator("#mixed-named-delete").click()
            expect(tht_page.locator("#mixed-named-status")).to_contain_text("保存版を削除しました")
            expect(tht_page.locator("#mixed-named-count")).to_contain_text("0 件")
            expect(tht_page.locator("#mixed-named-update")).to_be_disabled()
            expect(tht_page.locator("#mixed-preview [data-pad]")).to_have_count(6)
            expect(tht_page.locator("#mixed-name")).to_have_value(first_backup["project"]["name"])
            # The other tab still has the design but cannot update the deleted ID.
            named_tab.locator("#mixed-named-update").click()
            expect(named_tab.locator("#mixed-named-status")).to_contain_text("another tab")
            named_tab.locator("#mixed-load").set_input_files(backup_path)
            expect(named_tab.locator("#mixed-name")).to_have_value("Named winner")
            expect(named_tab.locator("#mixed-named-update")).to_be_disabled()
            named_tab.locator("#mixed-named-copy").click()
            expect(named_tab.locator("#mixed-named-status")).to_contain_text("保存済み r1")
            with named_tab.expect_download() as restored_backup:
                named_tab.locator("#mixed-named-backup").click()
            assert json.loads(Path(restored_backup.value.path()).read_text(encoding="utf8")) == backup_doc
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            named_tab.close()
            # Add, relocate and remove a component in the same persistent document.
            tht_page.locator("#mixed-part").select_option("C158012")
            tht_page.locator("#mixed-place-x").fill("0")
            tht_page.locator("#mixed-place-y").fill("-6")
            tht_page.locator("#mixed-component-add").click()
            expect(tht_page.locator("#mixed-preview [data-pad='J3:1']")).to_have_count(1)
            tht_page.locator("#mixed-component").select_option("J3")
            tht_page.locator("#mixed-place-x").fill("2")
            tht_page.locator("#mixed-rotation").select_option("90")
            tht_page.locator("#mixed-component-place").click()
            with tht_page.expect_download() as changed_mixed:
                tht_page.locator("#mixed-save").click()
            changed_doc = json.loads(Path(changed_mixed.value.path()).read_text(encoding="utf8"))
            assert changed_doc["project"]["components"][-1]["pcb"] == {"x": 2, "y": -6, "rotation": 90}
            # Drag the entire unrouted component using one pad as its handle.
            mixed_pcb = tht_page.locator("#mixed-preview")
            drag_pad = mixed_pcb.locator('[data-pad="J3:1"]')
            drag_pad.scroll_into_view_if_needed()
            def drag_mixed_pad(pad, dx, dy, cancel=False, preview=True):
                pad.scroll_into_view_if_needed()
                box = pad.bounding_box()
                x, y = box["x"] + box["width"]/2, box["y"] + box["height"]/2
                delta = mixed_pcb.evaluate("(svg, p) => { const m=svg.getScreenCTM(); return [m.a*p[0]-m.c*p[1],m.b*p[0]-m.d*p[1]]; }", [dx, dy])
                tht_page.mouse.move(x, y)
                tht_page.mouse.down()
                tht_page.mouse.move(x+delta[0], y+delta[1], steps=5)
                if preview:
                    expect(mixed_pcb.locator("[data-mixed-placement-draft]")).to_have_count(1)
                if cancel:
                    tht_page.keyboard.press("Escape")
                tht_page.mouse.up()
                expect(mixed_pcb.locator("[data-mixed-placement-draft]")).to_have_count(0)
            drag_mixed_pad(drag_pad, 2, 1, cancel=True)
            with tht_page.expect_download() as cancelled_drag:
                tht_page.locator("#mixed-save").click()
            assert json.loads(Path(cancelled_drag.value.path()).read_text(encoding="utf8")) == changed_doc
            drag_mixed_pad(drag_pad, 2, 1)
            with tht_page.expect_download() as placed_drag:
                tht_page.locator("#mixed-save").click()
            dragged_doc = json.loads(Path(placed_drag.value.path()).read_text(encoding="utf8"))
            assert dragged_doc["project"]["components"][-1]["pcb"] == {"x": 4, "y": -5, "rotation": 90}
            expected_drag = json.loads(json.dumps(changed_doc))
            expected_drag["project"]["components"][-1]["pcb"] = {"x": 4, "y": -5, "rotation": 90}
            assert dragged_doc == expected_drag
            tht_page.locator("#mixed-component").select_option("J1")
            tht_page.locator("#mixed-component-remove").click()
            expect(tht_page.locator("#mixed-status")).to_contain_text("変更拒否")
            tht_page.locator("#mixed-component").select_option("J3")
            tht_page.locator("#mixed-component-remove").click()
            expect(tht_page.locator("#mixed-preview [data-pad='J3:1']")).to_have_count(0)
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            # Graphical schematic edits feed the same checked copper model.
            schematic = tht_page.locator("#mixed-schematic")
            expect(schematic.locator("[data-ref]")).to_have_count(2)
            expect(schematic.locator("[data-pin]")).to_have_count(6)
            # Ordinary two-click connection has logical membership but no explicit
            # drawing. Materialize that existing net in schema 3 before creating another.
            expect(schematic.locator("[data-schematic-wire]")).to_have_count(0)
            schematic.locator('[data-ref="J1"] [data-pin="1"]').click()
            schematic.locator('[data-ref="J2"] [data-pin="4"]').click()
            expect(schematic.locator("[data-schematic-wire]")).to_have_count(1)
            expect(tht_page.locator("#mixed-status")).to_contain_text("未配線リンク 1")
            schematic.locator('[data-ref="J2"]').focus()
            schematic.locator('[data-ref="J2"]').press("ArrowRight")
            schematic.locator('[data-ref="J1"] [data-pin="2"]').click()
            expect(schematic.locator('[data-ref="J1"] [data-pin="2"]')).to_have_attribute("data-selected", "true")
            schematic.locator('[data-ref="J2"] [data-pin="2"]').click()
            expect(schematic.locator("[data-schematic-wire]")).to_have_count(2)
            expect(tht_page.locator("#mixed-status")).to_contain_text("未配線リンク 2")
            tht_page.locator("#mixed-layer").select_option("bottom")
            pcb = tht_page.locator("#mixed-preview")
            first = pcb.locator('[data-pad="J1:2"]')
            second = pcb.locator('[data-pad="J2:2"]')
            first.click()
            expect(pcb.locator("[data-selected]")).to_have_count(0)
            tht_page.locator("#mixed-click-route").check()
            first.click()
            expect(first).to_have_attribute("data-selected", "true")
            first.press("Escape")
            expect(pcb.locator("[data-selected]")).to_have_count(0)
            first.click()
            # A board point is selected in SVG model units (Y axis inverted).
            def click_mixed_point(x, y):
                pcb.scroll_into_view_if_needed()
                pos = pcb.evaluate("""(svg, p) => {
                    const m=svg.getScreenCTM(), q=new DOMPoint(p[0],-p[1]).matrixTransform(m);
                    // Chromium delivers integer client coordinates, which need
                    // not equal the requested subpixel mouse position.
                    svg.addEventListener("click", e => {
                        const actual=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
                        svg.__testClickedModel=[actual.x,-actual.y];
                    }, {capture:true,once:true});
                    return {x:q.x,y:q.y,scale:Math.hypot(m.a,m.b)};
                }""", [x, y])
                tht_page.mouse.click(pos["x"], pos["y"])
                actual = pcb.evaluate("svg => svg.__testClickedModel")
                assert abs(actual[0]-x) <= 1/pos["scale"]+1e-6
                assert abs(actual[1]-y) <= 1/pos["scale"]+1e-6
                return {"x": math.floor(actual[0]*10+.5)/10, "y": math.floor(actual[1]*10+.5)/10}
            click_mixed_point(0, 3)
            expect(pcb.locator("[data-mixed-draft]")).to_have_count(1)
            expect(pcb.locator("[data-layer=bottom]")).to_have_count(0)
            pcb.press("Backspace")
            expect(pcb.locator("[data-mixed-draft]")).to_have_count(0)
            expected_waypoint = click_mixed_point(0, 3)
            second.click()
            expect(pcb.locator("[data-mixed-draft]")).to_have_count(0)
            expect(pcb.locator("[data-layer=bottom]")).to_have_count(2)
            expect(tht_page.locator("#mixed-status")).to_contain_text("未配線リンク 1")
            pcb.locator('[data-pad="J1:1"]').click()
            second.click()
            expect(tht_page.locator("#mixed-status")).to_contain_text("変更拒否")
            expect(pcb.locator("[data-layer=bottom]")).to_have_count(2)
            tht_page.locator("#mixed-from").select_option(json.dumps({"ref": "J1", "pin": "2"}, separators=(",", ":")))
            tht_page.locator("#mixed-disconnect").click()
            expect(tht_page.locator("#mixed-status")).to_contain_text("変更拒否")
            with tht_page.expect_download() as logical_mixed:
                tht_page.locator("#mixed-save").click()
            logical_doc = json.loads(Path(logical_mixed.value.path()).read_text(encoding="utf8"))
            assert len(logical_doc["project"]["routes"]) == 1
            assert logical_doc["project"]["routes"][0]["waypoints"] == [expected_waypoint]
            # Routing off: attempting to drag a routed part must not change it.
            tht_page.locator("#mixed-click-route").uncheck()
            drag_mixed_pad(first, 2, 1, preview=False)
            expect(tht_page.locator("#mixed-status")).to_contain_text("変更拒否")
            with tht_page.expect_download() as blocked_drag:
                tht_page.locator("#mixed-save").click()
            assert json.loads(Path(blocked_drag.value.path()).read_text(encoding="utf8")) == logical_doc
            assert len(logical_doc["project"]["nets"][-1]["schematicWires"]) == 1
            assert logical_doc["project"]["components"][1]["schematic"]["x"] == 8.5
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            # Add a through via while drawing the remaining THT net.
            tht_page.locator("#mixed-click-route").check()
            tht_page.locator("#mixed-layer").select_option("top")
            pcb.locator('[data-pad="J1:1"]').click()
            def click_mixed_via(x, y):
                tht_page.keyboard.down("Shift")
                try:
                    return click_mixed_point(x, y)
                finally:
                    tht_page.keyboard.up("Shift")
            click_mixed_via(0, -3)
            expect(pcb.locator("[data-mixed-draft-vias] circle")).to_have_count(1)
            pcb.press("Backspace")
            expect(pcb.locator("[data-mixed-draft-vias]")).to_have_count(0)
            expected_via = click_mixed_via(0, -3)
            expected_via["via"] = {"diameter": .7, "drill": .3}
            pcb.locator('[data-pad="J2:4"]').click()
            expect(pcb.locator("[data-mixed-draft-vias]")).to_have_count(0)
            expect(pcb.locator("[data-mixed-via]")).to_have_count(1)
            expect(pcb.locator("[data-layer=top]")).to_have_count(1)
            expect(pcb.locator("[data-layer=bottom]")).to_have_count(3)
            expect(tht_page.locator("#mixed-status")).to_contain_text("未配線リンク 0")
            with tht_page.expect_download() as via_json:
                tht_page.locator("#mixed-save").click()
            via_path = Path(via_json.value.path())
            via_doc = json.loads(via_path.read_text(encoding="utf8"))
            assert via_doc["project"]["routes"][0] == logical_doc["project"]["routes"][0]
            assert via_doc["project"]["routes"][1]["waypoints"] == [expected_via]
            assert via_doc["project"]["nets"] == logical_doc["project"]["nets"]
            tht_page.locator("#mixed-load").set_input_files(via_path)
            expect(pcb.locator("[data-mixed-via]")).to_have_count(1)
            with tht_page.expect_download() as via_board:
                tht_page.locator("#mixed-board").click()
            via_text = Path(via_board.value.path()).read_text(encoding="utf8")
            assert '(via (at ' in via_text and '(size 0.7) (drill 0.3) (layers "F.Cu" "B.Cu")' in via_text
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_tht_reload
            tht_page.locator("#part-query").fill("C17414")
            tht_page.locator("#part").select_option("C17414")
            tht_page.locator("#add-component button").click()
            before_refusal = tht_page.evaluate("(key) => localStorage.getItem(key)", KEY)
            tht_page.locator("#round-tht-copy").click()
            expect(tht_page.locator("#round-tht-copy-status")).to_contain_text("コピー拒否")
            tht_page.locator("#round-tht-board-export").click()
            expect(tht_page.locator("#round-tht-board-status")).to_contain_text("参考基板生成拒否")
            assert tht_page.evaluate("(key) => localStorage.getItem(key)", KEY) == before_refusal
            tht_context.close()

            # Detached AI transaction: preview is read-only, apply is one undo step.
            tx_context = browser.new_context()
            tx_page = tx_context.new_page()
            tx_page.on("pageerror", lambda error: errors.append(str(error)))
            tx_page.goto(f"http://127.0.0.1:{server.server_port}/detached-side-editor.html")
            expect(tx_page.locator("#side-controls")).to_be_visible()
            tx_page.locator("#side-transaction-template").click()
            tx_input = tx_page.locator("#side-transaction-input")
            tx = json.loads(tx_input.input_value())
            tx["edits"] = [{"type": "add-component", "lcsc": "C17414"},
                           {"type": "add-component", "lcsc": "C14663"},
                           {"type": "connect-pins", "from": {"ref": "R1", "pin": "1"},
                            "to": {"ref": "C1", "pin": "1"}}]
            storage_before = tx_page.evaluate("JSON.stringify(localStorage)")
            tx_input.fill(json.dumps(tx))
            tx_page.locator("#side-transaction-preview").click()
            expect(tx_page.locator("#side-transaction-status")).to_contain_text("3 操作")
            expect(tx_page.locator("#side-transaction-summary")).to_contain_text("部品: 追加 2 [R1, C1]")
            expect(tx_page.locator("#side-transaction-summary")).to_contain_text("論理ネット: 追加 1")
            expect(tx_page.locator("#side-pcb [data-pad]")).to_have_count(0)
            assert len(json.loads(tx_page.locator("#side-transaction-result").input_value())["components"]) == 2
            tx_page.locator("#side-transaction-apply").click()
            expect(tx_page.locator("#side-pcb [data-pad]")).to_have_count(4)
            tx_page.locator("#side-undo").click()
            expect(tx_page.locator("#side-pcb [data-pad]")).to_have_count(0)
            tx_page.locator("#side-transaction-preview").click()
            expect(tx_page.locator("#side-transaction-apply")).to_be_enabled()
            tx_page.locator("#side-redo").click()
            expect(tx_page.locator("#side-transaction-apply")).to_be_disabled()
            expect(tx_page.locator("#side-transaction-summary")).to_have_text("")
            tx_page.locator("#side-transaction-preview").click()
            expect(tx_page.locator("#side-transaction-status")).to_contain_text("Stale")
            assert tx_page.evaluate("JSON.stringify(localStorage)") == storage_before
            tx_context.close()

            # Deterministic external-search browser interaction; no live stock
            # or supplier data is claimed. The real local catalog is unchanged.
            search_url = "https://jlcsearch.tscircuit.com/api/search?**"
            search_fixture = {"components": [
                {"lcsc": 5423, "mfr": "LM358DR", "package": "SOIC-8", "stock": 0},
                {"lcsc": 23654, "mfr": "wrong", "package": "SOT-23-5"},
                {"lcsc": 999999999999, "mfr": "TEST-ONLY", "package": "SOT-23"},
            ]}
            page.route(search_url, lambda route: route.fulfill(
                json=search_fixture, headers={"Access-Control-Allow-Origin": "*"}))
            before_search = saved()
            page.locator("#live-part-query").fill("test")
            page.locator("#live-part-submit").click()
            expect(page.locator("#live-part-status")).to_contain_text("3 件")
            result_rows = page.locator("#live-part-results tbody tr")
            expect(result_rows).to_have_count(3)
            expect(result_rows.nth(1)).to_contain_text("型番・パッケージ要確認")
            expect(result_rows.nth(2)).to_contain_text("未登録")
            expect(page.locator("#live-part-results").get_by_role("button", name="登録部品を選択")).to_have_count(1)
            expect(page.locator("#live-part-results").get_by_role("button", name="確認依頼JSON")).to_have_count(2)
            with page.expect_download() as review_download:
                result_rows.nth(2).get_by_role("button", name="確認依頼JSON").click()
            review = review_download.value
            assert review.suggested_filename == "pcbwb-review-C999999999999.json"
            review_json = json.loads(Path(review.path()).read_text())
            assert review_json["format"] == "pcbwb-part-review-request"
            assert review_json["orderReady"] is False
            assert review_json["candidate"]["lcsc"] == "C999999999999"
            assert "stock" not in review_json["candidate"]
            assert saved() == before_search
            result_rows.nth(0).get_by_role("button", name="登録部品を選択").click()
            expect(page.locator("#part")).to_have_value("C5423")
            assert saved() == before_search
            page.unroute(search_url)
            page.route(search_url, lambda route: route.fulfill(
                status=503, body="test failure", headers={"Access-Control-Allow-Origin": "*"}))
            page.locator("#live-part-submit").click()
            expect(page.locator("#live-part-status")).to_contain_text("HTTP 503")
            expect(result_rows).to_have_count(0)
            expect(page.locator("#live-part-submit")).to_be_enabled()
            assert saved() == before_search
            page.unroute(search_url)

            # Test-only catalog without the known LM358, no new real identity.
            catalog = json.loads((ROOT / "dist" / "catalog.json").read_text())
            base_catalog = dict(catalog, parts=[part for part in catalog["parts"] if part["lcsc"] != "C5423"])
            candidate = json.loads((ROOT / "library" / "candidates" / "lm358dr.json").read_text())[0]
            review_page = context.new_page()
            review_page.on("pageerror", lambda error: errors.append(str(error)))
            review_page.route("**/catalog.json", lambda route: route.fulfill(json=base_catalog))
            review_page.route(search_url, lambda route: route.fulfill(
                json={"components": [search_fixture["components"][0]]},
                headers={"Access-Control-Allow-Origin": "*"}))
            review_page.goto(f"http://127.0.0.1:{server.server_port}/editor.html")
            expect(review_page.locator("#controls")).to_be_visible()
            review_page.locator("#live-part-query").fill("C5423")
            review_page.locator("#live-part-submit").click()
            with review_page.expect_download() as request_download:
                review_page.locator("#live-part-results").get_by_role("button", name="確認依頼JSON").click()
            review_page.get_by_text("確認済み部品の登録候補を作成", exact=True).click()
            review_page.locator("#review-import-request").set_input_files(request_download.value.path())
            def set_candidate(data):
                review_page.locator("#review-import-candidate").set_input_files({
                    "name": "candidate.json", "mimeType": "application/json",
                    "buffer": json.dumps(data).encode()})
            set_candidate(dict(candidate, stock=100))
            review_page.locator("#review-import-submit").click()
            expect(review_page.locator("#review-import-status")).to_contain_text("候補の作成失敗")
            set_candidate(candidate)
            with review_page.expect_download() as proposed_download:
                review_page.locator("#review-import-submit").click()
            assert proposed_download.value.suggested_filename == "pcbwb-proposed-catalog-C5423.json"
            proposed = json.loads(Path(proposed_download.value.path()).read_text())
            assert proposed["parts"][:-1] == base_catalog["parts"]
            assert proposed["parts"][-1]["lcsc"] == "C5423"
            assert proposed["parts"][-1]["designOnly"] is True
            assert proposed["parts"][-1]["geometryReviewed"] is False
            assert proposed["parts"][-1]["stock"] is None
            review_page.locator("#part-query").fill("C5423")
            expect(review_page.locator("#part option")).to_have_count(0)
            assert saved() == before_search
            review_page.on("dialog", lambda dialog: dialog.accept())
            # Synthetic geometry, test-only catalog without C5423.
            review_page.locator("#persistent-mixed-panel > summary").click()
            review_page.locator("#mixed-new").click()
            ordinary_before_local = review_page.evaluate("(key) => localStorage.getItem(key)", KEY)
            local_request = json.loads(Path(request_download.value.path()).read_text())
            local_ref = {"format": "pcbwb-exact-footprint-reference", "version": 1,
                         "units": "mm", "lcsc": "C5423", "manufacturerPart": "LM358DR",
                         "package": candidate["package"], "source": "https://example.invalid/fixture",
                         "drawing": "Synthetic test only", "datum": "Synthetic datum",
                         "pads": [{"pin": str(i+1), "x": -2 if i < 4 else 2,
                                   "y": (i%4-1.5)*1.27, "width": 1, "height": .6,
                                   "rotation": 0, "shape": "rect"} for i in range(8)]}
            local_edit = {"type": "add-local-independent-part", "request": local_request,
                          "candidate": candidate, "reference": local_ref}
            # Exercise the same unqualified identity in a separate mixed four-layer working copy.
            # The synthetic geometry is never promoted to manufacturing evidence.
            review_page.locator("#common-side-panel > summary").click()
            cs_local = lambda name: review_page.locator("#common-side-" + name)
            for side in ("top", "bottom"):
                cs_local("new").click()
                def set_side_local(data):
                    cs_local("local-file").set_input_files({
                        "name": "local-four.json", "mimeType": "application/json",
                        "buffer": json.dumps(data).encode()})
                set_side_local(dict(local_edit, candidate=dict(candidate, stock=100)))
                cs_local("local-import").click()
                expect(cs_local("status")).to_contain_text("独自部品追加拒否")
                expect(cs_local("local-unused option")).to_have_count(0)
                set_side_local(local_edit)
                cs_local("local-import").click()
                expect(cs_local("status")).to_contain_text("独自部品を追加")
                expect(cs_local("new-part")).to_have_value("C5423")
                cs_local("local-unused").select_option("C5423")
                cs_local("local-remove").click()
                expect(cs_local("status")).to_contain_text("解除しました")
                expect(cs_local("new-part option[value=C5423]")).to_have_count(0)
                set_side_local(local_edit)
                cs_local("local-import").click()
                expect(cs_local("status")).to_contain_text("独自部品を追加")
                cs_local("new-part").select_option("C5423")
                cs_local("new-x").fill("-7")
                cs_local("new-y").fill("0")
                cs_local("new-face").select_option(side)
                cs_local("add-part").click()
                expect(cs_local("preview").locator("[data-side-pad]")).to_have_count(8)
                expect(cs_local("local-remove")).to_be_disabled()
                cs_local("new-part").select_option("C158012")
                cs_local("new-x").fill("7")
                cs_local("new-face").select_option("top")
                cs_local("add-part").click()
                expect(cs_local("preview").locator("[data-side-pad]")).to_have_count(10)
                # Select pins by their exact model identity, then route the logical net.
                pin_a = json.dumps({"ref": "U1", "pin": "5"}, separators=(",", ":"))
                pin_b = json.dumps({"ref": "J1", "pin": "1"}, separators=(",", ":"))
                cs_local("net-from").select_option(pin_a)
                cs_local("net-to").select_option(pin_b)
                cs_local("net-connect").click()
                cs_local("from").select_option(pin_a)
                cs_local("to").select_option(pin_b)
                cs_local("start-layer").select_option(side)
                cs_local("add").click()
                expect(cs_local("preview").locator("[data-side-segment]").first).to_be_attached()
                for control in ("plots", "parts-plots", "auto-review", "assembly-template", "fill-run"):
                    expect(cs_local(control)).to_be_disabled()
                expect(cs_local("silk-add")).to_be_disabled()
                with review_page.expect_download() as side_local_download:
                    cs_local("save").click()
                side_doc = json.loads(Path(side_local_download.value.path()).read_text())
                assert side_doc["project"]["schemaVersion"] == 4
                assert side_doc["project"]["components"][0]["lcsc"] == "C5423"
                assert len(side_doc["project"]["routes"]) == 1
                assert any(e["candidate"]["lcsc"] == "C5423" for e in side_doc["evidence"])
                cs_local("new").click()
                expect(cs_local("preview").locator("[data-side-pad]")).to_have_count(0)
                cs_local("load").set_input_files(side_local_download.value.path())
                expect(cs_local("preview").locator("[data-side-pad]")).to_have_count(10)
                expect(cs_local("preview").locator("[data-side-segment]").first).to_be_attached()
                expect(cs_local("plots")).to_be_disabled()
                assert review_page.evaluate("(key) => localStorage.getItem(key)", KEY) == ordinary_before_local
            review_page.locator("#common-side-panel > summary").click()
            review_page.locator("#mixed-local-file").locator("xpath=ancestor::details[1]").locator("summary").click()
            def set_local_edit(data):
                review_page.locator("#mixed-local-file").set_input_files({
                    "name": "local.json", "mimeType": "application/json",
                    "buffer": json.dumps(data).encode()})
            set_local_edit(dict(local_edit, candidate=dict(candidate, stock=100)))
            review_page.locator("#mixed-local-import").click()
            expect(review_page.locator("#mixed-status")).to_contain_text("独自部品追加拒否")
            expect(review_page.locator("#mixed-reference-count")).to_contain_text("0 / 16")
            set_local_edit(local_edit)
            review_page.locator("#mixed-local-import").click()
            expect(review_page.locator("#mixed-status")).to_contain_text("独自部品を追加")
            review_page.locator("#mixed-part-query").fill("C5423")
            review_page.locator("#mixed-part").select_option("C5423")
            review_page.locator("#mixed-component-add").click()
            expect(review_page.locator("#mixed-preview [data-pad]")).to_have_count(8)
            review_page.locator("#mixed-undo").click()
            expect(review_page.locator("#mixed-preview [data-pad]")).to_have_count(0)
            review_page.locator("#mixed-redo").click()
            expect(review_page.locator("#mixed-preview [data-pad]")).to_have_count(8)
            with review_page.expect_download() as local_download:
                review_page.locator("#mixed-save").click()
            local_doc = json.loads(Path(local_download.value.path()).read_text())
            assert local_doc["project"]["components"][0]["lcsc"] == "C5423"
            assert local_doc["evidence"][0]["editableDraft"] is True
            # SMD-only local evidence must survive a separate four-layer copy and reload.
            review_page.locator("#common-four-panel > summary").click()
            review_page.locator("#common-four-copy").click()
            expect(review_page.locator("#common-four-preview [data-common-four-pad]")).to_have_count(8)
            review_page.locator("#common-four-view-layer").select_option("inner1")
            expect(review_page.locator("#common-four-preview [data-common-four-pad]")).to_have_count(0)
            with review_page.expect_download() as local_four_saved:
                review_page.locator("#common-four-save").click()
            local_four = json.loads(Path(local_four_saved.value.path()).read_text())
            assert local_four["project"]["schemaVersion"] == 4
            assert local_four["project"]["components"] == local_doc["project"]["components"]
            assert local_four["evidence"] == local_doc["evidence"]
            # Common artwork is an independent copy, preserving both copper and evidence.
            review_page.locator("#common-silk-panel > summary").click()
            silk_status = review_page.locator("#common-silk-status")
            for layers, source in [(2, local_doc), (4, local_four)]:
                review_page.locator("#common-silk-copy-" + ("two" if layers == 2 else "four")).click()
                expect(silk_status).to_contain_text(f"共通{layers}層")
                clearance_status = review_page.locator("#common-silk-clearance-status")
                clearance = review_page.locator("#common-silk-clearance")
                expect(clearance_status).to_contain_text("独立DRCではありません")
                expect(clearance_status).to_contain_text("0.2 mm")
                clearance.fill("0.4")
                expect(clearance_status).to_contain_text("0.4 mm")
                clearance.fill("0.2")
                review_page.locator("#common-silk-kind").select_option("line")
                review_page.locator("#common-silk-layer").select_option("top")
                review_page.locator("#common-silk-x").fill("-2")
                review_page.locator("#common-silk-y").fill("3")
                review_page.locator("#common-silk-x2").fill("2")
                review_page.locator("#common-silk-y2").fill("3")
                review_page.locator("#common-silk-width").fill(".2")
                review_page.locator("#common-silk-submit").click()
                expect(review_page.locator("#common-silk-preview [data-common-silk-stroke]")).to_have_count(1)
                review_page.locator("#common-silk-kind").select_option("label")
                review_page.locator("#common-silk-layer").select_option("bottom")
                review_page.locator("#common-silk-x").fill("5")
                review_page.locator("#common-silk-y").fill("-5")
                review_page.locator("#common-silk-text").fill("R1")
                review_page.locator("#common-silk-submit").click()
                expect(review_page.locator("#common-silk-select option")).to_have_count(3)
                review_page.locator("#common-silk-view").select_option("bottom")
                expect(review_page.locator("#common-silk-preview [data-layer=top]")).to_have_count(0)
                expect(review_page.locator("#common-silk-preview [data-layer=bottom]").first).to_be_attached()
                with review_page.expect_download() as silk_saved:
                    review_page.locator("#common-silk-save").click()
                silk_doc = json.loads(Path(silk_saved.value.path()).read_text())
                assert silk_doc["evidence"] == source["evidence"]
                assert silk_doc["project"]["routes"] == source["project"]["routes"]
                assert silk_doc["project"]["components"] == source["project"]["components"]
                assert silk_doc["project"]["schemaVersion"] == source["project"]["schemaVersion"]
                review_page.locator("#common-silk-load").set_input_files(silk_saved.value.path())
                expect(silk_status).to_contain_text(f"共通{layers}層")
                review_page.locator("#common-silk-select").select_option("L1")
                review_page.locator("#common-silk-text").fill("R2")
                review_page.locator("#common-silk-submit").click()
                expect(review_page.locator("#common-silk-select option").last).to_contain_text("R2")
                review_page.locator("#common-silk-select").select_option("S1")
                review_page.locator("#common-silk-x").fill("999")
                review_page.locator("#common-silk-submit").click()
                expect(silk_status).to_contain_text("拒否")
                review_page.locator("#common-silk-remove").click()
                expect(review_page.locator("#common-silk-select option")).to_have_count(2)
                review_page.locator("#common-silk-select").select_option("L1")
                review_page.locator("#common-silk-remove").click()
                expect(review_page.locator("#common-silk-preview [data-common-silk-stroke]")).to_have_count(0)
                review_page.locator("#common-silk-view").select_option("all")
            assert json.loads(review_page.locator("#common-four-json").input_value()) == local_four
            assert review_page.evaluate("(key) => localStorage.getItem(key)", KEY) == ordinary_before_local
            review_page.locator("#common-silk-panel > summary").click()
            # No logical nets: the direct control cannot invent one or create copper.
            review_page.locator("#common-four-edit-route").click()
            expect(review_page.locator("#common-four-route-status")).to_contain_text("変更拒否")
            assert json.loads(review_page.locator("#common-four-json").input_value()) == local_four
            expect(review_page.locator("#common-four-from option")).to_have_count(1)
            review_page.locator("#common-four-view-layer").select_option("top")
            review_page.locator("#common-four-pad-click").select_option("from")
            review_page.locator("#common-four-preview [data-common-four-pad]").first.click()
            expect(review_page.locator("#common-four-route-status")).to_contain_text("変更拒否")
            expect(review_page.locator("#common-four-from")).to_have_value("")
            review_page.locator("#common-four-add-route").click()
            expect(review_page.locator("#common-four-route-status")).to_contain_text("変更拒否")
            assert json.loads(review_page.locator("#common-four-json").input_value()) == local_four
            local_four["project"]["name"] = "Reloaded common four fixture"
            review_page.locator("#common-four-load").set_input_files({
                "name": "four-local.json", "mimeType": "application/json",
                "buffer": json.dumps(local_four).encode()})
            review_page.wait_for_function(
                "(name) => JSON.parse(document.getElementById('common-four-json').value).project.name === name",
                arg=local_four["project"]["name"])
            expect(review_page.locator("#common-four-status")).to_contain_text("4層参考設計")
            review_page.locator("#common-four-view-layer").select_option("top")
            expect(review_page.locator("#common-four-preview [data-common-four-pad]")).to_have_count(8)
            assert review_page.evaluate("(key) => localStorage.getItem(key)", KEY) == ordinary_before_local
            review_page.locator("#common-four-panel > summary").click()

            # Distinct local capability and request; this transport is deliberately mocked.
            local_status = review_page.locator("#mixed-fabrication-status")
            local_button = review_page.locator("#common-local-fabrication")
            local_requests = []
            def local_transport(route):
                if route.request.method == "GET":
                    route.fulfill(status=200, content_type="application/json", body=json.dumps({
                        "service": "pcbwb-common-local-evidence-review-v1", "orderReady": False,
                        "independentDrc": True, "gerberLayers": 6, "partsReview": True,
                        "assemblyVerified": False, "sourceAuthenticityVerified": False,
                        "partIdentityVerified": False, "manifestFiles": 14}))
                else:
                    local_requests.append(json.loads(route.request.post_data_buffer))
                    route.fulfill(status=422, content_type="application/json",
                                  body=json.dumps({"error": "synthetic local transport rejection"}))
            review_page.route("**/api/common-local-evidence-review", local_transport)
            review_page.locator("#common-fabrication").click()
            expect(local_status).to_contain_text("取得不可")
            assert not local_requests
            local_button.click()
            expect(local_status).to_contain_text("synthetic local transport rejection")
            expect(local_button).to_be_enabled()
            assert local_requests == [local_doc]
            review_page.unroute("**/api/common-local-evidence-review", local_transport)
            review_page.locator("#mixed-new").click()
            expect(review_page.locator("#mixed-preview [data-pad]")).to_have_count(0)
            review_page.locator("#mixed-load").set_input_files(local_download.value.path())
            expect(review_page.locator("#mixed-preview [data-pad]")).to_have_count(8)
            # Named storage keeps local evidence and revalidates it on open/backup.
            review_page.locator("#mixed-named-copy").click()
            expect(review_page.locator("#mixed-named-status")).to_contain_text("保存済み r1")
            local_named_id = review_page.evaluate("""() => JSON.parse(localStorage.getItem('pcbwb.mixed-review.projects.v1')).entries.find(e => e.project.evidence.some(x => x.candidate.lcsc === 'C5423')).id""")
            review_page.locator("#mixed-new").click()
            review_page.locator("#mixed-named-list").select_option(local_named_id)
            review_page.locator("#mixed-named-open").click()
            expect(review_page.locator("#mixed-named-status")).to_contain_text("保存版を開きました r1")
            expect(review_page.locator("#mixed-preview [data-pad]")).to_have_count(8)
            review_page.locator("#mixed-named-update").click()
            expect(review_page.locator("#mixed-named-status")).to_contain_text("保存済み r2")
            with review_page.expect_download() as named_local_backup:
                review_page.locator("#mixed-named-backup").click()
            assert json.loads(Path(named_local_backup.value.path()).read_text()) == local_doc
            review_page.locator("#mixed-named-delete").click()
            expect(review_page.locator("#mixed-named-status")).to_contain_text("保存版を削除しました")
            expect(review_page.locator("#mixed-preview [data-pad]")).to_have_count(8)
            with review_page.expect_download() as local_bundle_download:
                review_page.locator("#mixed-logical-bundle").click()
            local_bundle = json.loads(Path(local_bundle_download.value.path()).read_text())
            assert local_bundle["evidence"] == local_doc["evidence"]
            review_page.locator("#mixed-new").click()
            review_page.locator("#mixed-load").set_input_files(local_bundle_download.value.path())
            expect(review_page.locator("#mixed-status")).to_contain_text("参考形状付き論理読込：部品 1、資料 1")
            expect(review_page.locator("#mixed-preview [data-pad]")).to_have_count(8)
            review_page.locator("#mixed-netlist").click()
            expect(review_page.locator("#mixed-status")).to_contain_text("出力拒否")
            with review_page.expect_download() as local_board_event:
                review_page.locator("#mixed-board").click()
            local_board = local_board_event.value
            assert local_board.suggested_filename == "DO_NOT_ORDER-local-evidence-workspace.kicad_pcb"
            assert "(kicad_pcb" in Path(local_board.path()).read_text(encoding="utf8")
            expect(review_page.locator("#mixed-status")).to_contain_text("独自部品の資料・型番未検証")
            expect(review_page.locator("#mixed-status")).to_contain_text("独立DRC未実行・発注不可")
            assert review_page.evaluate("(key) => localStorage.getItem(key)", KEY) == ordinary_before_local
            review_page.locator("#review-import-add").click()
            expect(review_page.locator("#review-import-status")).to_contain_text("論理設計用部品を追加しました")
            expect(review_page.locator("#part")).to_have_value("C5423")
            review_page.locator("#add-component button").click()
            expect(review_page.locator('#schematic-view [data-ref="U1"] [data-pin]')).to_have_count(8)
            expect(review_page.locator("#footprint-status")).to_contain_text("実パッド未取得")
            review_page.locator("#manufacture").click()
            expect(review_page.locator("#manufacture-status")).to_contain_text("ローカル論理設計用部品")
            # Use the actual build-time exact reference geometry, not synthetic coordinates.
            actual = json.loads((ROOT / "dist" / "footprint-preview.json").read_text())["parts"]["C5423"]
            preview = dict(format="pcbwb-draft-footprint-preview", version=1, lcsc="C5423",
                           manufacturerPart=candidate["manufacturerPart"], package=candidate["package"],
                           pinCount=8, source="exact LCSC footprint resolver", scope="reference-only",
                           orderReady=False, geometryReviewed=False, pads=[], previewPads=actual["previewPads"])
            review_page.locator("details:has(> #draft-preview-form) > summary").click()
            def set_preview(data):
                review_page.locator("#draft-preview-file").set_input_files({
                    "name": "preview.json", "mimeType": "application/json",
                    "buffer": json.dumps(data).encode()})
            before_preview = saved()
            set_preview(dict(preview, orderReady=True))
            review_page.locator("#draft-preview-submit").click()
            expect(review_page.locator("#draft-preview-status")).to_contain_text("取込失敗")
            assert saved() == before_preview
            set_preview(preview)
            review_page.locator("#draft-preview-submit").click()
            expect(review_page.locator("#draft-preview-status")).to_contain_text("参考パッドを取り込みました")
            expect(review_page.locator('#pcb-view [data-ref="U1"] [data-preview-pad]')).to_have_count(8)
            expect(review_page.locator('#pcb-view [data-ref="U1"] [data-pad]')).to_have_count(0)
            review_page.locator("#manufacture").click()
            expect(review_page.locator("#manufacture-status")).to_contain_text("ローカル論理設計用部品")
            workspace = saved()
            assert workspace["evidence"][0]["preview"] == preview
            assert workspace["format"] == "pcbwb-draft-workspace"
            assert workspace["project"]["components"][0]["lcsc"] == "C5423"
            # Read-only shared browser diagnostics using independently transcribed references.
            review_page.get_by_text("部品の独立資料照合", exact=True).click()
            pin_ref = json.loads((ROOT / "tests/fixtures/ti-lm358dr-pinout.json").read_text())
            land_ref = json.loads((ROOT / "tests/fixtures/ti-d0008a-land-example.json").read_text())
            bundle = dict(format="pcbwb-independent-part-references", version=1,
                          parts=[dict(lcsc="C5423", pinout=pin_ref, landPattern=land_ref)])
            def set_audit(data):
                review_page.locator("#part-audit-file").set_input_files({
                    "name": "reference.json", "mimeType": "application/json",
                    "buffer": json.dumps(data).encode()})
            expect(review_page.locator("#part-audit-export")).to_be_disabled()
            set_audit(dict(bundle, orderReady=True))
            review_page.locator("#part-audit-submit").click()
            expect(review_page.locator("#part-audit-status")).to_contain_text("照合失敗")
            expect(review_page.locator("#part-audit-export")).to_be_disabled()
            set_audit(bundle)
            review_page.locator("#part-audit-submit").click()
            expect(review_page.locator("#part-audit-results")).to_contain_text("C5423 / LM358DR / U1")
            expect(review_page.locator("#part-audit-results")).to_contain_text("ピン一致: 8/8")
            expect(review_page.locator("#part-audit-status")).to_contain_text("配線/製造承認ではありません")
            assert saved() == workspace
            # Synthetic contact rectangles exercise rendering, not manufacturer qualification.
            terminal_ref = dict(format="pcbwb-terminal-contact-reference", version=1, units="mm",
                                lcsc="C5423", manufacturerPart=land_ref["manufacturerPart"], package=land_ref["package"],
                                source="https://example.invalid/terminal", drawing="synthetic",
                                terminals=[dict(pin=p["pin"], x=p["x"], y=p["y"], width=0.1, height=0.1,
                                                uncertaintyX=10, uncertaintyY=0) for p in land_ref["pads"]])
            set_audit(dict(bundle, parts=[dict(bundle["parts"][0], terminalContact=terminal_ref)]))
            review_page.locator("#part-audit-submit").click()
            expect(review_page.locator("#part-audit-results")).to_contain_text("端子接触面積の保守的下限: 0.000000")
            expect(review_page.locator("#part-audit-results")).to_contain_text("正の接触面積を保証できない")
            assert saved() == workspace
            set_audit(dict(bundle, parts=[]))
            expect(review_page.locator("#part-audit-export")).to_be_disabled()
            expect(review_page.locator("#part-audit-results")).to_be_empty()
            review_page.locator("#part-audit-submit").click()
            expect(review_page.locator("#part-audit-results")).to_contain_text("資料不足")
            review_page.locator("#project-name").fill("Audit invalidation test")
            review_page.locator("#board-form button").first.click()
            expect(review_page.locator("#part-audit-results")).to_be_empty()
            expect(review_page.locator("#part-audit-export")).to_be_disabled()
            review_page.locator("#project-name").fill(workspace["project"]["name"])
            review_page.locator("#board-form button").first.click()
            assert saved() == workspace
            expect(review_page.locator('#pcb-view [data-ref="U1"] [data-pad]')).to_have_count(0)
            review_page.reload()
            expect(review_page.locator('#schematic-view [data-ref="U1"] [data-pin]')).to_have_count(8)
            assert saved() == workspace
            expect(review_page.locator("#part-audit-results")).to_be_empty()
            expect(review_page.locator('#pcb-view [data-ref="U1"] [data-preview-pad]')).to_have_count(8)
            expect(review_page.locator('#pcb-view [data-ref="U1"] [data-pad]')).to_have_count(0)
            with review_page.expect_download() as workspace_download:
                review_page.locator("#export").click()
            review_page.locator("#new").click()
            assert saved()["components"] == []
            review_page.locator("#import").set_input_files(workspace_download.value.path())
            expect(review_page.locator('#schematic-view [data-ref="U1"] [data-pin]')).to_have_count(8)
            assert saved() == workspace
            # Actual CLI reference plan, using live-resolved preview pads and a test catalog.
            pads = preview["previewPads"]
            right = sorted(pads, key=lambda p: (-p["x"], p["y"]))[0]
            left = sorted(pads, key=lambda p: (p["x"], p["y"]))[0]
            pos = lambda x, y: dict(x=x, y=y, rotation=0)
            placed = dict(workspace, project=dict(schemaVersion=1, name="Route preview",
                board=dict(width=50, height=40),
                components=[dict(ref="U1", lcsc="C5423", pcb=pos(-10, 0), schematic=pos(-10, 0)),
                            dict(ref="U2", lcsc="C5423", pcb=pos(10, right["y"]-left["y"]), schematic=pos(10, 0))],
                nets=[dict(name="LINK", pins=[dict(ref="U1", pin=right["pin"]), dict(ref="U2", pin=left["pin"])])]))
            def load_workspace(data):
                review_page.locator("#import").set_input_files({
                    "name": "workspace.json", "mimeType": "application/json",
                    "buffer": json.dumps(data).encode()})
                # File reads and the confirmation dialog are asynchronous.
                # The input clears only after the import handler completes.
                expect(review_page.locator("#import")).to_have_value("")
                expect(review_page.locator("#status")).to_contain_text("JSONを読み込みました")
                assert saved() == data
            load_workspace(placed)
            # Explicit opt-in for local copper, still not eligible for manufacturing.
            if not review_page.locator("#draft-preview-form").is_visible():
                review_page.locator("details:has(> #draft-preview-form) > summary").click()
            review_page.locator("#draft-preview-editable").check()
            set_preview(preview)
            review_page.locator("#draft-preview-submit").click()
            expect(review_page.locator("#draft-preview-status")).to_contain_text("仮配線編集可")
            expect(review_page.locator('#pcb-view [data-ref="U1"] [data-pad]')).to_have_count(8)
            review_page.locator("#route-from").select_option("U1:"+right["pin"])
            review_page.locator("#route-to").select_option("U2:"+left["pin"])
            review_page.locator("#route-form button").click()
            expect(review_page.locator("#routes")).to_contain_text("T1 / LINK")
            routed_local = saved()
            assert routed_local["evidence"][0]["editableDraft"] is True
            assert len(routed_local["project"]["routes"]) == 1
            review_page.reload()
            expect(review_page.locator("#routes")).to_contain_text("T1 / LINK")
            assert saved() == routed_local
            review_page.locator("#manufacture").click()
            expect(review_page.locator("#manufacture-status")).to_contain_text("ローカル論理設計用部品")
            load_workspace(placed)
            expect(review_page.locator('#pcb-view [data-ref="U2"] [data-preview-pad]')).to_have_count(8)
            assert saved() == placed
            with tempfile.TemporaryDirectory() as tmp:
                cp, wp = Path(tmp)/"catalog.json", Path(tmp)/"workspace.json"
                cp.write_text(json.dumps(base_catalog))
                wp.write_text(json.dumps(saved()))
                raw = subprocess.run(["bun", "run", "scripts/workspace-reference-route.mjs", str(cp), str(wp)],
                                     cwd=ROOT, check=True, capture_output=True, timeout=100).stdout
            review_page.locator("#reference-route-panel > summary").click()
            def set_plan(data):
                review_page.locator("#reference-route-file").set_input_files({
                    "name": "plan.json", "mimeType": "application/json", "buffer": data})
            set_plan(json.dumps(dict(json.loads(raw), orderReady=True)).encode())
            review_page.locator("#reference-route-submit").click()
            expect(review_page.locator("#reference-route-status")).to_contain_text("取込拒否")
            set_plan(raw)
            review_page.locator("#reference-route-submit").click()
            expect(review_page.locator("#reference-route-status")).to_contain_text("1 ネットの参考配線候補")
            expect(review_page.locator("#pcb-view [data-reference-segment]")).not_to_have_count(0)
            expect(review_page.locator("#reference-route-net")).to_be_enabled()
            expect(review_page.locator("#reference-route-metrics")).to_contain_text("1 ネット / 1 枝")
            review_page.locator("#reference-route-net").select_option("LINK")
            expect(review_page.locator("#pcb-view [data-reference-segment]")).not_to_have_count(0)
            review_page.locator("#route-mode").check()
            expect(review_page.locator("#reference-route-net")).to_have_value("LINK")
            review_page.locator("#route-mode").uncheck()
            assert saved() == placed
            # Synthetic report for browser-only rendering; manufacturing CI separately
            # checks actual KiCad output and Node/browser serializer parity.
            drc = review_page.evaluate("""async ({base, doc, plan}) => {
              const {referenceRouteFootprints} = await import('./draft-workspace.js');
              const {serializeReferenceBoard,referenceReviewRules} = await import('./reference-review-board.js');
              const sha = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
                new TextEncoder().encode(text))), n=>n.toString(16).padStart(2,'0')).join('');
              const {parts} = referenceRouteFootprints(base,doc.project,doc.evidence);
              return {format:'pcbwb-reference-drc-report',version:1,scope:'untrusted-reference-geometry-only',
                workspaceSha256:plan.workspaceSha256,catalogSha256:plan.catalogSha256,
                planSha256:await sha(JSON.stringify(plan)),boardSha256:await sha(serializeReferenceBoard(doc.project,parts,plan)),
                rulesSha256:await sha(referenceReviewRules),kicadVersion:'test-only',
                findings:1,status:'findings',independentDrcExecuted:true,geometryReviewed:false,orderReady:false,
                drc:{violations:[{type:'clearance',severity:'error',description:'Synthetic browser diagnostic',items:[{description:'Synthetic pad R1.1',pos:{x:96.25,y:102.5}}]}],unconnected_items:[]}};
            }""", {"base":base_catalog,"doc":saved(),"plan":json.loads(raw)})
            def set_drc(report):
                review_page.locator("#reference-drc-file").set_input_files({
                    "name":"drc.json","mimeType":"application/json","buffer":json.dumps(report).encode()})
                review_page.locator("#reference-drc-submit").click()
            set_drc(dict(drc, boardSha256="0"*64))
            expect(review_page.locator("#reference-drc-status")).to_contain_text("取込拒否")
            set_drc(drc)
            expect(review_page.locator("#reference-drc-status")).to_contain_text("出典未認証")
            expect(review_page.locator("#reference-drc-results")).to_contain_text("Synthetic browser diagnostic")
            expect(review_page.locator("#reference-drc-results")).to_contain_text("Synthetic pad R1.1 (X -3.750, Y -2.500)")
            reference_marker = review_page.locator("#reference-drc-results button", has_text="基板上に表示／解除")
            reference_marker.click()
            expect(reference_marker).to_have_attribute("aria-pressed", "true")
            expect(review_page.locator('#pcb-view [data-drc-finding="reference"] [data-drc-marker]')).to_have_attribute("transform", "translate(-3.75 2.5)")
            reference_marker.click()
            expect(review_page.locator("#pcb-view [data-drc-finding]")).to_have_count(0)
            reference_marker.click()
            assert saved() == placed
            with review_page.expect_download() as download_info:
                review_page.locator("#reference-review-export").click()
            bundle_raw = Path(download_info.value.path()).read_bytes()
            bundle = json.loads(bundle_raw)
            assert bundle["plan"] == json.loads(raw) and bundle["drcReport"] == drc
            assert bundle["orderReady"] is False
            review_page.locator("#reference-route-clear").click()
            expect(review_page.locator("#pcb-view [data-drc-finding]")).to_have_count(0)
            expect(review_page.locator("#reference-review-export")).to_be_disabled()
            expect(review_page.locator("#reference-route-net")).to_be_disabled()
            expect(review_page.locator("#reference-route-metrics")).to_have_text("")
            set_plan(json.dumps(dict(bundle, orderReady=True)).encode())
            review_page.locator("#reference-route-submit").click()
            expect(review_page.locator("#reference-route-status")).to_contain_text("取込拒否")
            expect(review_page.locator("#pcb-view [data-reference-route-plan]")).to_have_count(0)
            set_plan(bundle_raw)
            review_page.locator("#reference-route-submit").click()
            expect(review_page.locator("#reference-drc-results")).to_contain_text("Synthetic browser diagnostic")
            expect(review_page.locator("#reference-drc-results")).to_contain_text("Synthetic pad R1.1 (X -3.750, Y -2.500)")
            expect(review_page.locator("#reference-review-export")).to_be_enabled()
            assert saved() == placed
            reference_marker.click()
            review_page.locator("#route-mode").check()
            expect(review_page.locator('#pcb-view [data-drc-finding="reference"] [data-drc-marker]')).to_have_count(1)
            expect(review_page.locator("#pcb-view [data-reference-route-plan]")).to_have_count(1)
            review_page.locator("#route-mode").uncheck()
            review_page.locator("#project-name").fill("Stale plan")
            review_page.locator("#board-form button").first.click()
            expect(review_page.locator("#pcb-view [data-reference-route-plan]")).to_have_count(0)
            expect(review_page.locator("#reference-drc-status")).to_have_text("")
            expect(review_page.locator("#reference-drc-results")).to_have_text("")
            expect(review_page.locator("#pcb-view [data-drc-finding]")).to_have_count(0)
            review_page.locator("#reference-route-submit").click()
            expect(review_page.locator("#reference-route-status")).to_contain_text("revision mismatch")
            # Mixed actual LCSC geometry: one local IC and one registered passive.
            fp_path = ROOT / "dist" / "footprint-preview.json"
            registered = json.loads(fp_path.read_text())["parts"]["C17414"]["pads"]
            resistor_left = min(registered, key=lambda p: p["x"])
            mixed = json.loads(json.dumps(placed))
            mixed["project"]["components"][1] = dict(ref="R1", lcsc="C17414",
                pcb=pos(10, right["y"]-resistor_left["y"]), schematic=pos(10, 0))
            mixed["project"]["nets"][0]["pins"][1] = dict(ref="R1", pin=resistor_left["pin"])
            load_workspace(mixed)
            expect(review_page.locator('#pcb-view [data-ref="R1"] [data-pad]')).to_have_count(2)
            with tempfile.TemporaryDirectory() as tmp:
                cp, wp = Path(tmp)/"catalog.json", Path(tmp)/"workspace.json"
                cp.write_text(json.dumps(base_catalog))
                wp.write_text(json.dumps(saved()))
                mixed_raw = subprocess.run(["bun", "run", "scripts/workspace-reference-route.mjs",
                    str(cp), str(wp), str(fp_path)], cwd=ROOT, check=True, capture_output=True, timeout=100).stdout
            mixed_report = json.loads(mixed_raw)
            assert mixed_report["version"] == 2
            set_plan(json.dumps(dict(mixed_report, registeredFootprintsSha256="0"*64)).encode())
            review_page.locator("#reference-route-submit").click()
            expect(review_page.locator("#reference-route-status")).to_contain_text("footprint revision mismatch")
            set_plan(mixed_raw)
            review_page.locator("#reference-route-submit").click()
            expect(review_page.locator("#reference-route-status")).to_contain_text("1 ネットの参考配線候補")
            expect(review_page.locator("#pcb-view [data-reference-segment]")).not_to_have_count(0)
            assert saved() == mixed
            expect(review_page.locator('#pcb-view [data-ref="U1"] [data-pad]')).to_have_count(0)
            expect(review_page.locator("#reference-route-adopt")).to_be_disabled()
            # Local and mixed opt-in plans are adopted atomically, without fabrication admission.
            for original in (placed, mixed):
                opted = json.loads(json.dumps(original))
                opted["evidence"][0]["editableDraft"] = True
                load_workspace(opted)
                if not review_page.locator("#reference-route-form").is_visible():
                    review_page.locator("#reference-route-panel > summary").click()
                with tempfile.TemporaryDirectory() as tmp:
                    cp, wp, rp = (Path(tmp)/name for name in ("catalog.json", "workspace.json", "plan.json"))
                    cp.write_text(json.dumps(base_catalog))
                    wp.write_text(json.dumps(saved()))
                    extra = [str(fp_path)] if original is mixed else []
                    adopted_raw = subprocess.run(["bun", "run", "scripts/workspace-reference-route.mjs",
                        str(cp), str(wp), *extra], cwd=ROOT, check=True, capture_output=True, timeout=100).stdout
                    rp.write_bytes(adopted_raw)
                    cli = json.loads(subprocess.run(["node", "scripts/workspace-adopt-route.mjs",
                        str(cp), str(wp), str(rp), *extra], cwd=ROOT, check=True, capture_output=True, timeout=30).stdout)
                set_plan(adopted_raw)
                review_page.locator("#reference-route-submit").click()
                expect(review_page.locator("#reference-route-adopt")).to_be_enabled()
                assert saved() == opted
                review_page.locator("#reference-route-adopt").click()
                expect(review_page.locator("#status")).to_contain_text("仮配線に反映しました")
                assert saved() == cli
                assert cli["evidence"] == opted["evidence"]
                assert len(cli["project"]["routes"]) == 1
                review_page.reload()
                expect(review_page.locator("#routes")).to_contain_text("T1 / LINK")
                assert saved() == cli
                # Synthetic diagnostic; actual KiCad output is tested in manufacturing CI.
                review_page.locator("#saved-drc-panel > summary").click()
                diagnostic = review_page.evaluate("""async ({base,doc,fp}) => {
                  const {savedWorkspaceReviewBoard} = await import('./saved-workspace-review.js');
                  const {referenceReviewRules} = await import('./reference-review-board.js');
                  const {importReviewedPart} = await import('./browser-reviewed-part-import.js');
                  const hash = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),x=>x.toString(16).padStart(2,'0')).join('');
                  const review=savedWorkspaceReviewBoard(base,doc,fp,importReviewedPart);
                  return {format:'pcbwb-saved-workspace-drc-report',version:1,scope:'untrusted-saved-copper-geometry-only',
                    workspaceSha256:await hash(JSON.stringify(doc)),catalogSha256:await hash(JSON.stringify(base)),
                    ...(review.registeredCount?{registeredFootprintsSha256:await hash(JSON.stringify(fp))}:{}),
                    boardSha256:await hash(review.source),rulesSha256:await hash(referenceReviewRules),
                    routes:review.routes,segments:review.segments,vias:review.vias,kicadVersion:'Synthetic test',
                    findings:1,status:'findings',independentDrcExecuted:true,geometryReviewed:false,orderReady:false,
                    drc:{violations:[],unconnected_items:[{type:'unconnected_items',severity:'error',description:'Synthetic saved copper diagnostic',items:[{description:'Synthetic via',pos:{x:100,y:100}}]}]}};
                }""", {"base":base_catalog,"doc":cli,"fp":json.loads(fp_path.read_text())})
                # Actual browser downloads must match the exact review DRC inputs.
                import hashlib
                for control, filename, field in (
                    ("#saved-review-board-export", "reference.kicad_pcb", "boardSha256"),
                    ("#saved-review-rules-export", "reference.kicad_dru", "rulesSha256"),
                ):
                    with review_page.expect_download() as review_download:
                        review_page.locator(control).click()
                    download = review_download.value
                    assert download.suggested_filename == filename
                    assert hashlib.sha256(Path(download.path()).read_bytes()).hexdigest() == diagnostic[field]
                expect(review_page.locator("#saved-review-export-status")).to_contain_text("製造不可")
                assert saved() == cli
                # The same explicit margin experiment on each local/mixed fixture.
                review_page.locator("#saved-review-custom-margins").check()
                review_page.locator("#saved-review-mask-margin").fill("0.01")
                review_page.locator("#saved-review-paste-margin").fill("-0.02")
                with review_page.expect_download() as settings_download:
                    review_page.locator("#saved-review-settings-export").click()
                settings_file = settings_download.value
                assert settings_file.suggested_filename == "reference-mask-paste-settings.json"
                assert json.loads(Path(settings_file.path()).read_text()) == {
                    "maskExpansionMm":0.01,"pasteExpansionMm":-0.02}
                with review_page.expect_download() as margin_download:
                    review_page.locator("#saved-review-board-export").click()
                adjusted = Path(margin_download.value.path()).read_bytes()
                assert b"(solder_mask_margin 0.01) (solder_paste_margin -0.02)" in adjusted
                unchanged = adjusted.replace(b" (solder_mask_margin 0.01) (solder_paste_margin -0.02)",b"")
                assert hashlib.sha256(unchanged).hexdigest() == diagnostic["boardSha256"]
                assert saved() == cli
                review_page.locator("#saved-review-mask-margin").fill("0.0005")
                review_page.locator("#saved-review-board-export").click()
                expect(review_page.locator("#saved-review-export-status")).to_contain_text("出力拒否")
                assert saved() == cli
                review_page.locator("#saved-review-custom-margins").uncheck()
                expect(review_page.locator("#saved-review-settings-export")).to_be_disabled()
                with review_page.expect_download() as default_download:
                    review_page.locator("#saved-review-board-export").click()
                assert hashlib.sha256(Path(default_download.value.path()).read_bytes()).hexdigest() == diagnostic["boardSha256"]
                assert saved() == cli
                def set_saved_drc(report):
                    review_page.locator("#saved-drc-file").set_input_files({
                        "name":"saved-drc.json","mimeType":"application/json","buffer":json.dumps(report).encode()})
                    review_page.locator("#saved-drc-submit").click()
                adjusted_diagnostic = {**diagnostic,"boardSha256":hashlib.sha256(adjusted).hexdigest()}
                set_saved_drc(adjusted_diagnostic)
                expect(review_page.locator("#saved-drc-status")).to_contain_text("取込拒否")
                review_page.locator("#saved-review-custom-margins").check()
                review_page.locator("#saved-review-mask-margin").fill("0.01")
                set_saved_drc(diagnostic)
                expect(review_page.locator("#saved-drc-status")).to_contain_text("取込拒否")
                set_saved_drc(adjusted_diagnostic)
                expect(review_page.locator("#saved-drc-status")).to_contain_text("指定開口との照合")
                expect(review_page.locator("#saved-drc-results")).to_contain_text("Synthetic saved copper diagnostic")
                expect(review_page.locator("#saved-drc-results")).to_contain_text("Synthetic via (X 0.000, Y 0.000)")
                saved_marker = review_page.locator("#saved-drc-results button", has_text="基板上に表示／解除")
                saved_marker.click()
                expect(review_page.locator('#pcb-view [data-drc-finding="saved"] [data-drc-marker]')).to_have_attribute("transform", "translate(0 0)")
                review_page.locator("#saved-review-paste-margin").fill("0")
                expect(review_page.locator("#pcb-view [data-drc-finding]")).to_have_count(0)
                expect(review_page.locator("#saved-drc-status")).to_have_text("")
                set_saved_drc(adjusted_diagnostic)
                expect(review_page.locator("#saved-drc-status")).to_contain_text("取込拒否")
                review_page.locator("#saved-review-custom-margins").uncheck()
                assert saved() == cli
                set_saved_drc({**diagnostic,"boardSha256":"0"*64})
                expect(review_page.locator("#saved-drc-status")).to_contain_text("取込拒否")
                set_saved_drc(diagnostic)
                expect(review_page.locator("#saved-drc-status")).to_contain_text("出典未認証")
                expect(review_page.locator("#saved-drc-results")).to_contain_text("Synthetic saved copper diagnostic")
                expect(review_page.locator("#saved-drc-results")).to_contain_text("Synthetic via (X 0.000, Y 0.000)")
                saved_marker.click()
                expect(saved_marker).to_have_attribute("aria-pressed", "true")
                assert saved() == cli
                review_page.locator("#project-name").fill(cli["project"]["name"]+" changed")
                review_page.locator("#board-form button").first.click()
                expect(review_page.locator("#saved-drc-status")).to_have_text("")
                expect(review_page.locator("#saved-drc-results")).to_have_text("")
                expect(review_page.locator("#pcb-view [data-drc-finding]")).to_have_count(0)
                set_saved_drc(diagnostic)
                expect(review_page.locator("#saved-drc-status")).to_contain_text("取込拒否")
                load_workspace(cli)
                review_page.locator("#manufacture").click()
                expect(review_page.locator("#manufacture-status")).to_contain_text("ローカル論理設計用部品")
                if not review_page.locator("#reference-route-form").is_visible():
                    review_page.locator("#reference-route-panel > summary").click()
            # Registered-only route planning and explicit browser adoption, with
            # actual built footprint geometry on two independent generic boards.
            for fixture in ("native-resistors-manual", "native-rc-manual"):
                original = json.loads((ROOT / "projects" / fixture / "native.json").read_text())
                original.pop("routes")
                load_workspace(original)
                expect(review_page.locator("#status")).to_contain_text("JSONを読み込みました")
                assert saved() == original
                with tempfile.TemporaryDirectory() as tmp:
                    cp, wp, rp = (Path(tmp)/name for name in ("catalog.json", "project.json", "plan.json"))
                    cp.write_text(json.dumps(base_catalog))
                    wp.write_text(json.dumps(saved()))
                    registered_raw = subprocess.run(["bun", "run", "scripts/workspace-reference-route.mjs",
                        str(cp), str(wp), str(fp_path)], cwd=ROOT, check=True, capture_output=True, timeout=100).stdout
                    rp.write_bytes(registered_raw)
                    cli = json.loads(subprocess.run(["node", "scripts/workspace-adopt-route.mjs",
                        str(cp), str(wp), str(rp), str(fp_path)], cwd=ROOT, check=True, capture_output=True, timeout=30).stdout)
                set_plan(registered_raw)
                review_page.locator("#reference-route-submit").click()
                expect(review_page.locator("#reference-route-adopt")).to_be_enabled()
                assert saved() == original
                review_page.locator("#reference-route-adopt").click()
                expect(review_page.locator("#status")).to_contain_text("仮配線に反映しました")
                assert saved() == cli
                assert len(cli["routes"]) == len(original["nets"])
                expect(review_page.locator("#pcb-view [data-reference-route-plan]")).to_have_count(0)
                expect(review_page.locator("#reference-route-adopt")).to_be_disabled()
                review_page.reload()
                expect(review_page.locator("#routes tbody tr")).to_have_count(len(cli["routes"]))
                assert saved() == cli
                with review_page.expect_download() as adopted_download:
                    review_page.locator("#export").click()
                assert json.loads(Path(adopted_download.value.path()).read_text()) == cli
                # Edit an adopted track in place, without changing its logical identity.
                route = cli["routes"][0]
                form = review_page.locator(f'[data-route-edit="{route["id"]}"]')
                form.locator("..").locator("summary").click()
                form.get_by_label(f'{route["id"]} 幅 mm', exact=True).fill("0.31")
                point_input = form.get_by_label(f'{route["id"]} 経由点', exact=True)
                original_points = point_input.input_value()
                point_input.fill("1000,0")
                form.get_by_role("button", name="更新").click()
                expect(review_page.locator("#status")).to_contain_text("outside board")
                assert saved() == cli
                point_input.fill(original_points)
                form.get_by_role("button", name="更新").click()
                expect(review_page.locator("#status")).to_contain_text("仮配線を更新しました")
                edited = json.loads(json.dumps(cli))
                edited["routes"][0]["width"] = 0.31
                assert saved() == edited
                review_page.reload()
                expect(review_page.locator("#routes tbody tr")).to_have_count(len(cli["routes"]))
                assert saved() == edited
                net = edited["routes"][0]["net"]
                review_page.locator("#route-remove-net").select_option(net)
                expect(review_page.locator("#route-remove-net-submit")).to_be_enabled()
                review_page.locator("#route-remove-net-submit").click()
                expected = {**edited, "routes": [r for r in edited["routes"] if r["net"] != net]}
                assert saved() == expected
                expect(review_page.locator("#route-remove-net-submit")).to_be_disabled()
                review_page.locator("#undo").click()
                assert saved() == edited
                review_page.locator("#redo").click()
                assert saved() == expected
                review_page.locator("#undo").click()
                assert saved() == edited
                review_page.locator("#routes").get_by_role("button", name="削除").first.click()
                assert len(saved()["routes"]) == len(cli["routes"]) - 1
                # Reload closes details; reopen for the next file import.
                review_page.locator("#reference-route-panel > summary").click()
            load_workspace(workspace)
            expect(review_page.locator('#pcb-view [data-ref="U2"]')).to_have_count(0)
            assert saved() == workspace
            # Two overlapping reads, with the newer one restoring the exact
            # current snapshot: a snapshot-only guard cannot detect this race.
            # Exercise the actual browser handler with a controllable file read.
            review_page.evaluate("""async doc => {
              const input=document.getElementById("import");
              const stale=structuredClone(doc);stale.project.name="Superseded import";
              let release;
              const target={files:[{size:1,text:()=>new Promise(r=>{release=r})}],value:"older"};
              const first=input.onchange({target});
              target.files=[{size:1,text:async()=>JSON.stringify(doc)}];target.value="newer";
              await input.onchange({target});
              release(JSON.stringify(stale));await first;
            }""", workspace)
            assert saved() == workspace
            expect(review_page.locator("#status")).to_contain_text("JSONを読み込みました")
            # Catalog collision on a later deployment must retain the raw original.
            review_page.unroute("**/catalog.json")
            review_page.reload()
            expect(review_page.locator("#status")).to_contain_text("保存データを復元できません")
            assert saved() == workspace
            with review_page.expect_download() as recovery_download:
                review_page.locator("#export").click()
            assert recovery_download.value.suggested_filename == "pcb-workbench-recovery.json"
            assert json.loads(Path(recovery_download.value.path()).read_text()) == workspace
            if before_search is None:
                page.evaluate("(key) => localStorage.removeItem(key)", KEY)
            else:
                page.evaluate("([key, data]) => localStorage.setItem(key, JSON.stringify(data))", [KEY, before_search])
            review_page.close()

            page.locator("#part-kind").select_option("ic")
            page.locator("#part-query").fill("SN74LVC1G125")
            expect(page.locator("#part")).to_have_value("C23654")
            page.locator("#add-component button").click()
            expect(page.locator('#schematic-view [data-ref="U1"] [data-pin]')).to_have_count(5)
            expect(page.locator('[data-pin-inspector="U1"] [data-inspection-pin="1"]')).to_contain_text("Pin 1 OE_N")
            expect(page.locator('[data-pin-inspector="U1"] [data-inspection-pin="5"]')).to_contain_text("Pin 5 VCC")
            ic_geometry = json.loads((ROOT / "dist" / "footprint-preview.json").read_text())["parts"]["C23654"]
            assert len(ic_geometry["pads"]) == 5
            expect(page.locator('#pcb-view [data-ref="U1"] [data-pad]')).to_have_count(5)
            expect(page.locator('#pcb-view [data-ref="U1"] [data-preview-pad]')).to_have_count(0)
            expect(page.locator("#footprint-status")).to_contain_text("未配線2端子ネットの自動補完は製造試験候補")
            place("U1", "schematic", -10)
            place("U1", "pcb", -10)
            page.locator("#add-component button").click()
            place("U2", "schematic", 10)
            place("U2", "pcb", 10)
            page.locator('#schematic-view [data-ref="U1"] [data-pin="4"]').click()
            page.locator('#schematic-view [data-ref="U2"] [data-pin="2"]').click()
            page.locator("#route-mode").check()
            page.locator('#pcb-view [data-ref="U1"] [data-pad="4"]').click()
            page.locator('#pcb-view [data-ref="U2"] [data-pad="2"]').click()
            assert len(saved()["routes"]) == 1
            expect(page.locator("#pcb-view [data-ratline]")).to_have_count(0)
            ic_project = saved()
            page.reload()
            expect(page.locator("#routes")).to_contain_text("U1:4")
            expect(page.locator("#routes")).to_contain_text("U2:2")
            assert saved() == ic_project
            # Explicit import migrates historical local identities only after
            # exact pad/identity parity with the published registered snapshot.
            mos = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-manual-coupons.mjs")], cwd=ROOT))[0]["project"]
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "migration-project.json"
                workspace_path = Path(directory) / "migration-workspace.json"
                for coupon in (ic_project, mos):
                    path.write_text(json.dumps(coupon), encoding="utf-8")
                    source = subprocess.check_output(["node", str(ROOT / "tests/fixtures/qualified-workspace-coupon.mjs"), str(path)], cwd=ROOT)
                    workspace_path.write_bytes(source)
                    page.locator("#import").set_input_files(workspace_path)
                    expect(page.locator("#status")).to_contain_text("登録部品へ移行しました")
                    assert saved() == coupon
                    assert workspace_path.read_bytes() == source
                    page.reload()
                    expect(page.locator("#status")).to_contain_text("保存済みプロジェクトを復元しました")
                    assert saved() == coupon
                    bad = json.loads(source)
                    bad["evidence"][0]["preview"]["previewPads"][0]["x"] += .1
                    workspace_path.write_text(json.dumps(bad), encoding="utf-8")
                    page.locator("#import").set_input_files(workspace_path)
                    expect(page.locator("#status")).to_contain_text("registered footprint differs")
                    assert saved() == coupon
                path.write_text(json.dumps(ic_project), encoding="utf-8")
                page.locator("#import").set_input_files(path)
                expect(page.locator("#status")).to_contain_text("JSONを読み込みました")
                assert saved() == ic_project
            expect(page.locator("#diagnostics")).to_contain_text("部分配線ネット・全自動配線時のゾーン・発注は不可")
            page.locator("#new").click()
            assert saved()["components"] == []
            assert not saved().get("routes")
            page.locator("#part-kind").select_option("ic")
            page.locator("#part-query").fill("SN74LVC1G17DBVR")
            expect(page.locator("#part")).to_have_value("C7836")
            page.locator("#add-component button").click()
            expect(page.locator('#schematic-view [data-ref="U1"] [data-pin]')).to_have_count(5)
            expect(page.locator('[data-pin-inspector="U1"] [data-inspection-pin="1"]')).to_contain_text("Pin 1 NC")
            expect(page.locator('[data-pin-inspector="U1"] [data-inspection-pin="4"]')).to_contain_text("Pin 4 Y")
            expect(page.locator('#pcb-view [data-ref="U1"] [data-pad]')).to_have_count(0)
            schmitt_project = saved()
            page.get_by_text("部品の独立資料照合", exact=True).click()
            page.locator("#part-audit-c7836").click()
            expect(page.locator("#part-audit-results")).to_contain_text("C7836 / SN74LVC1G17DBVR / U1")
            expect(page.locator("#part-audit-results")).to_contain_text("ピン一致: 5/5")
            expect(page.locator("#part-audit-status")).to_contain_text("配線/製造承認ではありません")
            assert saved() == schmitt_project
            page.reload()
            expect(page.locator('#schematic-view [data-ref="U1"] [data-pin]')).to_have_count(5)
            assert saved() == schmitt_project
            page.locator("#new").click()
            page.locator("#part-kind").select_option("ic")
            page.locator("#part-query").fill("LM358DR")
            expect(page.locator("#part")).to_have_value("C5423")
            page.locator("#add-component button").click()
            expect(page.locator('#schematic-view [data-ref="U1"] [data-pin]')).to_have_count(8)
            expect(page.locator('[data-pin-inspector="U1"] [data-inspection-pin="4"]')).to_contain_text("Pin 4 V_N")
            expect(page.locator('[data-pin-inspector="U1"] [data-inspection-pin="8"]')).to_contain_text("Pin 8 V_P")
            lm_geometry = json.loads((ROOT / "dist" / "footprint-preview.json").read_text())["parts"]["C5423"]
            assert lm_geometry["pads"] == []
            assert len(lm_geometry["previewPads"]) == 8
            pill_pads = [p for p in lm_geometry["previewPads"] if p["shape"] == "pill"]
            assert pill_pads, "actual LM358DR import should contain pill pads"
            expect(page.locator('#pcb-view [data-ref="U1"] [data-preview-pad]')).to_have_count(8)
            for pad in pill_pads:
                actual_pad = page.locator(f'#pcb-view [data-ref="U1"] [data-preview-pad="{pad["pin"]}"]')
                assert abs(float(actual_pad.get_attribute("rx")) - pad["radius"]) < 1e-8
                assert abs(float(actual_pad.get_attribute("ry")) - pad["radius"]) < 1e-8
            expect(page.locator('#pcb-view [data-ref="U1"] [data-pad]')).to_have_count(0)
            expect(page.locator("#footprint-status")).to_contain_text("参考配線用形状あり: U1")
            lm_project = saved()
            page.reload()
            expect(page.locator('#schematic-view [data-ref="U1"] [data-pin]')).to_have_count(8)
            assert saved() == lm_project
            # Actual registered geometry, ordinary catalog, no local opt-in.
            right = sorted((p for p in lm_geometry["previewPads"] if p["x"] > 0), key=lambda p: p["y"])[0]
            all_fp = json.loads((ROOT / "dist" / "footprint-preview.json").read_text())
            for second in ("C5423", "C17414"):
                target = sorted((p for p in lm_geometry["previewPads"] if p["x"] < 0), key=lambda p: p["y"])[0] if second == "C5423" else min(all_fp["parts"][second]["pads"], key=lambda p: p["x"])
                ref = "U2" if second == "C5423" else "R1"
                pos = lambda x, y: dict(x=x, y=y, rotation=0)
                original = dict(schemaVersion=1, name="Registered reference", board=dict(width=50, height=40),
                    components=[dict(ref="U1", lcsc="C5423", pcb=pos(-10, 0), schematic=pos(-10, 0)),
                                dict(ref=ref, lcsc=second, pcb=pos(10, right["y"]-target["y"]), schematic=pos(10, 0))],
                    nets=[dict(name="LINK", pins=[dict(ref="U1", pin=right["pin"]), dict(ref=ref, pin=target["pin"])])])
                with tempfile.TemporaryDirectory() as tmp:
                    wp = Path(tmp)/"registered.json"
                    wp.write_text(json.dumps(original))
                    page.locator("#import").set_input_files(wp)
                    expect(page.locator("#status")).to_contain_text("JSONを読み込みました")
                    assert saved() == original
                    wp.write_text(json.dumps(saved()))
                    raw = subprocess.run(["bun", "run", "scripts/workspace-reference-route.mjs",
                        str(ROOT/"dist"/"catalog.json"), str(wp), str(ROOT/"dist"/"footprint-preview.json")],
                        cwd=ROOT, check=True, capture_output=True, timeout=100).stdout
                if not page.locator("#reference-route-form").is_visible():
                    page.locator("#reference-route-panel > summary").click()
                page.locator("#reference-route-file").set_input_files(dict(name="plan.json", mimeType="application/json", buffer=raw))
                page.locator("#reference-route-submit").click()
                expect(page.locator("#reference-route-status")).to_contain_text("仮配線反映不可: U1"+(", U2" if second == "C5423" else ""))
                expect(page.locator("#pcb-view [data-reference-segment]")).not_to_have_count(0)
                expect(page.locator("#reference-route-adopt")).to_be_disabled()
                # Browser assembly tables match the offline CLI on the same
                # placed registered IC/IC and IC/passive model, not a centroid.
                if not page.locator("#assembly-review-bom").is_visible():
                    page.locator("#assembly-review-bom").locator("..").locator("summary").click()
                with page.expect_download() as bom_download:
                    page.locator("#assembly-review-bom").click()
                with page.expect_download() as placement_download:
                    page.locator("#assembly-review-placement").click()
                assert bom_download.value.suggested_filename == "REVIEW_ONLY-parts.csv"
                assert placement_download.value.suggested_filename == "REVIEW_ONLY-placement.csv"
                with tempfile.TemporaryDirectory() as tmp:
                    wp, out = Path(tmp)/"workspace.json", Path(tmp)/"review"
                    wp.write_text(json.dumps(saved()))
                    subprocess.run(["node", "scripts/workspace-review-export.mjs", "--assembly-review",
                        str(ROOT/"dist"/"catalog.json"), str(wp), str(out), str(ROOT/"dist"/"footprint-preview.json")],
                        cwd=ROOT, check=True, capture_output=True, timeout=30)
                    assert Path(bom_download.value.path()).read_bytes() == (out/"REVIEW_ONLY-parts.csv").read_bytes()
                    assert Path(placement_download.value.path()).read_bytes() == (out/"REVIEW_ONLY-placement.csv").read_bytes()
                assert saved() == original
                # Offline export of the exact candidate, without allowing editable copper.
                expect(page.locator("#reference-plan-board-export")).to_be_enabled()
                with page.expect_download() as board_download:
                    page.locator("#reference-plan-board-export").click()
                candidate_board = Path(board_download.value.path()).read_bytes()
                assert b"(kicad_pcb " in candidate_board and b"roundrect" in candidate_board
                assert b"(segment " in candidate_board
                with page.expect_download() as rules_download:
                    page.locator("#reference-plan-rules-export").click()
                candidate_rules = Path(rules_download.value.path()).read_bytes()
                assert b"Reference copper clearance" in candidate_rules
                with tempfile.TemporaryDirectory() as tmp:
                    wp, pp = Path(tmp)/"workspace.json", Path(tmp)/"plan.json"
                    wp.write_text(json.dumps(saved()))
                    pp.write_bytes(raw)
                    # Use the same serializer as the independent CLI, not the browser UI.
                    script = """import {readFileSync} from 'node:fs';
import {referenceRouteFootprints} from './site/draft-workspace.js';
import {serializeReferenceBoard} from './site/reference-review-board.js';
const [cp,wp,pp,fp]=process.argv.slice(1).map(p=>JSON.parse(readFileSync(p,'utf8')));
const {parts}=referenceRouteFootprints(cp,wp,[],fp);
process.stdout.write(serializeReferenceBoard(wp,parts,pp));"""
                    expected = subprocess.run(["node", "--input-type=module", "-e", script,
                        str(ROOT/"dist"/"catalog.json"), str(wp), str(pp), str(ROOT/"dist"/"footprint-preview.json")],
                        cwd=ROOT, check=True, capture_output=True, timeout=30).stdout
                    assert candidate_board == expected
                assert saved() == original
                # Audit actual published registered pads in each generic layout.
                if not page.locator("#part-audit-form").is_visible():
                    page.get_by_text("部品の独立資料照合", exact=True).click()
                audit_bundle = dict(format="pcbwb-independent-part-references", version=1,
                    parts=[dict(lcsc="C5423", pinout=pin_ref, landPattern=land_ref)])
                page.locator("#part-audit-file").set_input_files(dict(name="reference.json", mimeType="application/json", buffer=json.dumps(audit_bundle).encode()))
                page.locator("#part-audit-submit").click()
                expect(page.locator("#part-audit-results")).to_contain_text("C5423 / LM358DR / U1"+(", U2" if second == "C5423" else ""))
                expect(page.locator("#part-audit-results")).to_contain_text("ピン一致: 8/8")
                expect(page.locator("#part-audit-results")).to_contain_text("最大中心差")
                expect(page.locator("#part-audit-status")).to_contain_text("配線/製造承認ではありません")
                expect(page.locator("#part-audit-export")).to_be_enabled()
                with page.expect_download() as audit_download:
                    page.locator("#part-audit-export").click()
                browser_report = json.loads(Path(audit_download.value.path()).read_text())
                with tempfile.TemporaryDirectory() as tmp:
                    wp, rp = Path(tmp)/"workspace.json", Path(tmp)/"refs.json"
                    wp.write_text(json.dumps(saved()))
                    rp.write_text(json.dumps(audit_bundle))
                    cli = subprocess.run(["node", "scripts/workspace-part-audit.mjs",
                        str(ROOT/"dist"/"catalog.json"), str(wp), str(rp), str(ROOT/"dist"/"footprint-preview.json")],
                        cwd=ROOT, capture_output=True, timeout=30)
                    assert cli.returncode in (0, 2), cli.stderr.decode()
                    assert browser_report == json.loads(cli.stdout)
                assert browser_report["orderReady"] is False and browser_report["sourceAuthenticated"] is False
                assert saved() == original
                page.locator("#reference-route-clear").click()
                expect(page.locator("#reference-plan-board-export")).to_be_disabled()
                expect(page.locator("#reference-plan-rules-export")).to_be_disabled()
                # Explicitly enable and save real published rounded-pad geometry.
                page.get_by_text("登録済み参考パッドで仮配線を編集（実験用）", exact=True).click()
                picker = page.locator("#registered-draft-choices")
                expect(picker).to_contain_text("参考形状あり・許可待ち")
                dialog_policy["accept"] = False
                picker.get_by_role("button", name="許可可能な 1 型番を一括選択・許可").click()
                dialog_policy["accept"] = True
                assert saved() == original
                page.locator("#registered-draft-consent").check()
                picker.get_by_role("button", name="C5423 を選択").click()
                expect(page.locator("#registered-draft-id")).to_have_value("C5423")
                expect(page.locator("#registered-draft-consent")).not_to_be_checked()
                assert saved() == original
                picker.get_by_role("button", name="許可可能な 1 型番を一括選択・許可").click()
                expect(picker).to_contain_text("許可中（製造不可）")
                expect(page.locator("#registered-draft-status")).to_contain_text("仮配線編集可")
                expect(page.locator('#pcb-view [data-ref="U1"] [data-pad]')).to_have_count(8)
                page.locator("#route-from").select_option("U1:"+right["pin"])
                page.locator("#route-to").select_option(ref+":"+target["pin"])
                page.locator("#route-form button").click()
                expect(page.locator("#status")).to_contain_text("ブラウザ保存済み")
                edited = saved()
                assert edited["evidence"][0]["registeredDraft"] is True
                assert edited["evidence"][0]["preview"]["previewPads"] == lm_geometry["previewPads"]
                assert len(edited["project"]["routes"]) == 1
                page.reload()
                expect(page.locator('#pcb-view [data-ref="U1"] [data-pad]')).to_have_count(8)
                assert saved() == edited
                if not page.locator("#part-audit-form").is_visible():
                    page.get_by_text("部品の独立資料照合", exact=True).click()
                page.locator("#part-audit-file").set_input_files(dict(name="reference.json", mimeType="application/json", buffer=json.dumps(audit_bundle).encode()))
                page.locator("#part-audit-submit").click()
                expect(page.locator("#part-audit-results")).to_contain_text("保存済み登録スナップショット")
                expect(page.locator("#part-audit-results")).to_contain_text("公開形状との厳密照合: 一致")
                assert saved() == edited
                # Export the actual portable document and restore into a blank workspace.
                with page.expect_download() as workspace_download:
                    page.locator("#export").click()
                payload = Path(workspace_download.value.path()).read_bytes()
                assert json.loads(payload) == edited
                page.locator("#new").click()
                assert saved()["components"] == []
                page.locator("#import").set_input_files(dict(name="registered-draft.json", mimeType="application/json", buffer=payload))
                expect(page.locator("#status")).to_contain_text("JSONを読み込みました")
                expect(page.locator('#pcb-view [data-ref="U1"] [data-pad]')).to_have_count(8)
                assert saved() == edited
                # Malformed explicit opt-in is rejected; it cannot fall back to migration.
                bad = json.loads(payload)
                bad["evidence"][0]["registeredDraft"] = False
                page.locator("#import").set_input_files(dict(name="invalid.json", mimeType="application/json", buffer=json.dumps(bad).encode()))
                expect(page.locator("#status")).to_contain_text("読込失敗")
                assert saved() == edited
                # Revoke only after removing attached copper, then reload as ordinary JSON.
                details = page.locator("#registered-draft-form").locator("..")
                if details.get_attribute("open") is None:
                    details.locator("summary").click()
                page.locator("#registered-draft-id").fill("C5423")
                expect(page.locator("#registered-draft-active")).to_have_text("C5423")
                page.locator("#registered-draft-disable").click()
                expect(page.locator("#registered-draft-status")).to_contain_text("解除拒否")
                assert saved() == edited
                page.locator("#routes").get_by_role("button", name="削除").click()
                page.locator("#registered-draft-disable").click()
                expect(page.locator("#registered-draft-status")).to_contain_text("解除済み")
                expect(page.locator("#registered-draft-active")).to_have_text("なし")
                plain = saved()
                assert "evidence" not in plain and not plain.get("routes")
                assert plain["components"] == edited["project"]["components"]
                assert plain["nets"] == edited["project"]["nets"]
                page.reload()
                assert saved() == plain
                expect(page.locator('#pcb-view [data-ref="U1"] [data-pad]')).to_have_count(0)
                expect(page.locator('#pcb-view [data-ref="U1"] [data-preview-pad]')).to_have_count(8)
            # Two distinct reference-only IC identities plus a passive, using real
            # published pad snapshots. The batch must survive a portable reload.
            mixed = dict(schemaVersion=1, name="Mixed registered references",
                board=dict(width=50, height=40),
                components=[dict(ref=ref, lcsc=lcsc, pcb=dict(x=x,y=0,rotation=0),
                                 schematic=dict(x=x,y=0,rotation=0))
                            for ref,lcsc,x in [("U1","C5423",-12),("U2","C7836",0),("R1","C17414",12)]],
                nets=[dict(name="SIGNAL", pins=[dict(ref="U1",pin="1"),dict(ref="U2",pin="2"),dict(ref="R1",pin="1")])])
            page.locator("#import").set_input_files(dict(name="mixed-registered.json", mimeType="application/json", buffer=json.dumps(mixed).encode()))
            expect(page.locator("#status")).to_contain_text("JSONを読み込みました")
            assert saved() == mixed
            # Select actual manufacturer nominal copper, not supplier geometry.
            refs = json.loads((ROOT/"tests"/"fixtures"/"ti-independent-land-patterns.json").read_text())
            preview_details = page.locator("#draft-preview-form").locator("..")
            if preview_details.get_attribute("open") is None:
                preview_details.locator("summary").click()
            for index, reference in enumerate(refs):
                page.locator("#draft-preview-file").set_input_files(dict(name="nominal.json",
                    mimeType="application/json", buffer=json.dumps(reference).encode()))
                before_selection = saved()
                page.locator("#draft-preview-editable").uncheck()
                page.locator("#draft-preview-submit").click()
                expect(page.locator("#draft-preview-status")).to_contain_text("明示的に許可")
                assert saved() == before_selection
                page.locator("#draft-preview-editable").check()
                dialog_policy["accept"] = False
                page.locator("#draft-preview-submit").click()
                expect(page.locator("#draft-preview-submit")).to_be_enabled()
                dialog_policy["accept"] = True
                assert saved() == before_selection
                page.locator("#draft-preview-submit").click()
                expect(page.locator("#draft-preview-status")).to_contain_text("独立資料の参考形状を固定")
                selected = saved()
                assert selected["project"] == mixed
                assert len(selected["evidence"]) == index + 1
                preview = selected["evidence"][-1]["preview"]
                assert preview["independentReference"] == reference
                assert preview["source"] == "independent manufacturer reference (review only)"
                assert preview["pads"] == [] and preview["orderReady"] is False
            page.reload()
            expect(page.locator('#pcb-view [data-ref="U1"] [data-pad]')).to_have_count(8)
            expect(page.locator('#pcb-view [data-ref="U2"] [data-pad]')).to_have_count(5)
            assert saved() == selected
            # Static browser export: exact stored copper with candidate library,
            # no server or KiCad claims, no workspace mutation.
            import hashlib, zipfile
            if not page.locator("#independent-review-project-export").is_visible():
                page.locator("#saved-drc-panel > summary").click()
            with page.expect_download() as original_download:
                page.locator("#saved-review-board-export").click()
            original_board = Path(original_download.value.path()).read_text()
            with page.expect_download() as portable_download:
                page.locator("#independent-review-project-export").click()
            assert portable_download.value.suggested_filename == "PCBWB-INDEPENDENT-PROJECT-UNVERIFIED-DO-NOT-ORDER.zip"
            with zipfile.ZipFile(portable_download.value.path()) as archive:
                manifest = json.loads(archive.read("manifest.json"))
                assert manifest["format"] == "pcbwb-browser-independent-review-project"
                assert manifest["independentDrcExecuted"] is False
                assert manifest["kicadRoundtripVerified"] is False
                assert manifest["orderReady"] is False
                assert manifest["covered"] == [dict(ref="U1",lcsc="C5423"),dict(ref="U2",lcsc="C7836")]
                assert manifest["uncovered"] == [dict(ref="R1",lcsc="C17414")]
                assert set(archive.namelist()) == set(manifest["files"]) | {"manifest.json"}
                assert "drc.json" not in archive.namelist()
                for name, digest in manifest["files"].items():
                    assert hashlib.sha256(archive.read(name)).hexdigest() == digest
                board = archive.read("reference.kicad_pcb").decode()
                assert "PCBWB_Review:PCBWB_REVIEW_C5423" in board and "PCBWB_Review:PCBWB_REVIEW_C7836" in board
                assert board.replace("PCBWB_Review:PCBWB_REVIEW_C5423","PCBWB:ReferenceOnly").replace("PCBWB_Review:PCBWB_REVIEW_C7836","PCBWB:ReferenceOnly") == original_board
                assert b"${KIPRJMOD}" in archive.read("fp-lib-table")
                for lcsc in ("C5423","C7836"):
                    assert archive.read("library/PCBWB_Review.pretty/PCBWB_REVIEW_"+lcsc+".kicad_mod").startswith(b"(footprint ")
            assert saved() == selected
            # Hosted transport test with a synthetic ZIP; actual KiCad is tested separately.
            import io
            hosted_state = {"mode": "valid", "posts": 0, "body": None}
            def hosted_review(route):
                if route.request.method == "GET":
                    return route.fulfill(json={"service":"pcbwb-independent-review-project-v1","orderReady":False,"independentDrc":True})
                raw = route.request.post_data_buffer
                assert json.loads(raw) == {"workspace":selected}
                hosted_state["posts"] += 1
                mode = hosted_state["mode"]
                drc = json.dumps({"violations":[{"type":"lib_footprint_issues","severity":"warning",
                    "description":"Missing library","items":[{"description":"Footprint R1"}]}],
                    "unconnected_items":[]}).encode()
                manifest = dict(format="pcbwb-independent-review-project",version=1,scope="portable-review-only",
                    independentDrcExecuted=True,sourceAuthenticated=False,geometryReviewed=False,
                    maskPasteReviewed=False,orderReady=False,findings=0 if mode=="count" else 1,
                    files={"drc.json":hashlib.sha256(drc).hexdigest() if mode!="drc_hash" else "0"*64})
                mock_zip = io.BytesIO()
                with zipfile.ZipFile(mock_zip,"w") as archive:
                    archive.writestr("review/manifest.json",json.dumps(manifest))
                    archive.writestr("review/drc.json",drc)
                    archive.writestr("source-request.json",raw if mode!="source" else b"other")
                body = hosted_state["body"] = mock_zip.getvalue()
                route.fulfill(status=200,body=body,content_type="application/zip",headers={
                    "X-PCBWB-Source-SHA256":hashlib.sha256(raw).hexdigest(),
                    "X-PCBWB-Bundle-SHA256":hashlib.sha256(body).hexdigest() if mode!="bundle_hash" else "0"*64})
            page.route("**/api/independent-review-project",hosted_review)
            with page.expect_download() as hosted_download:
                page.locator("#independent-review-project-hosted").click()
            assert hosted_download.value.suggested_filename == "PCBWB-INDEPENDENT-VERIFIED-REVIEW-DO-NOT-ORDER.zip"
            assert Path(hosted_download.value.path()).read_bytes() == hosted_state["body"]
            expect(page.locator("#saved-review-export-status")).to_contain_text("警告 1")
            expect(page.locator("#saved-review-export-status")).to_contain_text("Footprint R1")
            assert saved() == selected
            for mode, message in (("bundle_hash","内容が一致しません"),("source","内部入力が一致しません"),
                                  ("count","DRCレポートが一致しません"),("drc_hash","DRCレポートが一致しません")):
                hosted_state["mode"] = mode
                page.locator("#independent-review-project-hosted").click()
                expect(page.locator("#saved-review-export-status")).to_contain_text(message)
                assert saved() == selected
            assert hosted_state["posts"] == 5
            page.unroute("**/api/independent-review-project",hosted_review)
            aperture_state = {"mode":"valid","posts":0,"gets":0,"workspace":selected,"pads":15,"vias":0}
            def hosted_apertures(route):
                via = route.request.url.endswith("/api/independent-review-via-drills")
                if route.request.method == "GET":
                    aperture_state["gets"] += 1
                    return route.fulfill(json={"service":"pcbwb-independent-review-via-drills-v1" if via else "pcbwb-independent-review-apertures-v1",
                        "orderReady":False,"independentDrc":True,"apertureParity":True,
                        "viaDrillParity":aperture_state["mode"] != "unsupported"})
                raw = route.request.post_data_buffer
                assert json.loads(raw) == {"workspace":aperture_state["workspace"]}
                aperture_state["posts"] += 1
                pads = aperture_state["pads"]
                sha = lambda b: hashlib.sha256(b).hexdigest()
                drc = b'{"violations":[],"unconnected_items":[]}'
                board = b"synthetic board"
                manifest = json.dumps(dict(format="pcbwb-independent-review-project",version=1,scope="portable-review-only",
                    independentDrcExecuted=True,sourceAuthenticated=False,geometryReviewed=False,maskPasteReviewed=False,
                    orderReady=False,findings=0,uncovered=[],processDeclarations=dict(allComponentsCovered=True,coveredPads=pads),
                    files={"drc.json":sha(drc),"reference.kicad_pcb":sha(board)})).encode()
                plots = {"review.gts":b"synthetic top mask","review.gbs":b"synthetic bottom mask","review.gtp":b"synthetic paste"}
                layers = {}
                for key,name,side,count in (("F.Mask","review.gts","Top",pads),("B.Mask","review.gbs","Bot",0)):
                    layers[key] = dict(file=name,sha256=sha(plots[name]),orderReady=False,side=side,padOpenings=count,
                        viaOpenings=0,viaPolicy="tented",maskExpansionMm=0,maskQualified=False)
                layers["F.Paste"] = dict(file="review.gtp",sha256=sha(plots["review.gtp"]),orderReady=False,
                    padFlashes=pads,pasteExpansionMm=0,stencilQualified=False)
                report = dict(scope="via-free-top-smd-zero-margin-plot-parity-only",boardSha256=sha(board),
                    reviewManifestSha256=sha(manifest),maskPasteReviewed=False,stencilQualified=False,orderReady=False,layers=layers)
                if via:
                    plots["review.drl"] = b"synthetic drill; real geometry is tested separately"
                    report["scope"] = "through-via-top-smd-zero-margin-plot-and-drill-parity-only"
                    report["drill"] = dict(file="review.drl",sha256=sha(plots["review.drl"]),
                        platedViaHoles=aperture_state["vias"] + (1 if aperture_state["mode"] == "count" else 0),
                        resolutionMm=0.001,coordinateSystem="absolute metric; serialized board X, inverted Y",
                        platingQualified=False,orderReady=False)
                    if aperture_state["mode"] == "drill": plots["review.drl"] = b"tampered"
                if aperture_state["mode"] == "plot": plots["review.gts"] = b"tampered"
                if aperture_state["mode"] == "approval": report["orderReady"] = True
                if aperture_state["mode"] == "missing": del plots["review.gtp"]
                mock_zip = io.BytesIO()
                with zipfile.ZipFile(mock_zip,"w") as archive:
                    for name,data in {"review/manifest.json":manifest,"review/drc.json":drc,"review/reference.kicad_pcb":board,
                        "source-request.json":raw,"apertures/manifest.json":json.dumps(report).encode(),
                        **{"apertures/"+name:data for name,data in plots.items()}}.items():
                        archive.writestr(name,data)
                body = mock_zip.getvalue()
                route.fulfill(status=200,body=body,content_type="application/zip",headers={
                    "X-PCBWB-Source-SHA256":sha(raw),"X-PCBWB-Bundle-SHA256":sha(body)})
            page.route("**/api/independent-review-apertures",hosted_apertures)
            with page.expect_download() as aperture_download:
                page.locator("#independent-review-apertures-hosted").click()
            assert aperture_download.value.suggested_filename == "PCBWB-INDEPENDENT-APERTURES-DO-NOT-ORDER.zip"
            expect(page.locator("#saved-review-export-status")).to_contain_text("表面マスク 15 / 裏面マスク 0 / 表面ペースト 15")
            for mode,message in (("plot","開口検証結果"),("approval","開口検証結果"),("missing","不足")):
                aperture_state["mode"] = mode
                page.locator("#independent-review-apertures-hosted").click()
                expect(page.locator("#saved-review-export-status")).to_contain_text(message)
                assert saved() == selected
            assert aperture_state["posts"] == 4
            page.unroute("**/api/independent-review-apertures",hosted_apertures)
            # Scope mismatch is rejected locally, even before the service probe.
            page.route("**/api/independent-review-via-drills",hosted_apertures)
            page.route("**/api/independent-review-apertures",hosted_apertures)
            gets = aperture_state["gets"]
            page.locator("#independent-review-via-drills-hosted").click()
            expect(page.locator("#saved-review-export-status")).to_contain_text("ビアのない基板")
            assert aperture_state["gets"] == gets and aperture_state["posts"] == 4
            assert saved() == selected

            # Real portable via coupon geometry, synthetic hosted transport.
            via_project = json.loads((ROOT/"projects"/"native-resistors-vias"/"native.json").read_text())
            routes = via_project.pop("routes")
            page.locator("#import").set_input_files(dict(name="via-coupon.json",mimeType="application/json",
                buffer=json.dumps(via_project).encode()))
            expect(page.locator("#status")).to_contain_text("JSONを読み込みました")
            if not page.locator("#draft-preview-form").is_visible():
                page.locator("details:has(> #draft-preview-form) > summary").click()
            resistor = json.loads((ROOT/"tests"/"fixtures"/"uniroyal-independent-land-pattern.json").read_text())
            page.locator("#draft-preview-file").set_input_files(dict(name="resistor.json",mimeType="application/json",
                buffer=json.dumps(resistor).encode()))
            page.locator("#draft-preview-editable").check()
            page.locator("#draft-preview-submit").click()
            expect(page.locator("#draft-preview-status")).to_contain_text("独立資料の参考形状を固定")
            via_workspace = saved()
            via_workspace["project"]["routes"] = routes
            page.locator("#import").set_input_files(dict(name="via-workspace.json",mimeType="application/json",
                buffer=json.dumps(via_workspace).encode()))
            expect(page.locator("#status")).to_contain_text("JSONを読み込みました")
            assert saved() == via_workspace
            if not page.locator("#independent-review-via-drills-hosted").is_visible():
                page.locator("#saved-drc-panel > summary").click()
            aperture_state.update(workspace=via_workspace,pads=4,vias=2,mode="unsupported")
            page.locator("#independent-review-apertures-hosted").click()
            expect(page.locator("#saved-review-export-status")).to_contain_text("ビア付き基板")
            assert aperture_state["gets"] == gets and aperture_state["posts"] == 4
            page.locator("#independent-review-via-drills-hosted").click()
            expect(page.locator("#saved-review-export-status")).to_contain_text("未対応の参考出力サービス")
            assert aperture_state["gets"] == gets + 1 and aperture_state["posts"] == 4
            aperture_state["mode"] = "valid"
            with page.expect_download() as via_download:
                page.locator("#independent-review-via-drills-hosted").click()
            assert via_download.value.suggested_filename == "PCBWB-INDEPENDENT-VIA-DRILLS-DO-NOT-ORDER.zip"
            with zipfile.ZipFile(via_download.value.path()) as archive:
                assert json.loads(archive.read("source-request.json")) == {"workspace":via_workspace}
                assert "apertures/review.drl" in archive.namelist()
            expect(page.locator("#saved-review-export-status")).to_contain_text("ビア穴 2 個")
            expect(page.locator("#saved-review-export-status")).to_contain_text("めっき未承認")
            assert saved() == via_workspace
            for mode in ("count","drill"):
                aperture_state["mode"] = mode
                page.locator("#independent-review-via-drills-hosted").click()
                expect(page.locator("#saved-review-export-status")).to_contain_text("ドリル検証結果")
                assert saved() == via_workspace
            assert aperture_state["posts"] == 7
            page.unroute("**/api/independent-review-via-drills",hosted_apertures)
            page.unroute("**/api/independent-review-apertures",hosted_apertures)
            # Synthetic hosted anchor transport; actual KiCad output is covered in manufacturing CI.
            anchor_state = {"mode":"valid","posts":0,"workspace":via_workspace,"pads":4,"vias":2}
            def hosted_anchors(route):
                silk = route.request.url.endswith("/api/independent-review-silkscreen")
                copper = silk or route.request.url.endswith("/api/independent-review-copper-outline")
                combined = copper or route.request.url.endswith("/api/independent-review-combined")
                if route.request.method == "GET":
                    return route.fulfill(json=dict(service="pcbwb-independent-review-silkscreen-v1" if silk else "pcbwb-independent-review-copper-outline-v1" if copper else "pcbwb-independent-review-combined-v1" if combined else "pcbwb-independent-review-anchors-v1",
                        orderReady=False,independentDrc=True,assemblyAnchorAudit=True,assemblyVerified=False,
                        apertureParity=True,conditionalViaDrillParity=anchor_state["mode"] != "unsupported",
                        copperOutlineParity=anchor_state["mode"] != "no-copper",silkscreenParity=anchor_state["mode"] != "no-silk",silkQualified=False))
                raw = route.request.post_data_buffer
                assert json.loads(raw) == {"workspace":anchor_state["workspace"]}
                anchor_state["posts"] += 1
                digest = lambda data: hashlib.sha256(data).hexdigest()
                encode = lambda obj: json.dumps(obj).encode()
                components = anchor_state["workspace"]["project"]["components"]
                files = {"source-request.json":raw,"review/drc.json":encode(dict(violations=[],unconnected_items=[])),
                    "review/reference.kicad_pcb":b"synthetic review board",
                    "anchors/REVIEW_ONLY-parts.csv":b"synthetic parts",
                    "anchors/REVIEW_ONLY-placement.csv":b"synthetic placements"}
                import csv
                bom_buffer = io.StringIO(newline="")
                writer = csv.writer(bom_buffer)
                writer.writerow(["Status","Revision SHA-256","Reference","LCSC","Manufacturer part","Value","Package","Quantity"])
                for comp in components:
                    writer.writerow(["REVIEW_ONLY_DO_NOT_ORDER","4"*64,comp["ref"],comp["lcsc"],'SYNTHETIC, "TEST"',"test","TEST-PACKAGE","1"])
                files["anchors/REVIEW_ONLY-parts.csv"] = bom_buffer.getvalue().encode()
                manifest = dict(format="pcbwb-independent-review-project",version=1,scope="portable-review-only",
                    independentDrcExecuted=True,sourceAuthenticated=False,geometryReviewed=False,maskPasteReviewed=False,
                    orderReady=False,findings=0,covered=[dict(ref=c["ref"],lcsc=c["lcsc"]) for c in components],
                    uncovered=[],processDeclarations=dict(allComponentsCovered=True,coveredPads=anchor_state["pads"]),workspaceSha256="1"*64,
                    catalogSha256="2"*64,footprintsSha256="3"*64,
                    files={name:digest(files["review/"+name]) for name in ("drc.json","reference.kicad_pcb")})
                files["review/manifest.json"] = encode(manifest)
                positions = [dict(ref=c["ref"],side="Top",modelXmm=c["pcb"]["x"],modelYmm=c["pcb"]["y"],
                    modelRotationDeg=c["pcb"]["rotation"],kiCadXmm=100+c["pcb"]["x"],
                    kiCadYmm=c["pcb"]["y"]-100,kiCadRotationDeg=c["pcb"]["rotation"]) for c in components]
                report = dict(format="pcbwb-independent-review-anchor-audit",version=1,
                    scope="model-anchor-and-angle-only-not-jlcpcb-cpl",anchorParity=True,modelAngleParity=True,
                    reviewPartsPlacementParity=True,sourceAuthenticated=False,drcRerun=False,centroidVerified=False,
                    rotationVerified=False,assemblyVerified=False,orderReady=False,revisionSha256="4"*64,
                    reviewManifestSha256=digest(files["review/manifest.json"]),boardSha256=manifest["files"]["reference.kicad_pcb"],
                    workspaceSha256=manifest["workspaceSha256"],catalogSha256=manifest["catalogSha256"],
                    footprintsSha256=manifest["footprintsSha256"],reviewPartsCount=len(components),placements=positions,
                    reviewPartsSha256=digest(files["anchors/REVIEW_ONLY-parts.csv"]),
                    placementSha256=digest(files["anchors/REVIEW_ONLY-placement.csv"]))
                if anchor_state["mode"] == "position":
                    positions[0]["kiCadXmm"] += 1
                if anchor_state["mode"] == "promotion":
                    report["assemblyVerified"] = True
                if anchor_state["mode"] == "csv":
                    files["anchors/REVIEW_ONLY-placement.csv"] = b"changed"
                files["anchors/anchor-audit.json"] = encode(report)
                files["anchors/assembly-correction-template.json"] = encode(dict(
                    format="pcbwb-independent-assembly-correction-input",version=1,
                    **{k:report[k] for k in ("revisionSha256","boardSha256","reviewManifestSha256")},
                    placements=[dict(ref=comp["ref"],lcsc=comp["lcsc"],manufacturerPart='SYNTHETIC, "TEST"',
                        package="TEST-PACKAGE",side="Top",offsetXmm=None,offsetYmm=None,angleOffsetDeg=None,
                        datumSource=None,orientationSource=None) for comp in components]))
                if combined:
                    pads, vias = anchor_state["pads"], anchor_state["vias"]
                    plots = {"review.gts":b"synthetic top mask","review.gbs":b"synthetic bottom mask","review.gtp":b"synthetic paste"}
                    layers = {}
                    for key,name,side,count in (("F.Mask","review.gts","Top",pads),("B.Mask","review.gbs","Bot",0)):
                        layers[key] = dict(file=name,sha256=digest(plots[name]),orderReady=False,side=side,padOpenings=count,
                            viaOpenings=0,viaPolicy="tented",maskExpansionMm=0,maskQualified=False)
                    layers["F.Paste"] = dict(file="review.gtp",sha256=digest(plots["review.gtp"]),orderReady=False,
                        padFlashes=pads,pasteExpansionMm=0,stencilQualified=False)
                    opening = dict(scope="via-free-top-smd-zero-margin-plot-parity-only",
                        boardSha256=report["boardSha256"],reviewManifestSha256=report["reviewManifestSha256"],
                        maskPasteReviewed=False,stencilQualified=False,orderReady=False,layers=layers)
                    if vias:
                        plots["review.drl"] = b"synthetic drill"
                        opening["scope"] = "through-via-top-smd-zero-margin-plot-and-drill-parity-only"
                        opening["drill"] = dict(file="review.drl",sha256=digest(plots["review.drl"]),
                            platedViaHoles=vias + (1 if anchor_state["mode"] == "count" else 0),
                            resolutionMm=0.001,coordinateSystem="absolute metric; serialized board X, inverted Y",
                            platingQualified=False,orderReady=False)
                    if copper:
                        opening["scope"] = "two-layer-copper-outline-aperture-conditional-drill-parity-only"
                        opening["copperOutlineParity"] = True
                        for key,name,count in (("F.Cu","review.gtl",pads),("B.Cu","review.gbl",0)):
                            plots[name] = ("synthetic "+key).encode()
                            layers[key] = dict(file=name,sha256=digest(plots[name]),tracks=2,padFlashes=count,viaFlashes=vias)
                        plots["review.gm1"] = b"synthetic outline"
                        layers["Edge.Cuts"] = dict(file="review.gm1",sha256=digest(plots["review.gm1"]),segments=4,
                            widthMm=str(anchor_state["workspace"]["project"]["board"]["width"]),
                            heightMm=str(anchor_state["workspace"]["project"]["board"]["height"]))
                        if anchor_state["mode"] == "copper-count":
                            layers["F.Cu"]["viaFlashes"] += 1
                        if anchor_state["mode"] == "outline":
                            layers["Edge.Cuts"]["segments"] = 3
                        if anchor_state["mode"] == "outline-dimension":
                            layers["Edge.Cuts"]["widthMm"] = str(float(layers["Edge.Cuts"]["widthMm"])+1)
                        if anchor_state["mode"] == "copper-hash":
                            plots["review.gtl"] = b"tampered copper"
                        if anchor_state["mode"] == "missing-copper":
                            del plots["review.gbl"]
                    if silk:
                        opening.update(scope="two-layer-copper-outline-aperture-silkscreen-conditional-drill-parity-only",
                            silkscreenParity=True,silkQualified=False)
                        for key,name,side,layer in (("F.SilkS","review.gto","Top","top"),("B.SilkS","review.gbo","Bot","bottom")):
                            plots[name] = ("synthetic "+key).encode()
                            count = sum(s["layer"] == layer for s in anchor_state["workspace"]["project"].get("silkscreen",[]))
                            layers[key] = dict(file=name,sha256=digest(plots[name]),side=side,strokes=count,silkQualified=False,orderReady=False)
                        if anchor_state["mode"] == "silk-count":
                            layers["F.SilkS"]["strokes"] += 1
                        if anchor_state["mode"] == "silk-side":
                            layers["B.SilkS"]["side"] = "Top"
                        if anchor_state["mode"] == "silk-promotion":
                            opening["silkQualified"] = True
                        if anchor_state["mode"] == "silk-hash":
                            plots["review.gto"] = b"changed silk"
                        if anchor_state["mode"] == "missing-silk":
                            del plots["review.gbo"]
                    if anchor_state["mode"] == "plot":
                        plots["review.gts"] = b"tampered"
                    if anchor_state["mode"] == "binding":
                        opening["reviewManifestSha256"] = "0"*64
                    files.update({"apertures/"+name:data for name,data in plots.items()})
                    files["apertures/manifest.json"] = encode(opening)
                mock_zip = io.BytesIO()
                with zipfile.ZipFile(mock_zip,"w") as archive:
                    for name,data in files.items():
                        archive.writestr(name,data)
                body = mock_zip.getvalue()
                route.fulfill(status=200,body=body,content_type="application/zip",headers={
                    "X-PCBWB-Source-SHA256":digest(raw),"X-PCBWB-Bundle-SHA256":digest(body)})
            page.route("**/api/independent-review-anchors",hosted_anchors)
            with page.expect_download() as anchor_download:
                page.locator("#independent-review-anchors-hosted").click()
            assert anchor_download.value.suggested_filename == "PCBWB-INDEPENDENT-ANCHORS-DO-NOT-ORDER.zip"
            evidence_page = page.context.new_page()
            try:
                evidence_page.goto(page.url.rsplit("/",1)[0]+"/assembly-evidence-editor.html")
                # Playwright's temporary download path has no extension; specify the actual filename.
                with open(anchor_download.value.path(),"rb") as stream:
                    evidence_page.locator("#template").set_input_files(dict(name="review.zip",mimeType="application/zip",buffer=stream.read()))
                evidence_page.locator("#load").click()
                expect(evidence_page.locator("#status")).to_contain_text("ZIP内の整合性")
                expect(evidence_page.locator("#rows fieldset")).to_have_count(2)
                expect(evidence_page.locator("#rows input").first).to_have_value("")
                expect(evidence_page.locator("#save-draft")).to_be_enabled()
                with zipfile.ZipFile(anchor_download.value.path()) as archive:
                    original_manifest = archive.read("review/manifest.json").decode()
                    original_anchor = json.loads(archive.read("anchors/anchor-audit.json"))
                correction_state = {"mode":"valid","posts":0}
                def hosted_correction(route):
                    if route.request.method == "GET":
                        return route.fulfill(json=dict(service="pcbwb-independent-assembly-correction-v1",
                            orderReady=False,independentDrc=True,assemblyVerified=correction_state["mode"]=="unsupported"))
                    raw = route.request.post_data_buffer
                    request = json.loads(raw)
                    assert request["workspace"] == via_workspace
                    assert request["reviewManifest"] == original_manifest
                    correction_state["posts"] += 1
                    corrections = request["corrections"]
                    rows = []
                    for e in corrections["placements"]:
                        a = next(p for p in original_anchor["placements"] if p["ref"] == e["ref"])
                        assert (e["offsetXmm"],e["offsetYmm"],e["angleOffsetDeg"]) == (1,2,-90)
                        dx,dy = ((1,2),(-2,1),(-1,-2),(2,-1))[a["modelRotationDeg"]//90]
                        rows.append(dict(ref=e["ref"],lcsc=e["lcsc"],side="Top",correction=e,
                            candidateXmm=a["kiCadXmm"]+dx,candidateYmm=a["kiCadYmm"]+dy,
                            candidateRotationDeg=(a["modelRotationDeg"]-90)%360))
                    fresh = dict(original_anchor,reviewManifestSha256="5"*64)
                    report = dict(format="pcbwb-independent-assembly-correction-review",version=1,
                        coordinateFrame="KiCad POS absolute X right Y up; Gerber origin not checked",
                        **{k:original_anchor[k] for k in ("boardSha256","revisionSha256","workspaceSha256","catalogSha256","footprintsSha256")},
                        requestSha256=hashlib.sha256(raw).hexdigest(),inputReviewManifestSha256=original_anchor["reviewManifestSha256"],
                        reviewManifestSha256=fresh["reviewManifestSha256"],freshIndependentDrc=True,sideSpecificAngleOffset=True,
                        bomSha256=original_anchor["reviewPartsSha256"],placementSha256=original_anchor["placementSha256"],
                        anchorAudit=fresh,placements=rows,sourceAuthenticated=False,centroidVerified=False,rotationVerified=False,
                        assemblyVerified=False,orderReady=correction_state["mode"]=="promotion")
                    if correction_state["mode"] == "coordinate":
                        rows[0]["candidateXmm"] += 1
                    if correction_state["mode"] == "request":
                        report["requestSha256"] = "0"*64
                    return route.fulfill(json=report)
                evidence_page.route("**/api/independent-assembly-correction",hosted_correction)
                run_review = evidence_page.locator("#run-review")
                save_review = evidence_page.locator("#save-review")
                expect(run_review).to_be_enabled()
                run_review.click()
                expect(evidence_page.locator("#status")).to_contain_text("再検証不可")
                assert correction_state["posts"] == 0
                for key,value in (("offsetXmm","1"),("offsetYmm","2"),("angleOffsetDeg","-90"),
                                  ("datumSource","Synthetic datum"),("orientationSource","Synthetic angle")):
                    for inp in evidence_page.locator('#rows input[data-field="'+key+'"]').all():
                        inp.fill(value)
                correction_state["mode"] = "unsupported"
                run_review.click()
                expect(evidence_page.locator("#status")).to_contain_text("未対応")
                assert correction_state["posts"] == 0
                for mode in ("promotion","coordinate","request"):
                    correction_state["mode"] = mode
                    run_review.click()
                    expect(evidence_page.locator("#status")).to_contain_text("再検証不可")
                    expect(save_review).to_be_disabled()
                    expect(evidence_page.locator("#review-rows tr")).to_have_count(0)
                correction_state["mode"] = "valid"
                run_review.click()
                expect(evidence_page.locator("#status")).to_contain_text("独立再検証済み")
                expect(evidence_page.locator("#review-rows tr")).to_have_count(2)
                with evidence_page.expect_download() as result_download:
                    save_review.click()
                assert result_download.value.suggested_filename == "PCBWB-INDEPENDENT-ASSEMBLY-CORRECTION-DO-NOT-ORDER.json"
                with open(result_download.value.path()) as stream:
                    assert json.load(stream)["orderReady"] is False
                assert correction_state["posts"] == 4
                evidence_page.locator('#rows input[data-field="offsetXmm"]').first.fill("3")
                expect(save_review).to_be_disabled()
                expect(evidence_page.locator("#review-rows tr")).to_have_count(0)
                evidence_page.locator("#template").set_input_files(dict(name="bad.zip",mimeType="application/zip",buffer=b"bad zip"))
                evidence_page.locator("#load").click()
                expect(evidence_page.locator("#status")).to_contain_text("読み込み不可")
                expect(evidence_page.locator("#rows fieldset")).to_have_count(2)
            finally:
                evidence_page.close()
            expect(page.locator("#saved-review-export-status")).to_contain_text("配置原点・モデル角 2 部品")
            expect(page.locator("#saved-review-export-status")).to_contain_text("JLCPCB CPLではありません")
            for mode in ("position","promotion","csv"):
                anchor_state["mode"] = mode
                page.locator("#independent-review-anchors-hosted").click()
                expect(page.locator("#saved-review-export-status")).to_contain_text("配置原点検証結果")
                assert saved() == via_workspace
            assert anchor_state["posts"] == 4
            page.unroute("**/api/independent-review-anchors",hosted_anchors)
            # Combined action selects drill expectations from the saved design, not the returned report.
            page.route("**/api/independent-review-combined",hosted_anchors)
            for workspace,pads,vias in ((via_workspace,4,2),(selected,15,0)):
                page.locator("#import").set_input_files(dict(name="combined-workspace.json",mimeType="application/json",
                    buffer=json.dumps(workspace).encode()))
                expect(page.locator("#status")).to_contain_text("JSONを読み込みました")
                assert saved() == workspace
                if not page.locator("#independent-review-combined-hosted").is_visible():
                    page.locator("#saved-drc-panel > summary").click()
                anchor_state.update(workspace=workspace,pads=pads,vias=vias,mode="unsupported")
                posts = anchor_state["posts"]
                page.locator("#independent-review-combined-hosted").click()
                expect(page.locator("#saved-review-export-status")).to_contain_text("未対応の参考出力サービス")
                assert anchor_state["posts"] == posts
                anchor_state["mode"] = "valid"
                with page.expect_download() as combined_download:
                    page.locator("#independent-review-combined-hosted").click()
                assert combined_download.value.suggested_filename == "PCBWB-INDEPENDENT-COMBINED-DO-NOT-ORDER.zip"
                with zipfile.ZipFile(combined_download.value.path()) as archive:
                    assert json.loads(archive.read("source-request.json")) == {"workspace":workspace}
                    assert "anchors/anchor-audit.json" in archive.namelist()
                    assert "apertures/manifest.json" in archive.namelist()
                    assert ("apertures/review.drl" in archive.namelist()) == bool(vias)
                status = page.locator("#saved-review-export-status")
                expect(status).to_contain_text("一括独立照合済み参考ZIP取得")
                expect(status).to_contain_text("配置原点・モデル角 "+str(len(workspace["project"]["components"]))+" 部品")
                expect(status).to_contain_text("表面マスク "+str(pads))
                if vias:
                    expect(status).to_contain_text("ビア穴 2 個")
                else:
                    expect(status).not_to_contain_text("ビア穴")
                for mode,message in (("plot","開口検証結果"),("binding","開口検証結果"),("position","配置原点検証結果")) + ((("count","ドリル検証結果"),) if vias else ()):
                    anchor_state["mode"] = mode
                    page.locator("#independent-review-combined-hosted").click()
                    expect(status).to_contain_text(message)
                    assert saved() == workspace
                assert anchor_state["posts"] == posts + 4 + bool(vias)
                assert saved() == workspace
            page.unroute("**/api/independent-review-combined",hosted_anchors)
            page.route("**/api/independent-review-copper-outline",hosted_anchors)
            for workspace,pads,vias in ((via_workspace,4,2),(selected,15,0)):
                page.locator("#import").set_input_files(dict(name="copper-workspace.json",mimeType="application/json",buffer=json.dumps(workspace).encode()))
                expect(page.locator("#status")).to_contain_text("JSONを読み込みました")
                button = page.locator("#independent-review-copper-outline-hosted")
                if not button.is_visible():
                    page.locator("#saved-drc-panel > summary").click()
                anchor_state.update(workspace=workspace,pads=pads,vias=vias,mode="no-copper")
                posts = anchor_state["posts"]
                button.click()
                expect(status).to_contain_text("未対応の参考出力サービス")
                assert anchor_state["posts"] == posts
                anchor_state["mode"] = "valid"
                with page.expect_download() as copper_download:
                    button.click()
                assert copper_download.value.suggested_filename == "PCBWB-INDEPENDENT-COPPER-OUTLINE-DO-NOT-ORDER.zip"
                with zipfile.ZipFile(copper_download.value.path()) as archive:
                    assert {"apertures/review.gtl","apertures/review.gbl","apertures/review.gm1"} <= set(archive.namelist())
                    assert ("apertures/review.drl" in archive.namelist()) == bool(vias)
                expect(status).to_contain_text("外形 "+str(workspace["project"]["board"]["width"])+" × "+str(workspace["project"]["board"]["height"])+" mm")
                for mode,message in (("copper-count","銅箔・外形検証結果"),("outline","銅箔・外形検証結果"),("outline-dimension","銅箔・外形検証結果"),("copper-hash","開口検証結果"),("missing-copper","検査ファイルが不足")):
                    anchor_state["mode"] = mode
                    button.click()
                    expect(status).to_contain_text(message)
                    assert saved() == workspace
                assert anchor_state["posts"] == posts + 6
            page.unroute("**/api/independent-review-copper-outline",hosted_anchors)
            page.route("**/api/independent-review-silkscreen",hosted_anchors)
            for workspace,pads,vias in ((via_workspace,4,2),(selected,15,0)):
                page.locator("#import").set_input_files(dict(name="silk-workspace.json",mimeType="application/json",buffer=json.dumps(workspace).encode()))
                expect(page.locator("#status")).to_contain_text("JSONを読み込みました")
                button = page.locator("#independent-review-silkscreen-hosted")
                if not button.is_visible():
                    page.locator("#saved-drc-panel > summary").click()
                anchor_state.update(workspace=workspace,pads=pads,vias=vias,mode="no-silk")
                posts = anchor_state["posts"]
                button.click()
                expect(status).to_contain_text("未対応の参考出力サービス")
                assert anchor_state["posts"] == posts
                anchor_state["mode"] = "valid"
                with page.expect_download() as download:
                    button.click()
                assert download.value.suggested_filename == "PCBWB-INDEPENDENT-SILKSCREEN-DO-NOT-ORDER.zip"
                with zipfile.ZipFile(download.value.path()) as archive:
                    assert {"apertures/review.gto","apertures/review.gbo"} <= set(archive.namelist())
                    assert ("apertures/review.drl" in archive.namelist()) == bool(vias)
                expect(status).to_contain_text("印刷工程未承認")
                for mode,message in (("silk-count","シルク検証結果"),("silk-side","シルク検証結果"),("silk-promotion","開口検証結果"),("silk-hash","開口検証結果"),("missing-silk","検査ファイルが不足")):
                    anchor_state["mode"] = mode
                    button.click()
                    expect(status).to_contain_text(message)
                    assert saved() == workspace
                assert anchor_state["posts"] == posts + 6
                assert saved() == workspace
            page.unroute("**/api/independent-review-silkscreen",hosted_anchors)
            page.locator("#import").set_input_files(dict(name="mixed-registered.json", mimeType="application/json", buffer=json.dumps(mixed).encode()))
            expect(page.locator("#status")).to_contain_text("JSONを読み込みました")
            assert saved() == mixed
            page.locator("#independent-review-project-export").click()
            expect(page.locator("#saved-review-export-status")).to_contain_text("出力拒否")
            assert saved() == mixed
            # Array import must be atomic, including an invalid second reference.
            if not page.locator("#draft-preview-form").is_visible():
                page.locator("details:has(> #draft-preview-form) > summary").click()
            def set_independent_batch(records):
                page.locator("#draft-preview-file").set_input_files(dict(name="nominal-batch.json",
                    mimeType="application/json", buffer=json.dumps(records).encode()))
                page.locator("#draft-preview-editable").check()
            set_independent_batch([refs[0], dict(refs[1], package="wrong")])
            page.locator("#draft-preview-submit").click()
            expect(page.locator("#draft-preview-status")).to_contain_text("取込失敗")
            assert saved() == mixed
            set_independent_batch(refs)
            page.locator("#draft-preview-submit").click()
            expect(page.locator("#draft-preview-status")).to_contain_text("独立資料の参考形状を固定")
            assert saved() == selected
            page.reload()
            expect(page.locator('#pcb-view [data-ref="U2"] [data-pad]')).to_have_count(5)
            assert saved() == selected
            page.locator("#import").set_input_files(dict(name="mixed-registered.json", mimeType="application/json", buffer=json.dumps(mixed).encode()))
            expect(page.locator("#status")).to_contain_text("JSONを読み込みました")
            assert saved() == mixed
            details = page.locator("#registered-draft-form").locator("..")
            if details.get_attribute("open") is None:
                details.locator("summary").click()
            picker = page.locator("#registered-draft-choices")
            batch = picker.get_by_role("button", name="許可可能な 2 型番を一括選択・許可")
            expect(batch).to_be_visible()
            expect(picker.get_by_role("button",name="C5423 を選択")).to_be_visible()
            expect(picker.get_by_role("button",name="C7836 を選択")).to_be_visible()
            dialog_policy["accept"] = False
            batch.click()
            dialog_policy["accept"] = True
            assert saved() == mixed
            batch.click()
            expect(page.locator("#registered-draft-status")).to_contain_text("一括仮配線編集可")
            mixed_saved = saved()
            assert mixed_saved["project"] == mixed
            assert {e["candidate"]["lcsc"] for e in mixed_saved["evidence"]} == {"C5423","C7836"}
            assert all(e["registeredDraft"] and e["editableDraft"] and not e["preview"]["orderReady"]
                       and not e["preview"]["geometryReviewed"] for e in mixed_saved["evidence"])
            expect(page.locator('#pcb-view [data-ref="U1"] [data-pad]')).to_have_count(8)
            expect(page.locator('#pcb-view [data-ref="U2"] [data-pad]')).to_have_count(5)
            expect(page.locator('#pcb-view [data-ref="R1"] [data-pad]')).to_have_count(2)
            page.reload()
            expect(page.locator('#pcb-view [data-ref="U2"] [data-pad]')).to_have_count(5)
            assert saved() == mixed_saved
            # Delete one placed IC. Its frozen reference remains until explicitly
            # released; cancelling the cleanup must leave storage unchanged.
            page.locator("#components tr").filter(has_text="C7836").get_by_role("button",name="削除",exact=True).click()
            reduced = saved()
            assert len(reduced["project"]["components"]) == 2
            assert {e["candidate"]["lcsc"] for e in reduced["evidence"]} == {"C5423","C7836"}
            details = page.locator("#registered-draft-form").locator("..")
            if details.get_attribute("open") is None:
                details.locator("summary").click()
            cleanup = page.locator("#registered-draft-choices").get_by_role("button",name="未配置の 1 型番の参考形状を解除")
            expect(cleanup).to_be_visible()
            dialog_policy["accept"] = False
            cleanup.click()
            dialog_policy["accept"] = True
            assert saved() == reduced
            cleanup.click()
            expect(page.locator("#registered-draft-status")).to_contain_text("未配置参考形状を解除済み")
            cleaned = saved()
            assert cleaned["project"] == reduced["project"]
            assert cleaned["evidence"] == [e for e in reduced["evidence"] if e["candidate"]["lcsc"] == "C5423"]
            page.reload()
            expect(page.locator('#pcb-view [data-ref="U1"] [data-pad]')).to_have_count(8)
            assert saved() == cleaned
            page.locator("#new").click()
            assert saved()["components"] == []
            page.locator("#part-kind").select_option("")
            page.locator("#part-query").fill("C8545")
            expect(page.locator("#part")).to_have_value("C8545")
            page.locator("#add-component button").click()
            sch = page.locator("#schematic-view")
            expect(sch.locator('[data-ref="Q1"] [data-pin]')).to_have_count(3)
            expect(page.locator('#pcb-view [data-ref="Q1"] [data-pad]')).to_have_count(0)
            # Check real imported geometry when available; missing/unsupported
            # supplier data must remain visibly unavailable and non-routable.
            geometry = json.loads((ROOT / "dist" / "footprint-preview.json").read_text())
            actual = geometry["parts"]["C8545"]
            assert actual["pads"] == []
            preview = page.locator('#pcb-view [data-ref="Q1"] [data-preview-pad]')
            expect(preview).to_have_count(len(actual.get("previewPads", [])))
            print("C8545 actual informational pads:", len(actual.get("previewPads", [])))
            print("C8545 actual pad geometry (unqualified):", json.dumps(actual.get("previewPads", [])))
            inspector = page.locator('[data-pin-inspector="Q1"]')
            expect(inspector.locator("[data-inspection-pin]")).to_have_count(3)
            expect(inspector.locator('[data-geometry-status="preview-only"]')).to_have_count(len(actual.get("previewPads", [])))
            # Independently exercise positive rendering even if the external
            # resolver fails. These synthetic pads are test-only, not C8545 data.
            fixture = json.loads(json.dumps(geometry))
            fixture["parts"]["C8545"] = {"pads": [], "previewPads": [
                {"pin": str(i+1), "x": i-1, "y": 0, "shape": "rect",
                 "rotation": 0, "width": 0.5, "height": 0.7}
                for i in range(3)
            ]}
            page.route("**/footprint-preview.json", lambda route: route.fulfill(json=fixture))
            page.reload()
            expect(preview).to_have_count(3)
            expect(page.locator('#pcb-view [data-ref="Q1"] [data-pad]')).to_have_count(0)
            expect(page.locator("#footprint-status")).to_contain_text("仮配線編集/製造不可")
            expect(page.locator("#footprint-status")).to_contain_text("参考配線用形状または根拠不足: Q1")
            inspector.locator("summary").click()
            expect(inspector.locator('[data-inspection-pin="1"]')).to_contain_text("配線/製造不可")
            expect(inspector.locator('[data-inspection-pin="1"]')).to_contain_text("0.500×0.700 mm")
            assert len(saved()["components"]) == 1
            sch.locator('[data-ref="Q1"] [data-pin="1"]').click()
            sch.locator('[data-ref="Q1"] [data-pin="3"]').click()
            assert saved()["nets"][0]["pins"] == [{"ref":"Q1","pin":"1"},{"ref":"Q1","pin":"3"}]
            ref_links = page.locator("#pcb-view [data-preview-ratline]")
            expect(ref_links).to_have_count(1)
            expect(page.locator("#pcb-view [data-ratline]")).to_have_count(0)
            expect(page.locator('#pcb-view [data-ref="Q1"] [data-pad]')).to_have_count(0)
            x1 = float(ref_links.get_attribute("x1"))
            place("Q1", "pcb", 10)
            assert float(ref_links.get_attribute("x1")) != x1
            page.unroute("**/footprint-preview.json")
            page.reload()
            expect(sch.locator('[data-ref="Q1"] [data-pin]')).to_have_count(3)
            expect(ref_links).to_have_count(1 if len(actual.get("previewPads", [])) == 3 else 0)
            before_netlist = saved()
            with page.expect_download() as download_info:
                page.locator("#export-netlist").click()
            downloaded = download_info.value
            assert downloaded.suggested_filename == "pcb-workbench-logical-netlist.json"
            netlist = json.loads(Path(downloaded.path()).read_text())
            assert netlist["format"] == "pcbwb-logical-netlist" and netlist["orderReady"] is False
            assert netlist["components"][0]["designOnly"] is True
            assert netlist["components"][0]["pins"] == [
                {"pin": "1", "net": before_netlist["nets"][0]["name"]},
                {"pin": "2", "net": None},
                {"pin": "3", "net": before_netlist["nets"][0]["name"]},
            ]
            assert netlist["nets"] == before_netlist["nets"] and saved() == before_netlist
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "logical.json"
                invalid = json.loads(json.dumps(netlist))
                invalid["components"][0]["pins"][1]["net"] = netlist["nets"][0]["name"]
                path.write_text(json.dumps(invalid))
                page.locator("#import").set_input_files(path)
                expect(page.locator("#status")).to_contain_text("Conflicting logical pin/net membership")
                assert saved() == before_netlist
                path.write_text(json.dumps(netlist))
                page.locator("#import").set_input_files(path)
                expect(page.locator("#status")).to_contain_text("仮配置・配線なし")
                restored = saved()
                assert restored["nets"] == before_netlist["nets"]
                assert restored["components"][0]["lcsc"] == "C8545"
                assert "routes" not in restored and "zones" not in restored
                expect(sch.locator('[data-ref="Q1"] [data-pin]')).to_have_count(3)

            expect(page.locator("#diagnostics")).to_contain_text("Draft-only component")
            page.locator("#part-query").fill("C65189")
            expect(page.locator("#part")).to_have_value("C65189")
            page.locator("#add-component button").click()
            expect(sch.locator('[data-ref="Q2"] [data-pin="1"]')).to_have_attribute("aria-label", "Q2 pin 1 G NC")
            expect(page.locator('[data-pin-inspector="Q2"] [data-inspection-pin="3"]')).to_contain_text("Pin 3 D")
            qualified = geometry["parts"]["C65189"]["pads"]
            expect(page.locator('#pcb-view [data-ref="Q2"] [data-pad]')).to_have_count(len(qualified))
            assert len(qualified) in (0, 3)
            # Deterministic browser routing test, separate from actual supplier import.
            fixture["parts"]["C65189"] = {"pads": fixture["parts"]["C8545"]["previewPads"]}
            page.route("**/footprint-preview.json", lambda route: route.fulfill(json=fixture))
            page.reload()
            expect(page.locator('#pcb-view [data-ref="Q2"] [data-pad]')).to_have_count(3)
            place("Q2", "pcb", -10)
            page.locator("#part-query").fill("C65189")
            page.locator("#add-component button").click()
            place("Q3", "pcb", 10)
            place("Q2", "schematic", -10)
            place("Q3", "schematic", 10)
            sch.locator('[data-ref="Q2"] [data-pin="3"]').click()
            sch.locator('[data-ref="Q3"] [data-pin="1"]').click()
            page.locator("#route-mode").check()
            pcb = page.locator("#pcb-view")
            pcb.locator('[data-ref="Q2"] [data-pad="3"]').click()
            pcb.locator('[data-ref="Q3"] [data-pad="1"]').click()
            assert len(saved()["routes"]) == 1
            expect(page.locator("#routes")).to_contain_text("Q2:3")
            page.reload()
            assert len(saved()["routes"]) == 1
            expect(page.locator("#routes")).to_contain_text("Q3:1")
            page.unroute("**/footprint-preview.json")
            page.evaluate("(key) => localStorage.removeItem(key)", KEY)
            page.reload()
            expect(page.locator("#controls")).to_be_visible()
            page.locator("#part-query").fill("0603 4.7k")
            expect(page.locator("#part option")).to_have_count(1)
            expect(page.locator("#part")).to_have_value("C23162")
            page.locator("#part-kind").select_option("capacitor")
            expect(page.locator("#part option")).to_have_count(0)
            expect(page.locator("#add-component button")).to_be_disabled()
            page.locator("#part-query").fill("10µF")
            expect(page.locator("#part")).to_have_value("C19702")
            expect(page.locator("#add-component button")).to_be_enabled()
            page.locator("#part-query").fill("")
            page.locator("#part-kind").select_option("")
            page.locator("#part").select_option("C17414")
            for ref, x in (("R1", -6), ("R2", 6)):
                page.locator("#add-component button").click()
                for view in ("schematic", "pcb"):
                    place(ref, view, x)
            assert len(saved()["components"]) == 2
            sch = page.locator("#schematic-view")
            sch.locator('[data-ref="R1"] [data-pin="2"]').click()
            sch.locator('[data-ref="R2"] [data-pin="1"]').click()
            assert saved()["nets"][0]["pins"] == [
                {"ref": "R1", "pin": "2"}, {"ref": "R2", "pin": "1"}
            ]
            # Explicit named labels are pin-attached and share the existing logical net.
            before_labels = saved()
            dialog_policy["prompt_text"] = before_labels["nets"][0]["name"]
            try:
                for ref, pin in (("R1", "2"), ("R2", "1")):
                    sch.locator(f'[data-ref="{ref}"] [data-pin="{pin}"]').press("l")
            finally:
                dialog_policy.pop("prompt_text", None)
            expect(sch.locator("[data-schematic-label]")).to_have_count(2)
            assert saved()["nets"][0]["pins"] == before_labels["nets"][0]["pins"]
            assert saved()["nets"][0]["schematicLabels"] == before_labels["nets"][0]["pins"]
            page.reload()
            expect(sch.locator("[data-schematic-label]")).to_have_count(2)
            sch.locator('[data-ref="R2"] [data-pin="1"]').press("Shift+l")
            remaining_label = sch.locator('[data-schematic-label="R1:2"]')
            expect(remaining_label).to_have_count(1)
            remaining_label.click()
            expect(remaining_label).to_be_focused()
            remaining_label.press("Delete")
            expect(sch.locator("[data-schematic-label]")).to_have_count(0)
            assert saved() == before_labels
            # Deliberate pin disconnect is different from label or drawing removal.
            dialog_policy["accept"] = False
            try:
                sch.locator('[data-ref="R1"] [data-pin="2"]').press("Shift+Delete")
                assert saved() == before_labels
            finally:
                dialog_policy["accept"] = True
            sch.locator('[data-ref="R2"] [data-pin="1"]').press("Shift+Delete")
            assert saved()["nets"][0]["pins"] == [{"ref":"R1","pin":"2"}]
            # The ordinary editor has no history control; reconnect explicitly.
            sch.locator('[data-ref="R1"] [data-pin="2"]').click()
            sch.locator('[data-ref="R2"] [data-pin="1"]').click()
            assert saved() == before_labels
            # Numeric ordinary-editor detachment uses the same guarded edit and restores
            # the select on cancellation. The attached label must be removed on success.
            membership = page.get_by_label("R2:1 所属ネット", exact=True)
            dialog_policy["prompt_text"] = before_labels["nets"][0]["name"]
            try:
                sch.locator('[data-ref="R2"] [data-pin="1"]').press("l")
            finally:
                dialog_policy.pop("prompt_text", None)
            labelled = saved()
            dialog_policy["accept"] = False
            try:
                membership.select_option("")
                expect(membership).to_have_value(before_labels["nets"][0]["name"])
                assert saved() == labelled
            finally:
                dialog_policy["accept"] = True
            membership.select_option("")
            expect(membership).to_have_value("")
            expect(sch.locator("[data-schematic-label]")).to_have_count(0)
            assert saved()["nets"][0]["pins"] == [{"ref":"R1","pin":"2"}]
            membership.select_option(before_labels["nets"][0]["name"])
            assert saved() == before_labels
            # Explicit drawing geometry is independent of logical and PCB connectivity.
            original_layout = saved()
            sch.locator('[data-ref="R1"] [data-pin="2"]').click()
            sch.scroll_into_view_if_needed()
            for x, y in [(0, 7), (3, 7), (3, 5)]:
                xy = sch.evaluate("(svg, xy) => { const p = new DOMPoint(...xy).matrixTransform(svg.getScreenCTM()); return [p.x,p.y]; }", [x, -y])
                page.keyboard.down("Shift")
                try:
                    page.mouse.click(*xy)
                finally:
                    page.keyboard.up("Shift")
            expect(sch.locator("[data-schematic-draft]")).to_have_count(1)
            page.keyboard.press("Backspace")
            sch.locator('[data-ref="R2"] [data-pin="1"]').click()
            wire = sch.locator('[data-schematic-wire="W1"]')
            expect(wire).to_have_count(1)
            drawn = saved()
            assert drawn["nets"][0]["schematicWires"][0]["waypoints"] == [{"x":0,"y":7},{"x":3,"y":7}]
            assert drawn["components"] == original_layout["components"]
            assert drawn["nets"][0]["pins"] == original_layout["nets"][0]["pins"]
            page.reload()
            expect(wire).to_have_count(1)
            assert saved() == drawn
            # Double-click an interior horizontal segment; projection preserves its shape.
            sch.scroll_into_view_if_needed()
            xy = sch.evaluate("(svg, xy) => { const p = new DOMPoint(...xy).matrixTransform(svg.getScreenCTM()); return [p.x,p.y]; }", [1.5, -7])
            page.mouse.dblclick(*xy)
            expect(sch.locator("[data-schematic-waypoint]")).to_have_count(3)
            inserted = saved()
            points = inserted["nets"][0]["schematicWires"][0]["waypoints"]
            assert points[0] == {"x":0,"y":7} and points[2] == {"x":3,"y":7}
            assert abs(points[1]["x"]-1.5) < .15 and points[1]["y"] == 7
            assert inserted["nets"][0]["pins"] == drawn["nets"][0]["pins"]
            assert inserted["components"] == drawn["components"]
            sch.locator('[data-schematic-waypoint="W1:1"]').press("Delete")
            assert saved() == drawn
            handle = sch.locator('[data-schematic-waypoint="W1:0"]')
            handle.press("ArrowRight")
            moved = saved()
            assert moved["nets"][0]["schematicWires"][0]["waypoints"] == [{"x":.5,"y":7},{"x":3,"y":7}]
            assert moved["components"] == drawn["components"]
            assert moved["nets"][0]["pins"] == drawn["nets"][0]["pins"]
            # Drag must preview only until release; cancellation restores the path.
            handle.scroll_into_view_if_needed()
            def drag_coords(x, y):
                return sch.evaluate("(svg, xy) => { const p = new DOMPoint(...xy).matrixTransform(svg.getScreenCTM()); return [p.x,p.y]; }", [x, -y])
            start_xy, end_xy = drag_coords(.5, 7), drag_coords(1.5, 9)
            original_points = wire.get_attribute("points")
            page.mouse.move(*start_xy)
            page.mouse.down()
            page.mouse.move(*end_xy, steps=4)
            assert wire.get_attribute("points") != original_points
            assert saved() == moved
            page.keyboard.press("Escape")
            page.mouse.up()
            assert wire.get_attribute("points") == original_points
            assert saved() == moved
            page.mouse.move(*start_xy)
            page.mouse.down()
            page.mouse.move(*end_xy, steps=4)
            page.mouse.up()
            dragged = saved()
            assert dragged["nets"][0]["schematicWires"][0]["waypoints"] == [{"x":1.5,"y":9},{"x":3,"y":7}]
            assert dragged["components"] == moved["components"]
            assert dragged["nets"][0]["pins"] == moved["nets"][0]["pins"]
            handle.press("Delete")
            expect(sch.locator("[data-schematic-waypoint]")).to_have_count(1)
            assert saved()["nets"][0]["schematicWires"][0]["waypoints"] == [{"x":3,"y":7}]
            wire.press("Delete")
            expect(wire).to_have_count(0)
            assert saved() == original_layout
            pcb = page.locator("#pcb-view")
            ratlines = pcb.locator("[data-ratline]")
            expect(ratlines).to_have_count(1)
            page.locator("#route-mode").check()
            start = pcb.locator('[data-ref="R1"] [data-pad="2"]')
            end = pcb.locator('[data-ref="R2"] [data-pad="1"]')
            overlay = pcb.locator("[data-route-draft]")

            def board_click(x, y, shift=False):
                pcb.scroll_into_view_if_needed()
                pt = pcb.evaluate(
                    "(svg, xy) => { const p = new DOMPoint(...xy).matrixTransform(svg.getScreenCTM()); return [p.x,p.y]; }",
                    [x, -y],
                )
                if shift:
                    page.keyboard.down("Shift")
                try:
                    page.mouse.click(*pt)
                finally:
                    if shift:
                        page.keyboard.up("Shift")

            before = saved()
            start.click()
            expect(overlay).to_have_count(1)
            board_click(-2, 2, True)
            expect(page.locator("#status")).to_contain_text("B.Cu")
            end.click()  # cannot finish on the wrong copper layer
            assert saved() == before
            expect(overlay).to_have_count(1)
            page.keyboard.press("Backspace")
            expect(page.locator("#status")).to_contain_text("F.Cu")
            page.keyboard.press("Escape")
            expect(overlay).to_have_count(0)
            assert saved() == before

            start.click()
            board_click(-2, 2, True)
            page.locator("#route-via-next").check()
            board_click(2, 2)
            expect(page.locator("#route-via-next")).not_to_be_checked()
            expect(page.locator("#status")).to_contain_text("F.Cu")
            pcb.locator('[data-ref="R2"] [data-pad="2"]').click()  # wrong net
            assert saved() == before
            end.click()
            expect(overlay).to_have_count(0)
            expect(ratlines).to_have_count(0)
            project = saved()
            assert len(project["routes"]) == 1
            expect(page.locator("#copper-diagnostics")).to_contain_text("仮配線同士の検査: 0 件")
            via_toggle = page.locator("#draft-clearance-holes")
            via_status = page.locator("#copper-diagnostics")
            expect(via_toggle).not_to_be_checked()
            via_toggle.check()
            expect(via_status).to_contain_text("2 穴 / 0 件")
            page.locator("#draft-via-drill").fill("0.5")
            expect(via_status).to_contain_text("2 穴 / 2 件")
            expect(via_status).to_contain_text("穴径不足")
            page.locator("#draft-via-drill").fill("")
            expect(via_status).to_contain_text("Invalid reference via rule")
            page.locator("#draft-via-drill").fill("0.3")
            route_drill_before = page.locator("#route-via-drill").input_value()
            page.locator("#draft-via-preset").click()
            expect(page.locator("#draft-via-drill")).to_have_value("0.2")
            expect(page.locator("#draft-via-annular")).to_have_value("0.075")
            expect(page.locator("#draft-via-gap")).to_have_value("0.2")
            expect(page.locator("#route-via-drill")).to_have_value(route_drill_before)
            expect(via_status).to_contain_text("最小穴径 0.2 / 環幅 0.075 / 穴間隔 0.2")
            via_toggle.uncheck()
            expect(via_status).not_to_contain_text("貫通ビア穴（参考")
            width_toggle = page.locator("#draft-clearance-width")
            expect(width_toggle).not_to_be_checked()
            width_toggle.check()
            page.locator("#draft-min-track-width").fill("5")
            expect(via_status).to_contain_text("配線幅不足")
            page.locator("#draft-min-track-width").fill(str(project["routes"][0]["width"]))
            expect(via_status).to_contain_text("1 / 1 配線 / 0 件")
            page.locator("#draft-min-track-width").fill("")
            expect(via_status).to_contain_text("Invalid reference track width")
            width_toggle.uncheck()
            expect(via_status).not_to_contain_text("手動配線幅（参考）")
            old_clearance = page.locator("#draft-clearance").input_value()
            page.locator("#draft-track-oz").select_option("2")
            page.locator("#draft-track-preset").click()
            expect(page.locator("#draft-min-track-width")).to_have_value("0.16")
            expect(page.locator("#draft-track-spacing")).to_have_value("0.16")
            expect(page.locator("#draft-clearance")).to_have_value(old_clearance)
            expect(via_status).to_contain_text("異ネット配線同士の参考間隔 0.16 mm")
            page.locator("#draft-track-spacing-enabled").uncheck()
            width_toggle.uncheck()
            hole_copper = page.locator("#draft-hole-copper-enabled")
            expect(hole_copper).not_to_be_checked()
            hole_copper.check()
            expect(via_status).to_contain_text("貫通ビア穴と異ネット銅箔の参考間隔 0.25 mm")
            page.locator("#draft-hole-copper-gap").fill("0.5")
            expect(via_status).to_contain_text("貫通ビア穴と異ネット銅箔の参考間隔 0.5 mm")
            page.locator("#draft-hole-copper-gap").fill("")
            expect(via_status).to_contain_text("Invalid reference hole-to-copper spacing")
            hole_copper.uncheck()
            expect(via_status).not_to_contain_text("貫通ビア穴と異ネット銅箔の参考間隔")
            assert saved() == project
            assert project["routes"][0]["waypoints"] == [
                {"x": -2, "y": 2, "via": {"diameter": .8, "drill": .4}},
                {"x": 2, "y": 2, "via": {"diameter": .8, "drill": .4}},
            ]
            page.reload()
            expect(page.locator("#controls")).to_be_visible()
            expect(ratlines).to_have_count(0)
            assert saved() == project

            # Refused electrical detach must preserve routed copper and the visible membership.
            membership = page.get_by_label("R2:1 所属ネット", exact=True)
            membership.select_option("")
            expect(page.locator("#status")).to_contain_text("attached PCB routes")
            expect(membership).to_have_value(project["nets"][0]["name"])
            assert saved() == project

            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "project.json"
                with page.expect_download() as download:
                    page.locator("#export").click()
                download.value.save_as(path)
                assert json.loads(path.read_text()) == project
                page.locator("#routes").get_by_role("button", name="削除").click()
                expect(ratlines).to_have_count(1)
                assert saved()["routes"] == []
                page.locator("#import").set_input_files(path)
                expect(ratlines).to_have_count(0)
                assert saved() == project
            # Four-layer review editing uses the identical saved route, without
            # changing the two-layer workspace or accepting stale map files.
            page.locator("#four-layer-panel summary").click()
            page.locator("#four-layer-start").click()
            first = page.get_by_label("T1 via 1 destination", exact=True)
            second = page.get_by_label("T1 via 2 destination", exact=True)
            expect(first).to_have_value("bottom")
            expect(second).to_have_value("top")
            expect(page.locator("#four-layer-map-export")).to_be_disabled()
            first.select_option("inner1")
            expect(page.locator("#four-layer-map-export")).to_be_enabled()
            view = page.locator("#four-layer-view")
            layer_select = page.locator("#four-layer-view-select")
            expect(view).to_be_visible()
            expect(view.locator('[data-four-layer-segment="inner1"]')).not_to_have_count(0)
            expect(view.locator('[data-four-layer-segment="inner2"]')).to_have_count(0)
            expect(view.locator('[data-four-layer-via]')).to_have_count(2)
            expect(view.locator('[data-four-layer-pad]')).not_to_have_count(0)
            layer_select.select_option("inner1")
            expect(view.locator('[data-four-layer-segment="top"]')).to_have_count(0)
            expect(view.locator('[data-four-layer-segment="inner1"]')).not_to_have_count(0)
            expect(view.locator('[data-four-layer-pad]')).to_have_count(0)
            expect(view.locator('[data-four-layer-via]')).to_have_count(2)
            layer_select.select_option("bottom")
            expect(view.locator('[data-four-layer-segment]')).to_have_count(0)
            expect(view.locator('[data-four-layer-via]')).to_have_count(2)
            layer_select.select_option("all")
            assert saved() == project
            second.select_option("inner2")
            expect(page.locator("#four-layer-board-export")).to_be_disabled()
            expect(view).to_be_hidden()
            expect(view.locator("[data-four-layer-segment]")).to_have_count(0)
            second.select_option("top")
            expect(view).to_be_visible()
            with tempfile.TemporaryDirectory() as directory:
                route_map = Path(directory) / "route-map.json"
                board = Path(directory) / "reference-4layer.kicad_pcb"
                with page.expect_download() as map_download:
                    page.locator("#four-layer-map-export").click()
                map_download.value.save_as(route_map)
                assert json.loads(route_map.read_text())["routes"] == [{"id":"T1","toLayers":["inner1","top"]}]
                with page.expect_download() as four_board_download:
                    page.locator("#four-layer-board-export").click()
                four_board_download.value.save_as(board)
                assert '(layer "In1.Cu")' in board.read_text()
                assert '(1 "In1.Cu" signal) (2 "In2.Cu" signal)' in board.read_text()
                assert saved() == project
                bundle = Path(directory) / "four-layer-workspace.json"
                with page.expect_download() as bundle_download:
                    page.locator("#four-layer-bundle-export").click()
                bundle_download.value.save_as(bundle)
                bundled = json.loads(bundle.read_text())
                assert bundled["format"] == "pcbwb-four-layer-workspace"
                assert bundled["workspace"] == project
                assert bundled["routeMap"] == json.loads(route_map.read_text())
                # The normal two-layer import must reject this envelope.
                page.locator("#import").set_input_files(bundle)
                expect(page.locator("#status")).to_contain_text("4層ワークスペース")
                assert saved() == project
                page.reload()
                page.locator("#four-layer-panel summary").click()
                page.locator("#four-layer-import").set_input_files(route_map)
                page.locator("#four-layer-load").click()
                expect(first).to_have_value("inner1")
                expect(page.locator("#four-layer-board-export")).to_be_enabled()
                stale = json.loads(route_map.read_text())
                stale["workspaceSha256"] = "0"*64
                route_map.write_text(json.dumps(stale))
                page.locator("#four-layer-import").set_input_files(route_map)
                page.locator("#four-layer-load").click()
                expect(page.locator("#four-layer-status")).to_contain_text("stale")
                expect(page.locator("#four-layer-board-export")).to_be_disabled()
                assert saved() == project
                page.locator("#four-layer-start").click()
                first.select_option("inner2")
                expect(page.locator("#four-layer-board-export")).to_be_enabled()
                page.locator("#routes").get_by_role("button", name="削除").click()
                expect(page.locator("#four-layer-board-export")).to_be_disabled()
                expect(first).to_have_count(0)
                expect(view).to_be_hidden()
                expect(view.locator("[data-four-layer-segment]")).to_have_count(0)
                active = saved()
                assert active != project
                page.locator("#four-layer-bundle-import").set_input_files(bundle)
                page.locator("#four-layer-bundle-load").click()
                expect(first).to_have_value("inner1")
                expect(view).to_be_visible()
                expect(page.locator("#four-layer-status")).to_contain_text("独立ワークスペース")
                reopened = Path(directory) / "reopened.kicad_pcb"
                with page.expect_download() as reopened_download:
                    page.locator("#four-layer-board-export").click()
                reopened_download.value.save_as(reopened)
                assert reopened.read_bytes() == board.read_bytes()
                assert saved() == active
                bundled["footprintsSha256"] = "0"*64
                bundle.write_text(json.dumps(bundled))
                page.locator("#four-layer-bundle-import").set_input_files(bundle)
                page.locator("#four-layer-bundle-load").click()
                expect(page.locator("#four-layer-status")).to_contain_text("stale")
                expect(page.locator("#four-layer-board-export")).to_be_disabled()
                assert saved() == active
                page.evaluate("([key, p]) => localStorage.setItem(key, JSON.stringify(p))", [KEY, project])
                page.reload()
                expect(page.locator("#controls")).to_be_visible()
                assert saved() == project
            # A deliberately crossing pair of top tracks, loaded only into this
            # temporary browser context, must be reported without changing it.
            crossed = json.loads(json.dumps(project))
            crossed["nets"] = [
                {"name":"A","pins":[{"ref":"R1","pin":"1"},{"ref":"R2","pin":"2"}]},
                {"name":"B","pins":[{"ref":"R1","pin":"2"},{"ref":"R2","pin":"1"}]},
            ]
            crossed["routes"] = [
                {"id":"T1","net":"A","layer":"top","width":.25,
                 "from":{"ref":"R1","pin":"1"},"to":{"ref":"R2","pin":"2"},
                 "waypoints":[{"x":0,"y":2},{"x":0,"y":-2}]},
                {"id":"T2","net":"B","layer":"top","width":.25,
                 "from":{"ref":"R1","pin":"2"},"to":{"ref":"R2","pin":"1"},"waypoints":[]},
            ]
            # Ordinary editor uses the same pad scanner on demand. Preserve the
            # legacy track-only scope when unchecked and never change the design.
            pad_overlap = json.loads(json.dumps(crossed))
            pad_overlap["routes"] = []
            pad_overlap["components"][1]["pcb"] = dict(pad_overlap["components"][0]["pcb"])
            page.evaluate("([key, p]) => localStorage.setItem(key, JSON.stringify(p))", [KEY, pad_overlap])
            page.reload()
            expect(page.locator("#controls")).to_be_visible()
            toggle = page.locator("#draft-clearance-pads")
            expect(toggle).not_to_be_checked()
            expect(page.locator("#copper-diagnostics")).to_contain_text("仮配線同士の検査: 0 件")
            toggle.check()
            expect(page.locator("#copper-diagnostics")).to_contain_text("仮配線・SMDパッド検査:")
            expect(page.locator("#copper-diagnostics")).to_contain_text("pad:R1:")
            expect(page.locator("#copper-diagnostics")).to_contain_text("銅箔接触・重なり")
            assert saved() == pad_overlap
            toggle.uncheck()
            expect(page.locator("#copper-diagnostics")).to_contain_text("仮配線同士の検査: 0 件")
            page.evaluate("([key, p]) => localStorage.setItem(key, JSON.stringify(p))", [KEY, crossed])
            page.reload()
            expect(page.locator("#controls")).to_be_visible()
            expect(page.locator("#copper-diagnostics")).to_contain_text("銅箔接触・重なり")
            assert saved() == crossed
            page.locator("#routes").get_by_role("button", name="削除").first.click()
            expect(page.locator("#copper-diagnostics")).to_contain_text("仮配線同士の検査: 0 件")
            # An unfilled zone must be visible without covering pads or
            # satisfying ratlines. Persist edits and reject a dangling net.
            ratline_count = ratlines.count()
            page.locator("#zone-net").select_option("A")
            page.locator("#zone-layer").select_option("bottom")
            for key, value in (("xMin",-4),("yMin",-3),("xMax",4),("yMax",3)):
                page.locator("#zone-"+key).fill(str(value))
            page.locator("#zone-submit").click()
            zone = pcb.locator('[data-zone="Z1"]')
            expect(zone).to_have_count(1)
            expect(zone).to_have_attribute("data-zone-layer","bottom")
            expect(zone).to_have_attribute("fill","none")
            expect(ratlines).to_have_count(ratline_count)
            expect(page.locator("#copper-diagnostics")).to_contain_text("未充填")
            page.locator("#zones").get_by_role("button",name="編集").click()
            page.locator("#zone-layer").select_option("top")
            page.locator("#zone-submit").click()
            expect(zone).to_have_attribute("data-zone-layer","top")
            with_zone = saved()
            # Rename across both views, logical pins, saved routes and zone metadata.
            def rename_id(label, value):
                field = page.get_by_label(label, exact=True)
                field.fill(value)
                field.locator("..").get_by_role("button", name="名前変更").click()
            rename_id("R1 参照名", "R2")
            assert saved() == with_zone
            rename_id("R1 参照名", "R99")
            expect(pcb.locator('[data-ref="R99"]')).to_have_count(1)
            rename_id("A ネット名", "SUPPLY")
            rename_id("B ネット名", "RETURN")
            renamed = saved()
            assert renamed["zones"][0]["net"] == "SUPPLY"
            assert renamed["routes"][0]["net"] == "RETURN"
            assert renamed["routes"][0]["from"]["ref"] == "R99"
            assert renamed["routes"][0]["waypoints"] == with_zone["routes"][0]["waypoints"]
            page.reload()
            assert saved() == renamed
            rename_id("R99 参照名", "R1")
            rename_id("SUPPLY ネット名", "A")
            rename_id("RETURN ネット名", "B")
            assert saved() == with_zone
            merge_target = page.get_by_label("A 統合先", exact=True)
            merge_target.select_option("B")
            merge_button = merge_target.locator("..").get_by_role("button", name="ネット統合")
            dialog_policy["accept"] = False
            try:
                merge_button.click()
                assert saved() == with_zone
            finally:
                dialog_policy["accept"] = True
            merge_button.click()
            merged = saved()
            assert len(merged["nets"]) == 1 and merged["nets"][0]["name"] == "B"
            assert len(merged["nets"][0]["pins"]) == 4
            assert merged["routes"] == with_zone["routes"]
            assert merged["zones"][0]["net"] == "B"
            assert merged["zones"][0]["bounds"] == with_zone["zones"][0]["bounds"]
            page.reload()
            assert saved() == merged
            # Restore the original fixture to exercise the following deletion test.
            page.evaluate("([key, p]) => localStorage.setItem(key, JSON.stringify(p))", [KEY, with_zone])
            page.reload()
            assert saved() == with_zone
            net_a_row = page.locator("#nets tr").filter(has=page.get_by_label("A ネット名", exact=True))
            expect(net_a_row).to_have_count(1)
            net_a_row.get_by_role("button",name="削除", exact=True).click()
            assert saved() == with_zone
            page.reload()
            expect(zone).to_have_attribute("data-zone-layer","top")
            assert saved() == with_zone
            page.locator("#zones").get_by_role("button",name="削除").click()
            expect(zone).to_have_count(0)
            assert saved()["zones"] == []
            # Label uses exact editable line geometry and persists after reload.
            before_label = saved()
            page.locator("#silk-text-value").fill("R1")
            page.locator("#silk-text-layer").select_option("bottom")
            page.locator("#silk-text-x").fill("0")
            page.locator("#silk-text-y").fill("0")
            page.locator("#silk-text-form button").click()
            label = saved()
            assert len(label["silkscreen"]) > 2
            assert all(line["layer"] == "bottom" and line["from"]["x"] <= 0 and line["to"]["x"] <= 0 for line in label["silkscreen"])
            expect(page.locator("[data-silk-layer=bottom]")).to_have_count(len(label["silkscreen"]))
            page.reload()
            assert saved() == label
            page.locator("#silk-text-value").fill("INVALID?")
            page.locator("#silk-text-x").fill("0")
            page.locator("#silk-text-y").fill("0")
            page.locator("#silk-text-form button").click()
            assert saved() == label
            assert label["silkLabels"][0]["text"] == "R1"
            page.locator("#silk-labels").get_by_role("button",name="編集",exact=True).click()
            expect(page.locator("#silk-text-value")).to_have_value("R1")
            page.locator("#silk-text-value").fill("GND")
            page.locator("#silk-text-layer").select_option("top")
            page.locator("#silk-label-submit").click()
            updated_label = saved()
            assert updated_label["silkLabels"][0]["id"] == label["silkLabels"][0]["id"]
            assert updated_label["silkLabels"][0]["text"] == "GND"
            expect(page.locator("[data-silk-layer=bottom]")).to_have_count(0)
            expect(page.locator("[data-silk-layer=top]")).to_have_count(len(updated_label["silkscreen"]))
            page.reload()
            assert saved() == updated_label
            page.locator("#silk-labels").get_by_role("button",name="削除",exact=True).click()
            assert saved()["silkscreen"] == [] and saved()["silkLabels"] == []
            page.evaluate("([key, p]) => localStorage.setItem(key, JSON.stringify(p))", [KEY, before_label])
            page.reload()
            assert saved() == before_label
            # Transaction preview must not mutate the saved design; explicit apply is required.
            before = saved()
            page.locator("#transaction-template").click()
            patch = json.loads(page.locator("#transaction-input").input_value())
            assert patch["baseProject"] == before
            patch["edits"] = [{"type":"rename","name":"AI draft"},{"type":"add-component","lcsc":"C14663"}]
            page.locator("#transaction-input").fill(json.dumps(patch))
            page.locator("#transaction-preview").click()
            expect(page.locator("#transaction-apply")).to_be_enabled()
            assert saved() == before
            candidate = json.loads(page.locator("#transaction-result").input_value())
            assert candidate["name"] == "AI draft"
            page.locator("#transaction-apply").click()
            assert saved() == candidate
            expect(page.locator("#transaction-apply")).to_be_disabled()
            # The old snapshot is stale after apply.
            page.locator("#transaction-preview").click()
            expect(page.locator("#transaction-status")).to_contain_text("Stale")
            assert saved() == candidate
            page.locator("#transaction-template").click()
            bad = json.loads(page.locator("#transaction-input").input_value())
            bad["edits"] = [{"type":"rename","name":"Never applied"},{"type":"add-component","lcsc":"C999999"}]
            page.locator("#transaction-input").fill(json.dumps(bad))
            page.locator("#transaction-preview").click()
            expect(page.locator("#transaction-status")).to_contain_text("Edit 2")
            expect(page.locator("#transaction-apply")).to_be_disabled()
            assert saved() == candidate
            page.locator("#transaction-template").click()
            stale = json.loads(page.locator("#transaction-input").input_value())
            stale["edits"] = [{"type":"rename","name":"Never applied"}]
            page.locator("#transaction-input").fill(json.dumps(stale))
            page.locator("#transaction-preview").click()
            expect(page.locator("#transaction-apply")).to_be_enabled()
            external = dict(candidate, name="Other tab")
            page.evaluate("([key, p]) => localStorage.setItem(key, JSON.stringify(p))", [KEY, external])
            page.locator("#transaction-apply").click()
            expect(page.locator("#transaction-status")).to_contain_text("別の画面")
            assert saved() == external
            page.locator("#transaction-preview").click()
            expect(page.locator("#transaction-status")).to_contain_text("別の画面")
            assert saved() == external
            # Native graphical routing opens a separate v2 project, never overwrites v1.
            legacy_saved = saved()
            draft_key = "pcbwb.native-four-layer.draft.v2"
            draft_status = page.locator("#native-four-layer-storage-status")
            for fixture_name in ("native-resistors", "native-rc"):
                source_path = ROOT / "projects" / fixture_name / "native.json"
                native = json.loads(source_path.read_text())
                native["schemaVersion"] = 2
                native["board"]["copperLayerCount"] = 4
                native.pop("routes", None)
                if fixture_name == "native-resistors":
                    page.locator("#native-four-layer-panel summary").click()
                page.locator("#native-four-layer-file").set_input_files({
                    "name": "native.json", "mimeType": "application/json", "buffer": json.dumps(native).encode()
                })
                page.locator("#native-four-layer-load").click()
                expect(page.locator("#native-four-layer-status")).to_contain_text("4層設計を開きました")
                view = page.locator("#native-four-layer-pcb")
                # Mock transport only: real model validation, preview, adopt, undo and draft persistence.
                endpoint = "**/api/native-four-layer-route"
                import hashlib
                def native_route_response(route):
                    if route.request.method == "GET":
                        return route.fulfill(json={"service":"pcbwb-native-four-layer-route-v1","orderReady":False,"copperLayers":4})
                    raw = route.request.post_data_buffer
                    p = json.loads(raw)
                    p["routes"] = [{"id":f"T{i+1}","net":n["name"],"layer":"top","width":0.2,
                                    "from":n["pins"][0],"to":n["pins"][1],"waypoints":[]}
                                   for i,n in enumerate(p["nets"])]
                    route.fulfill(json={"format":"pcbwb-native-four-layer-route-v1","sourceSha256":hashlib.sha256(raw).hexdigest(),
                                        "project":p,"orderReady":False,"independentDrc":False})
                page.route(endpoint, native_route_response)
                expect(draft_status).to_have_text("4層下書き保存済み")
                page.locator("#native-auto-start").click()
                expect(page.locator("#native-auto-adopt")).to_be_enabled()
                expect(page.locator("#native-auto-preview [data-auto-layer]")).to_have_count(len(native["nets"]))
                assert not json.loads(page.evaluate("(k)=>localStorage.getItem(k)",draft_key)).get("routes")
                page.locator("#native-auto-cancel").click()
                expect(page.locator("#native-auto-adopt")).to_be_disabled()
                page.locator("#native-auto-start").click()
                expect(page.locator("#native-auto-adopt")).to_be_enabled()
                page.locator("#native-auto-adopt").click()
                expect(draft_status).to_have_text("4層下書き保存済み")
                assert len(json.loads(page.evaluate("(k)=>localStorage.getItem(k)",draft_key))["routes"])==len(native["nets"])
                page.locator("#native-auto-undo").click()
                expect(draft_status).to_have_text("4層下書き保存済み")
                assert not json.loads(page.evaluate("(k)=>localStorage.getItem(k)",draft_key)).get("routes")
                assert saved()==legacy_saved
                page.unroute(endpoint,native_route_response)
                a,b = native["nets"][0]["pins"][:2]
                def pad(p):
                    return view.locator(f'[data-ref="{p["ref"]}"] [data-pad="{p["pin"]}"]')
                pad(a).click()
                for x,layer in ((-2,"inner1"),(0,"inner2"),(2,"top")):
                    page.locator("#native-four-layer-destination").select_option(layer)
                    page.locator("#native-four-layer-via").check()
                    view.scroll_into_view_if_needed()
                    xy = view.evaluate("(svg,x) => {const p=new DOMPoint(x,-3).matrixTransform(svg.getScreenCTM());return [p.x,p.y]}",x)
                    page.mouse.click(*xy)
                pad(b).click()
                expect(view.locator('[data-route-layer="inner1"]')).to_have_count(1)
                expect(view.locator('[data-route-layer="inner2"]')).to_have_count(1)
                with page.expect_download() as downloaded:
                    page.locator("#native-four-layer-save").click()
                result = json.loads(Path(downloaded.value.path()).read_text())
                assert [w["via"]["toLayer"] for w in result["routes"][0]["waypoints"]] == ["inner1","inner2","top"]
                assert saved() == legacy_saved
                # Update an existing three-via route in place; identities and v1 storage stay unchanged.
                row = view.locator('[data-route-layer="inner1"]')
                page.locator("#native-edit-width-T1").locator("..").locator("..").locator("summary").click()
                page.locator("#native-edit-width-T1").fill("0.3")
                page.locator("#native-edit-points-T1").fill("-2,2.5,0.8,0.4,inner2\n0,2.5,0.8,0.4,inner1\n2,2.5,0.8,0.4,top")
                page.locator("#native-edit-apply-T1").click()
                expect(page.locator("#native-four-layer-status")).to_contain_text("4層配線を変更しました")
                clearance_status = page.locator("#native-four-layer-clearance-status")
                expect(clearance_status).to_have_text("未確認")
                page.locator("#native-four-layer-check-clearance").click()
                expect(clearance_status).to_contain_text("確認完了: 0 件")
                page.locator("#native-four-layer-clearance").fill("0.25")
                expect(clearance_status).to_have_text("未確認")
                page.locator("#native-four-layer-check-clearance").click()
                expect(clearance_status).to_contain_text("確認完了: 0 件")
                expect(row).to_have_count(1)
                with page.expect_download() as updated_download:
                    page.locator("#native-four-layer-save").click()
                updated = json.loads(Path(updated_download.value.path()).read_text())
                before_route, after_route = result["routes"][0], updated["routes"][0]
                assert after_route["id"] == before_route["id"] and after_route["net"] == before_route["net"]
                assert after_route["from"] == before_route["from"] and after_route["to"] == before_route["to"]
                assert after_route["width"] == 0.3
                assert [p["via"]["toLayer"] for p in after_route["waypoints"]] == ["inner2","inner1","top"]
                assert updated["components"] == result["components"] and updated["nets"] == result["nets"]
                # A malformed numeric edit must leave the last valid model untouched.
                page.locator("#native-edit-width-T1").locator("..").locator("..").locator("summary").click()
                page.locator("#native-edit-points-T1").fill("1,2,0.8,0.4")
                page.locator("#native-edit-apply-T1").click()
                expect(page.locator("#native-four-layer-status")).to_contain_text("Native waypoint format")
                with page.expect_download() as rejected_download:
                    page.locator("#native-four-layer-save").click()
                assert json.loads(Path(rejected_download.value.path()).read_text()) == updated
                assert saved() == legacy_saved
                # Native schematic and PCB use the same project as the routed copper.
                schematic = page.locator("#native-four-layer-schematic")
                page.locator("#native-four-layer-part").select_option("C17414")
                page.locator("#native-four-layer-add-part").click()
                new_ref = "R3" if fixture_name == "native-resistors" else "R2"
                symbol = schematic.locator(f'[data-ref="{new_ref}"]')
                expect(symbol).to_have_count(1)
                symbol.press("ArrowUp")
                symbol.press("r")
                page.locator("#native-four-layer-routing").uncheck()
                body = view.locator(f'[data-ref="{new_ref}"]')
                body.press("ArrowDown")
                body.press("r")
                # An attached component cannot be moved or deleted.
                view.locator(f'[data-ref="{a["ref"]}"]').press("ArrowLeft")
                expect(page.locator("#native-four-layer-status")).to_contain_text("Delete attached routes")
                page.locator("#native-four-layer-ref").select_option(a["ref"])
                page.locator("#native-four-layer-remove-part").click()
                expect(page.locator("#native-four-layer-status")).to_contain_text("delete the route first")
                schematic.locator(f'[data-ref="{a["ref"]}"] [data-pin="{a["pin"]}"]').press("Enter")
                symbol.locator('[data-pin="1"]').press("Enter")
                with page.expect_download() as logical_download:
                    page.locator("#native-four-layer-save").click()
                logical = json.loads(Path(logical_download.value.path()).read_text())
                new_part = next(c for c in logical["components"] if c["ref"] == new_ref)
                assert new_part["schematic"] == {"x":0,"y":0.5,"rotation":90}
                assert new_part["pcb"] == {"x":0,"y":-0.5,"rotation":90}
                assert logical["routes"] == updated["routes"]
                assert [c for c in logical["components"] if c["ref"] != new_ref] == updated["components"]
                assert {"ref":new_ref,"pin":"1"} in logical["nets"][0]["pins"]
                assert saved() == legacy_saved
                page.locator("#native-four-layer-ref").select_option(new_ref)
                page.locator("#native-four-layer-remove-part").click()
                expect(symbol).to_have_count(0)
                with page.expect_download() as removed_download:
                    page.locator("#native-four-layer-save").click()
                assert json.loads(Path(removed_download.value.path()).read_text()) == updated
                # Metadata edits are atomic and preserve routed geometry.
                page.locator("#native-four-layer-name").fill("Renamed native")
                page.locator("#native-four-layer-board-width").fill("1")
                page.locator("#native-four-layer-properties").click()
                with page.expect_download() as invalid_resize:
                    page.locator("#native-four-layer-save").click()
                assert json.loads(Path(invalid_resize.value.path()).read_text()) == updated
                page.locator("#native-four-layer-board-width").fill(str(updated["board"]["width"] + 2))
                page.locator("#native-four-layer-properties").click()
                with page.expect_download() as resized:
                    page.locator("#native-four-layer-save").click()
                resized_project = json.loads(Path(resized.value.path()).read_text())
                assert resized_project["name"] == "Renamed native"
                assert resized_project["board"]["width"] == updated["board"]["width"] + 2
                assert resized_project["board"]["copperLayerCount"] == 4
                assert resized_project["routes"] == updated["routes"]
                original_net = updated["routes"][0]["net"]
                page.locator("#native-four-layer-net").select_option(original_net)
                page.locator("#native-four-layer-net-name").fill("NativeSignal")
                page.locator("#native-four-layer-rename-net").click()
                page.locator("#native-four-layer-net-name").fill("SpareNet")
                page.locator("#native-four-layer-add-net").click()
                page.locator("#native-four-layer-pin").select_option(f'{a["ref"]}:{a["pin"]}')
                page.locator("#native-four-layer-pin-target").select_option("SpareNet")
                page.locator("#native-four-layer-assign-pin").click()
                expect(page.locator("#native-four-layer-status")).to_contain_text("delete the route first")
                with page.expect_download() as net_download:
                    page.locator("#native-four-layer-save").click()
                net_project = json.loads(Path(net_download.value.path()).read_text())
                assert net_project["routes"][0] == dict(updated["routes"][0], net="NativeSignal")
                assert {"name":"SpareNet","pins":[]} in net_project["nets"]
                assert saved() == legacy_saved
                page.locator("#native-four-layer-routing").check()
                page.locator("#native-delete-T1").click()
                expect(view.locator("[data-route-layer]")).to_have_count(0)
                expect(draft_status).to_contain_text("4層下書き保存済み")
                stored = page.evaluate("(k) => JSON.parse(localStorage.getItem(k))", draft_key)
                assert stored["name"] == "Renamed native" and not stored.get("routes")
                # Native zones are editable outlines, persisted without touching v1.
                page.locator("#native-zone-net").select_option("NativeSignal")
                page.locator("#native-zone-layer").select_option("inner1")
                page.locator("#native-zone-add").click()
                expect(view.locator('[data-zone="Z1"][data-zone-layer="inner1"]')).to_have_count(1)
                page.locator("#native-zone-choice").select_option("Z1")
                page.locator("#native-zone-layer").select_option("inner2")
                page.locator("#native-zone-gap").fill("0.3")
                page.locator("#native-zone-update").click()
                expect(view.locator('[data-zone="Z1"][data-zone-layer="inner2"]')).to_have_count(1)
                expect(draft_status).to_contain_text("4層下書き保存済み")
                zone_saved = page.evaluate("(k) => JSON.parse(localStorage.getItem(k))", draft_key)
                assert zone_saved["zones"][0]["clearance"] == 0.3
                # An older host must not receive zone-bearing projects.
                endpoint = "**/api/native-four-layer-plots"
                def old_native_host(route):
                    assert route.request.method == "GET"
                    route.fulfill(json={"service":"pcbwb-native-four-layer-plots-v1","orderReady":False,"copperLayers":4})
                page.route(endpoint, old_native_host)
                page.locator("#native-four-layer-hosted-plots").click()
                expect(page.locator("#native-four-layer-status")).to_contain_text("未充填の銅箔ゾーン")
                page.unroute(endpoint, old_native_host)
                def zone_only_host(route):
                    assert route.request.method == "GET"
                    route.fulfill(json={"service":"pcbwb-native-four-layer-plots-v1","orderReady":False,"copperLayers":4,"zoneFill":True})
                page.route(endpoint, zone_only_host)
                page.locator("#native-four-layer-hosted-plots").click()
                expect(page.locator("#native-four-layer-status")).to_contain_text("銅箔ゾーン付き部品表・配置表")
                page.unroute(endpoint, zone_only_host)
                page.locator("#native-four-layer-board").click()
                expect(page.locator("#native-four-layer-status")).to_contain_text("does not support copper zones")
                page.locator("#native-zone-remove").click()
                expect(view.locator("[data-zone]")).to_have_count(0)
                expect(draft_status).to_contain_text("4層下書き保存済み")
                assert saved() == legacy_saved
            # Blank native project is independent of the legacy editor and its storage.
            page.locator("#native-four-layer-new").click()
            with page.expect_download() as blank_download:
                page.locator("#native-four-layer-save").click()
            blank = json.loads(Path(blank_download.value.path()).read_text())
            assert blank["schemaVersion"] == 2 and blank["board"]["copperLayerCount"] == 4
            assert blank["components"] == [] and blank["nets"] == []
            expect(draft_status).to_contain_text("4層下書き保存済み")
            # A second real Chromium tab restores the saved project, edits it and wins the lock.
            second = context.new_page()
            second.on("pageerror", lambda error: errors.append(str(error)))
            second.goto(page.url)
            expect(second.locator("#controls")).to_be_visible()
            second.locator("#native-four-layer-panel summary").click()
            second.locator("#native-four-layer-restore").click()
            expect(second.locator("#native-four-layer-name")).to_have_value(blank["name"])
            second.locator("#native-four-layer-name").fill("Second tab winner")
            second.locator("#native-four-layer-properties").click()
            expect(second.locator("#native-four-layer-storage-status")).to_contain_text("4層下書き保存済み")
            page.locator("#native-four-layer-name").fill("Stale local edit")
            page.locator("#native-four-layer-properties").click()
            expect(draft_status).to_contain_text("another tab")
            assert page.evaluate("(k) => JSON.parse(localStorage.getItem(k)).name", draft_key) == "Second tab winner"
            with page.expect_download() as stale_download:
                page.locator("#native-four-layer-save").click()
            assert json.loads(Path(stale_download.value.path()).read_text())["name"] == "Stale local edit"
            page.locator("#native-four-layer-restore").click()
            expect(page.locator("#native-four-layer-name")).to_have_value("Second tab winner")
            expect(draft_status).to_contain_text("4層下書き復元済み")
            second.close()
            assert saved() == legacy_saved
            # Side-aware isolated editor: build RR and RC from scratch, route across
            # a through-via, protect routed placement, filter copper and roundtrip.
            side_page = context.new_page()
            side_page.on("pageerror", lambda error: errors.append(str(error)))
            side_page.on("dialog", lambda dialog: dialog.accept())
            side_page.goto(f"http://127.0.0.1:{server.server_port}/detached-side-editor.html")
            expect(side_page.locator("#side-controls")).to_be_visible()
            def side(id):
                return side_page.locator("#side-" + id)
            # Four-layer discovery uses the same registered search, but never admits
            # external-only or geometry-ineligible parts. Search alone is not an edit.
            expect(side("part").locator("option[value=C17414]")).to_have_count(1)
            side("part-query").fill("C14663")
            expect(side("part").locator("option")).to_have_count(1)
            expect(side("part")).to_have_value("C14663")
            side("part-query").fill("not-a-real-part")
            expect(side("part").locator("option")).to_have_count(0)
            expect(side("add")).to_be_disabled()
            side_page.route(search_url, lambda route: route.fulfill(
                json={"components":[{"lcsc":17414,"mfr":"0805W8F1002T5E","package":"0805","stock":0},
                                    {"lcsc":5423,"mfr":"LM358DR","package":"SOIC-8"},
                                    {"lcsc":99,"mfr":"unknown","package":"SOT-23"}]},
                headers={"Access-Control-Allow-Origin":"*"}))
            side("live-part-query").fill("test")
            side("live-part-submit").click()
            expect(side("live-part-status")).to_contain_text("3 件")
            expect(side("live-part-results")).to_contain_text("4層編集用パッド未対応")
            expect(side("live-part-results")).to_contain_text("未登録")
            review_buttons = side("live-part-results").get_by_role("button", name="確認依頼JSON")
            expect(review_buttons).to_have_count(1)
            side("live-part-query").fill("changed after search")
            with side_page.expect_download() as side_review_download:
                review_buttons.click()
            assert side_review_download.value.suggested_filename == "pcbwb-review-C99.json"
            side_review = json.loads(Path(side_review_download.value.path()).read_text())
            assert side_review["format"] == "pcbwb-part-review-request"
            assert side_review["query"] == "test" and side_review["orderReady"] is False
            assert side_review["candidate"]["lcsc"] == "C99" and "stock" not in side_review["candidate"]
            assert side_review["reason"] == "not-registered"
            assert len(side_review["requiredReview"]) == 3
            expect(side("undo")).to_be_disabled()
            expect(side("add")).to_be_disabled()
            expect(side("live-part-results").get_by_role("button",name="登録部品を選択")).to_have_count(1)
            side("live-part-results").get_by_role("button",name="登録部品を選択").click()
            expect(side("part")).to_have_value("C17414")
            expect(side("add")).to_be_enabled()
            expect(side("undo")).to_be_disabled()
            side("add").click()
            expect(side("undo")).to_be_enabled()
            side("undo").click()
            side("part-query").fill("")
            side_page.unroute(search_url)
            # Explicit schema-v1 migration never changes the normal editor storage.
            for lcsc, ref in [("C17414", "R2"), ("C14663", "C1")]:
                legacy = {"schemaVersion":1,"name":"Migration test","board":{"width":20,"height":15},
                          "components":[{"ref":r,"lcsc":part,"schematic":{"x":x,"y":0,"rotation":0},
                                         "pcb":{"x":x,"y":0,"rotation":0}}
                                        for r,part,x in [("R1","C17414",-4),(ref,lcsc,4)]],
                          "nets":[{"name":"N","pins":[{"ref":r,"pin":"1"} for r in ["R1",ref]]}],
                          "routes":[{"id":"T1","net":"N","layer":"top","width":.25,
                                     "from":{"ref":"R1","pin":"1"},"to":{"ref":ref,"pin":"1"},
                                     "waypoints":[{"x":-2,"y":0,"via":{"diameter":.8,"drill":.4}},
                                                  {"x":2,"y":0,"via":{"diameter":.8,"drill":.4}}]}]}
                side("file").set_input_files({"name":"legacy.json","mimeType":"application/json","buffer":json.dumps(legacy).encode()})
                side("load").click()
                expect(side("status")).to_contain_text("拒否")
                side("migrate").click()
                expect(side("status")).to_contain_text("4層に変換")
                expect(side("clearance-status")).to_have_text("未確認")
                side("check-clearance").click()
                # The old track-only assertion missed an actual short: the first
                # segment crosses R1's unassigned pin 2 on its way to the via.
                expect(side("clearance-status")).to_contain_text("確認完了:")
                expect(side("clearance-status")).to_contain_text("T1:S1 (N) / pad:R1:2 (未割当)")
                expect(side("clearance-status")).to_contain_text("銅箔接触・重なり")
                side("clearance").fill("0.3")
                expect(side("clearance-status")).to_have_text("未確認")
                side("check-clearance").click()
                expect(side("clearance-status")).to_contain_text("0.3 mm")
                expect(side("clearance-holes")).not_to_be_checked()
                side("clearance-holes").check()
                expect(side("clearance-status")).to_have_text("未確認")
                side("check-clearance").click()
                expect(side("clearance-status")).to_contain_text("2 穴 / 0 件")
                side("via-rule-annular").fill("0.25")
                expect(side("clearance-status")).to_have_text("未確認")
                side("check-clearance").click()
                expect(side("clearance-status")).to_contain_text("2 穴 / 2 件")
                expect(side("clearance-status")).to_contain_text("環幅不足")
                side("via-rule-annular").fill("")
                side("check-clearance").click()
                expect(side("clearance-status")).to_contain_text("Invalid reference via rule")
                side("via-rule-annular").fill("0.15")
                route_drill_before = side("via-drill").input_value()
                side("via-rule-drill").fill("0.5")
                side("check-clearance").click()
                expect(side("clearance-status")).to_contain_text("穴径不足")
                expect(side("via-drill")).to_have_value(route_drill_before)
                side("via-preset").click()
                expect(side("clearance-status")).to_have_text("未確認")
                expect(side("via-rule-drill")).to_have_value("0.2")
                expect(side("via-rule-annular")).to_have_value("0.075")
                expect(side("via-rule-gap")).to_have_value("0.2")
                expect(side("via-drill")).to_have_value(route_drill_before)
                side("check-clearance").click()
                expect(side("clearance-status")).to_contain_text("最小穴径 0.2 / 環幅 0.075 / 穴間隔 0.2")
                side("clearance-holes").uncheck()
                side("check-clearance").click()
                expect(side("clearance-status")).not_to_contain_text("貫通ビア穴（参考")
                expect(side("clearance-width")).not_to_be_checked()
                old_clearance = side("clearance").input_value()
                side("track-oz").select_option("1")
                side("track-preset").click()
                expect(side("min-track-width")).to_have_value("0.09")
                expect(side("track-spacing")).to_have_value("0.09")
                expect(side("clearance")).to_have_value(old_clearance)
                expect(side("clearance-status")).to_have_text("未確認")
                side("check-clearance").click()
                expect(side("clearance-status")).to_contain_text("異ネット配線同士の参考間隔 0.09 mm")
                side("track-spacing-enabled").uncheck()
                side("clearance-width").uncheck()
                side("clearance-width").check()
                side("min-track-width").fill("0.3")
                expect(side("clearance-status")).to_have_text("未確認")
                side("check-clearance").click()
                expect(side("clearance-status")).to_contain_text("配線幅不足")
                side("min-track-width").fill("0.25")
                side("check-clearance").click()
                expect(side("clearance-status")).to_contain_text("1 / 1 配線 / 0 件")
                side("min-track-width").fill("")
                side("check-clearance").click()
                expect(side("clearance-status")).to_contain_text("Invalid reference track width")
                side("clearance-width").uncheck()
                side("check-clearance").click()
                expect(side("clearance-status")).not_to_contain_text("手動配線幅（参考）")
                expect(side("schematic-connectivity")).to_contain_text("N: 論理接続のみ (2 グループ)")
                expect(side("schematic-connectivity")).to_contain_text("ピン属性の参考検査")
                expect(side("undo")).to_be_disabled()
                with side_page.expect_download() as migrated_download:
                    side("save").click()
                migrated = json.loads(Path(migrated_download.value.path()).read_text())
                assert migrated["schemaVersion"] == 2 and migrated["board"]["copperLayerCount"] == 4
                assert migrated["components"] == legacy["components"] and migrated["nets"] == legacy["nets"]
                assert [w["via"]["toLayer"] for w in migrated["routes"][0]["waypoints"]] == ["bottom","top"]
                # Actual imported pads, including coincident unassigned pads, must be checked.
                separated = json.loads(json.dumps(migrated))
                separated["routes"] = []
                side("file").set_input_files({"name":"separated.json","mimeType":"application/json","buffer":json.dumps(separated).encode()})
                side("load").click()
                side("check-clearance").click()
                expect(side("clearance-status")).to_contain_text("確認完了: 0 件")
                overlap = json.loads(json.dumps(separated))
                overlap["components"][1]["pcb"] = dict(overlap["components"][0]["pcb"])
                side("file").set_input_files({"name":"overlap.json","mimeType":"application/json","buffer":json.dumps(overlap).encode()})
                side("load").click()
                side("check-clearance").click()
                expect(side("clearance-status")).to_contain_text("pad:")
                expect(side("clearance-status")).to_contain_text("銅箔接触・重なり")
                side("file").set_input_files({"name":"migrated.json","mimeType":"application/json","buffer":json.dumps(migrated).encode()})
                side("load").click()
                expect(side("clearance-status")).to_have_text("未確認")
                bad = dict(legacy, orderReady=True)
                side("file").set_input_files({"name":"bad.json","mimeType":"application/json","buffer":json.dumps(bad).encode()})
                side("migrate").click()
                expect(side("status")).to_contain_text("拒否")
                with side_page.expect_download() as unchanged_download:
                    side("save").click()
                assert json.loads(Path(unchanged_download.value.path()).read_text()) == migrated
                # Portable netlist exchange is independent of physical PCB data.
                with side_page.expect_download() as portable_download:
                    side("logical-save").click()
                portable = json.loads(Path(portable_download.value.path()).read_text())
                assert portable["format"] == "pcbwb-logical-netlist" and portable["orderReady"] is False
                assert "routes" not in portable and "board" not in portable
                side("file").set_input_files({"name":"logical.json","mimeType":"application/json","buffer":json.dumps(portable).encode()})
                side("logical-load").click()
                expect(side("status")).to_contain_text("新規4層設計")
                expect(side("clearance-status")).to_have_text("未確認")
                expect(side("undo")).to_be_disabled()
                with side_page.expect_download() as fresh_download:
                    side("save").click()
                fresh = json.loads(Path(fresh_download.value.path()).read_text())
                assert fresh["schemaVersion"] == 2 and fresh["board"]["copperLayerCount"] == 4
                assert len(fresh["components"]) == 2 and len(fresh["nets"]) == 1
                assert not fresh.get("routes") and not fresh.get("zones")
                with side_page.expect_download() as portable_again:
                    side("logical-save").click()
                assert json.loads(Path(portable_again.value.path()).read_text()) == portable
                invalid = dict(portable, orderReady=True)
                side("file").set_input_files({"name":"bad-logical.json","mimeType":"application/json","buffer":json.dumps(invalid).encode()})
                side("logical-load").click()
                expect(side("status")).to_contain_text("拒否")
                with side_page.expect_download() as fresh_unchanged:
                    side("save").click()
                assert json.loads(Path(fresh_unchanged.value.path()).read_text()) == fresh
                # Import an actual hash-bound reference bundle, not just a layer map.
                bundle = side_page.evaluate("""async project => {
                    const {fourLayerWorkspaceHash: hash, makeFourLayerBundle: make} =
                        await import("./four-layer-route.js");
                    const [cat,fp] = await Promise.all(["catalog.json","footprint-preview.json"].map(
                        async path => (await fetch(path)).json()));
                    const [h,ch,fh] = await Promise.all([project,cat,fp].map(v=>hash(v)));
                    const map = {format:"pcbwb-four-layer-route-map",version:1,workspaceSha256:h,
                        routes:[{id:"T1",toLayers:["inner2","top"]}]};
                    return make(project,map,h,ch,fh);
                }""", legacy)
                side("file").set_input_files({"name":"reference.json","mimeType":"application/json","buffer":json.dumps(bundle,ensure_ascii=False).encode()})
                side("migrate-bundle").click()
                expect(side("status")).to_contain_text("旧4層参考設計を編集可能")
                expect(side("undo")).to_be_disabled()
                with side_page.expect_download() as native_download:
                    side("save").click()
                native = json.loads(Path(native_download.value.path()).read_text())
                assert native["components"] == legacy["components"] and native["nets"] == legacy["nets"]
                assert [w["via"]["toLayer"] for w in native["routes"][0]["waypoints"]] == ["inner2","top"]
                invalid_bundle = dict(bundle, catalogSha256="0"*64)
                side("file").set_input_files({"name":"stale.json","mimeType":"application/json","buffer":json.dumps(invalid_bundle).encode()})
                side("migrate-bundle").click()
                expect(side("status")).to_contain_text("拒否")
                with side_page.expect_download() as retained_download:
                    side("save").click()
                assert json.loads(Path(retained_download.value.path()).read_text()) == native
                migrated = native
                # Logical and schematic edits share the same four-layer model.
                side("ref").select_option(ref)
                side("schematic-x").fill("10")
                side("schematic-y").fill("-5")
                side("schematic-angle").select_option("180")
                side("schematic-place").click()
                side("net-selected").select_option("N")
                side("net-name").fill("SIGNAL")
                side("net-rename").click()
                expect(side("nets")).to_contain_text("SIGNAL")
                side("net-pin").select_option("R1:1")
                expect(side("net-membership")).to_have_value("SIGNAL")
                side("net-membership").select_option("")
                side("net-assign").click()
                expect(side("status")).to_contain_text("attached PCB routes")
                expect(side("net-membership")).to_have_value("SIGNAL")
                side("net-new").fill("SPARE")
                side("net-add").click()
                side("net-pin").select_option("R1:2")
                side("net-membership").select_option("SPARE")
                side("net-assign").click()
                side("net-selected").select_option("SIGNAL")
                side("net-target").select_option("SPARE")
                side("net-merge").click()
                with side_page.expect_download() as logical_download:
                    side("save").click()
                logical = json.loads(Path(logical_download.value.path()).read_text())
                assert logical["components"][1]["schematic"] == {"x":10,"y":-5,"rotation":180}
                assert logical["components"][1]["pcb"] == migrated["components"][1]["pcb"]
                assert logical["routes"][0] == dict(migrated["routes"][0], net="SPARE")
                assert len(logical["nets"]) == 1 and len(logical["nets"][0]["pins"]) == 3
                side("undo").click()
                expect(side("nets")).to_contain_text("SIGNAL")
                side("redo").click()
                expect(side("nets")).not_to_contain_text("SIGNAL")
                # Shared graphical editor must edit this exact snapshot, not the normal editor.
                sch = side("schematic")
                symbol = sch.locator(f'[data-ref="{ref}"]')
                expect(symbol.locator("[data-pin]")).to_have_count(2)
                expect(sch.locator('line:has(title:text-is("SPARE"))')).to_have_count(2)
                symbol.press("ArrowRight")
                expect(side("ref")).to_have_value(ref)
                expect(side("schematic-x")).to_have_value("10.5")
                symbol.press("r")
                expect(side("schematic-angle")).to_have_value("270")
                # Connect a previously unassigned pin directly from the drawing.
                sch.locator('[data-ref="R1"] [data-pin="2"]').click()
                expect(sch.locator("[data-selected]")).to_have_count(1)
                sch.locator('[data-ref="R1"] [data-pin="2"]').press("Escape")
                expect(sch.locator("[data-selected]")).to_have_count(0)
                sch.locator('[data-ref="R1"] [data-pin="2"]').click()
                symbol.locator('[data-pin="2"]').click()
                expect(sch.locator('line:has(title:text-is("SPARE"))')).to_have_count(3)
                with side_page.expect_download() as graphical_download:
                    side("save").click()
                graphical = json.loads(Path(graphical_download.value.path()).read_text())
                assert graphical["components"][1]["schematic"] == {"x":10.5,"y":-5,"rotation":270}
                assert [c["pcb"] for c in graphical["components"]] == [c["pcb"] for c in logical["components"]]
                assert graphical["routes"] == logical["routes"]
                assert len(graphical["nets"][0]["pins"]) == 4
                for _ in range(3):
                    side("undo").click()
                with side_page.expect_download() as graphical_undo:
                    side("save").click()
                assert json.loads(Path(graphical_undo.value.path()).read_text()) == logical
                # Explicit wire geometry also persists in the same detached 4-layer model.
                sch.locator('[data-ref="R1"] [data-pin="1"]').click()
                sch.scroll_into_view_if_needed()
                xy = sch.evaluate("(svg, xy) => { const p = new DOMPoint(...xy).matrixTransform(svg.getScreenCTM()); return [p.x,p.y]; }", [0, -7])
                side_page.keyboard.down("Shift")
                try:
                    side_page.mouse.click(*xy)
                finally:
                    side_page.keyboard.up("Shift")
                expect(sch.locator("[data-schematic-draft]")).to_have_count(1)
                symbol.locator('[data-pin="1"]').click()
                wire = sch.locator('[data-schematic-wire="W1"]')
                expect(wire).to_have_count(1)
                with side_page.expect_download() as wire_download:
                    side("save").click()
                drawn = json.loads(Path(wire_download.value.path()).read_text())
                assert drawn["nets"][0]["schematicWires"][0]["waypoints"] == [{"x":0,"y":7}]
                assert drawn["routes"] == logical["routes"]
                assert drawn["components"] == logical["components"]
                assert drawn["nets"][0]["pins"] == logical["nets"][0]["pins"]
                # A selected pin may promote an exact existing waypoint without moving it.
                for via_keyboard in [False, True]:
                    sch.locator('[data-ref="R1"] [data-pin="2"]').click()
                    waypoint = sch.locator('[data-schematic-waypoint="W1:0"]')
                    if via_keyboard:
                        waypoint.press("Enter")
                    else:
                        waypoint.click()
                    expect(sch.locator('[data-schematic-junction="J1"]')).to_have_count(1)
                    expect(sch.locator("[data-schematic-waypoint]")).to_have_count(0)
                    with side_page.expect_download() as waypoint_branch_download:
                        side("save").click()
                    promoted = json.loads(Path(waypoint_branch_download.value.path()).read_text())
                    assert promoted["nets"][0]["schematicJunctions"] == [{"id":"J1","x":0,"y":7}]
                    assert promoted["nets"][0]["schematicWires"][0]["waypoints"] == []
                    assert promoted["nets"][0]["schematicWires"][1]["waypoints"] == []
                    assert promoted["nets"][0]["schematicWires"][2]["from"] == {"ref":"R1","pin":"2"}
                    assert promoted["routes"] == drawn["routes"]
                    assert promoted["components"] == drawn["components"]
                    assert promoted["nets"][0]["pins"] == drawn["nets"][0]["pins"]
                    side("undo").click()
                    expect(sch.locator('[data-schematic-junction="J1"]')).to_have_count(0)
                    with side_page.expect_download() as promotion_undo_download:
                        side("save").click()
                    assert json.loads(Path(promotion_undo_download.value.path()).read_text()) == drawn
                # Select a pin, then click the interior of the second explicit segment.
                sch.locator('[data-ref="R1"] [data-pin="2"]').click()
                sch.scroll_into_view_if_needed()
                branch_xy = wire.evaluate("""line => {
                    const a=line.points.getItem(1), b=line.points.getItem(2);
                    const p=new DOMPoint((a.x+b.x)/2,(a.y+b.y)/2).matrixTransform(line.getScreenCTM());
                    return [p.x,p.y];
                }""")
                side_page.mouse.click(*branch_xy)
                junction = sch.locator('[data-schematic-junction="J1"]')
                expect(junction).to_have_count(1)
                expect(sch.locator("[data-schematic-wire]")).to_have_count(3)
                with side_page.expect_download() as branch_download:
                    side("save").click()
                branched = json.loads(Path(branch_download.value.path()).read_text())
                assert branched["routes"] == drawn["routes"]
                assert branched["components"] == drawn["components"]
                assert branched["nets"][0]["pins"] == drawn["nets"][0]["pins"]
                assert branched["nets"][0]["schematicWires"][0]["to"] == {"junction":"J1"}
                assert branched["nets"][0]["schematicWires"][2]["from"] == {"ref":"R1","pin":"2"}
                symbol.locator('[data-pin="2"]').click()
                junction.click()
                expect(sch.locator("[data-schematic-wire]")).to_have_count(4)
                with side_page.expect_download() as extended_download:
                    side("save").click()
                extended = json.loads(Path(extended_download.value.path()).read_text())
                assert len(extended["nets"][0]["pins"]) == 4
                assert extended["routes"] == drawn["routes"]
                # Inspect the actual save-button Blob without adding three rapid disk
                # downloads to the already download-heavy browser scenario. All
                # existing real download roundtrips below remain in place.
                def side_snapshot():
                    return side("save").evaluate("""button => {
                        const create = URL.createObjectURL;
                        const click = HTMLAnchorElement.prototype.click;
                        let blob, filename;
                        URL.createObjectURL = value => {
                            blob = value;
                            return create.call(URL, value);
                        };
                        HTMLAnchorElement.prototype.click = function() {
                            filename = this.download;
                        };
                        try { button.click(); }
                        finally {
                            URL.createObjectURL = create;
                            HTMLAnchorElement.prototype.click = click;
                        }
                        if (!(blob instanceof Blob) || filename !== "detached-side-project.json")
                            throw Error("Expected the editor's project JSON download");
                        return blob.text().then(JSON.parse);
                    }""")
                # Wire labels promote a waypoint without adding pins or touching copper.
                sch.locator('[data-schematic-waypoint="W1:0"]').press("l")
                expect(sch.locator('[data-schematic-junction-label="J2"]')).to_have_count(1)
                labelled = side_snapshot()
                assert labelled["nets"][0]["pins"] == extended["nets"][0]["pins"]
                assert labelled["routes"] == extended["routes"]
                assert labelled["components"] == extended["components"]
                assert labelled["nets"][0]["schematicJunctions"][-1] == {"id":"J2","x":0,"y":7}
                assert len(labelled["nets"][0]["schematicWires"]) == 5
                side("undo").click()
                assert side_snapshot() == extended
                # Shift-click an interior segment of the original W1.
                sch.scroll_into_view_if_needed()
                label_xy = wire.evaluate("""line => {
                    const a=line.points.getItem(0), b=line.points.getItem(1);
                    const p=new DOMPoint((a.x+b.x)/2,(a.y+b.y)/2).matrixTransform(line.getScreenCTM());
                    return [p.x,p.y];
                }""")
                side_page.keyboard.down("Shift")
                try:
                    side_page.mouse.click(*label_xy)
                finally:
                    side_page.keyboard.up("Shift")
                expect(sch.locator('[data-schematic-junction-label="J2"]')).to_have_count(1)
                labelled = side_snapshot()
                assert labelled["nets"][0]["pins"] == extended["nets"][0]["pins"]
                assert labelled["routes"] == extended["routes"]
                sch.locator('[data-schematic-junction-label="J2"]').press("Delete")
                expect(sch.locator('[data-schematic-junction-label="J2"]')).to_have_count(0)
                side("undo").click()
                assert side_snapshot() == labelled
                side("undo").click()
                assert side_snapshot() == extended
                # Explicit detach protects the routed pin and removes only the selected unrouted branch.
                sch.locator('[data-ref="R1"] [data-pin="1"]').press("Shift+Delete")
                expect(side("status")).to_contain_text("attached PCB routes")
                assert side_snapshot() == extended
                symbol.locator('[data-pin="2"]').press("Shift+Delete")
                expect(sch.locator("[data-schematic-wire]")).to_have_count(3)
                disconnected = side_snapshot()
                assert disconnected["nets"][0]["pins"] == [p for p in extended["nets"][0]["pins"] if p != {"ref":ref,"pin":"2"}]
                assert disconnected["routes"] == extended["routes"]
                assert disconnected["components"] == extended["components"]
                side("undo").click()
                assert side_snapshot() == extended
                # Numeric pin editing must use the same explicit guarded detach.
                side("net-pin").select_option(ref+":2")
                side("net-membership").select_option("")
                side("net-assign").click()
                assert side_snapshot() == disconnected
                side("undo").click()
                assert side_snapshot() == extended
                # Moving the shared junction changes all incident endpoints but not the netlist.
                old_j = extended["nets"][0]["schematicJunctions"][0]
                junction.press("Shift+ArrowUp")
                with side_page.expect_download() as junction_key_download:
                    side("save").click()
                key_moved = json.loads(Path(junction_key_download.value.path()).read_text())
                expected_j = json.loads(json.dumps(extended))
                expected_j["nets"][0]["schematicJunctions"][0]["y"] += 2
                assert key_moved == expected_j
                junction.scroll_into_view_if_needed()
                target_x = round((old_j["x"] + 2) * 2) / 2
                target_y = round((old_j["y"] + 3) * 2) / 2
                xy = junction.evaluate("""(dot, target) => {
                    const m = dot.getScreenCTM();
                    return [[dot.cx.baseVal.value,dot.cy.baseVal.value],target].map(xy => {
                        const p=new DOMPoint(...xy).matrixTransform(m);return [p.x,p.y];
                    });
                }""", [target_x, -target_y])
                side_page.mouse.move(*xy[0])
                side_page.mouse.down()
                side_page.mouse.move(*xy[1], steps=4)
                # Preview must keep the junction and every wire endpoint coincident.
                actual = junction.evaluate("""dot => {
                    const x=dot.cx.baseVal.value,y=dot.cy.baseVal.value;
                    const wires=Array.from(dot.ownerSVGElement.querySelectorAll('[data-schematic-wire]'));
                    return wires.filter(w => [w.points.getItem(0),w.points.getItem(w.points.numberOfItems-1)].some(p => Math.abs(p.x-x)<1e-5 && Math.abs(p.y-y)<1e-5)).length;
                }""")
                assert actual == 4
                side_page.mouse.up()
                with side_page.expect_download() as junction_drag_download:
                    side("save").click()
                drag_moved = json.loads(Path(junction_drag_download.value.path()).read_text())
                expected_j["nets"][0]["schematicJunctions"][0].update(x=target_x,y=target_y)
                assert drag_moved == expected_j
                side("undo").click()
                side("undo").click()
                with side_page.expect_download() as junction_undo:
                    side("save").click()
                assert json.loads(Path(junction_undo.value.path()).read_text()) == extended
                side("undo").click()
                side("undo").click()
                expect(junction).to_have_count(0)
                expect(sch.locator("[data-schematic-wire]")).to_have_count(1)
                with side_page.expect_download() as branch_undo:
                    side("save").click()
                assert json.loads(Path(branch_undo.value.path()).read_text()) == drawn
                handle = sch.locator('[data-schematic-waypoint="W1:0"]')
                handle.press("Shift+ArrowUp")
                with side_page.expect_download() as moved_download:
                    side("save").click()
                moved = json.loads(Path(moved_download.value.path()).read_text())
                assert moved["nets"][0]["schematicWires"][0]["waypoints"] == [{"x":0,"y":9}]
                assert moved["routes"] == logical["routes"]
                assert moved["components"] == logical["components"]
                handle.scroll_into_view_if_needed()
                coords = sch.evaluate("""svg => [[0,-9],[2,-8]].map(xy => {
                    const p = new DOMPoint(...xy).matrixTransform(svg.getScreenCTM());
                    return [p.x,p.y];
                })""")
                side_page.mouse.move(*coords[0])
                side_page.mouse.down()
                side_page.mouse.move(*coords[1], steps=4)
                side_page.mouse.up()
                with side_page.expect_download() as drag_download:
                    side("save").click()
                dragged = json.loads(Path(drag_download.value.path()).read_text())
                assert dragged["nets"][0]["schematicWires"][0]["waypoints"] == [{"x":2,"y":8}]
                assert dragged["routes"] == moved["routes"]
                assert dragged["components"] == moved["components"]
                assert dragged["nets"][0]["pins"] == moved["nets"][0]["pins"]
                side("undo").click()
                with side_page.expect_download() as drag_undo:
                    side("save").click()
                assert json.loads(Path(drag_undo.value.path()).read_text()) == moved
                side("undo").click()
                with side_page.expect_download() as move_undo:
                    side("save").click()
                assert json.loads(Path(move_undo.value.path()).read_text()) == drawn
                wire.press("Delete")
                expect(wire).to_have_count(0)
                side("undo").click()
                expect(wire).to_have_count(1)
                side("undo").click()
                with side_page.expect_download() as wire_undo:
                    side("save").click()
                assert json.loads(Path(wire_undo.value.path()).read_text()) == logical
                # Pointer movement is an independent schematic edit, even on a routed part.
                symbol.scroll_into_view_if_needed()
                points = symbol.evaluate("""el => {
                    const m = el.ownerSVGElement.getScreenCTM();
                    const a = new DOMPoint(10, 5).matrixTransform(m);
                    const b = new DOMPoint(11, 5).matrixTransform(m);
                    return [a.x,a.y,b.x,b.y];
                }""")
                side_page.mouse.move(points[0], points[1])
                side_page.mouse.down()
                side_page.mouse.move(points[2], points[3], steps=5)
                side_page.mouse.up()
                expect(side("schematic-x")).to_have_value("11")
                side("undo").click()
                with side_page.expect_download() as drag_undo:
                    side("save").click()
                assert json.loads(Path(drag_undo.value.path()).read_text()) == logical
                assert saved() == legacy_saved
            def drag_pad(pad, dx, dy, *, preview=True, cancel=False):
                pad.scroll_into_view_if_needed()
                points = pad.evaluate("""(el, d) => {
                    const x = Number(el.dataset.x), y = Number(el.dataset.y);
                    const matrix = el.ownerSVGElement.getScreenCTM();
                    const a = new DOMPoint(x, -y).matrixTransform(matrix);
                    const b = new DOMPoint(x + d[0], -y - d[1]).matrixTransform(matrix);
                    return [a.x, a.y, b.x, b.y];
                }""", [dx, dy])
                original = (pad.get_attribute("data-x"), pad.get_attribute("data-y"))
                mouse = side_page.mouse
                mouse.move(points[0], points[1])
                mouse.down()
                mouse.move(points[2], points[3], steps=5)
                if preview:
                    expect(side("pcb").locator("[data-drag-preview]")).to_have_count(2)
                assert (pad.get_attribute("data-x"), pad.get_attribute("data-y")) == original
                if cancel:
                    side_page.keyboard.press("Escape")
                mouse.up()
                expect(side("pcb").locator("[data-drag-preview]")).to_have_count(0)
            for lcsc, ref in [("C17414", "R2"), ("C14663", "C1")]:
                side("new").click()
                expect(side("waypoints")).to_have_value("")
                expect(side("track-width")).to_have_value("0.25")
                expect(side("gesture")).to_have_value("none")
                expect(side("undo")).to_be_disabled()
                expect(side("redo")).to_be_disabled()
                for part in ["C17414", lcsc]:
                    side("part").select_option(part)
                    side("add").click()
                side("ref").select_option("R1")
                side("x").fill("-4")
                side("y").fill("0")
                side("place").click()
                side("ref").select_option(ref)
                side("x").fill("4")
                side("y").fill("0")
                side("angle").select_option("90")
                side("place").click()
                p = side("pcb").locator(f'[data-pad="{ref}:1"]')
                top_x, top_y = float(p.get_attribute("data-x")), float(p.get_attribute("data-y"))
                side("placement").select_option("bottom")
                side("place").click()
                expect(p).to_have_attribute("data-layer", "bottom")
                assert abs(float(p.get_attribute("data-x")) - top_x) < 1e-8
                assert abs(float(p.get_attribute("data-y")) + top_y) < 1e-8
                # Drag both sides using real pointer events. Preserve offset, angle and side.
                side("gesture").select_option("drag")
                original = (float(p.get_attribute("data-x")), float(p.get_attribute("data-y")))
                drag_pad(p, .5, .75)
                expect(side("x")).to_have_value("4.5")
                expect(side("y")).to_have_value("0.75")
                expect(side("angle")).to_have_value("90")
                expect(side("placement")).to_have_value("bottom")
                assert abs(float(p.get_attribute("data-x")) - original[0] - .5) < 1e-8
                assert abs(float(p.get_attribute("data-y")) - original[1] - .75) < 1e-8
                side("undo").click()
                expect(side("x")).to_have_value("4")
                expect(side("y")).to_have_value("0")
                expect(side("redo")).to_be_enabled()
                side("redo").click()
                expect(side("x")).to_have_value("4.5")
                expect(side("y")).to_have_value("0.75")
                expect(side("redo")).to_be_disabled()
                side("gesture").select_option("drag")
                drag_pad(p, -.5, -.75)
                expect(side("x")).to_have_value("4")
                expect(side("y")).to_have_value("0")
                drag_pad(p, .5, .5, cancel=True)
                expect(side("x")).to_have_value("4")
                expect(side("y")).to_have_value("0")
                drag_pad(p, 12, 0, preview=False)
                expect(side("status")).to_contain_text("拒否")
                expect(side("x")).to_have_value("4")
                r1_pad = side("pcb").locator('[data-pad="R1:1"]')
                drag_pad(r1_pad, 0, -.5)
                expect(side("ref")).to_have_value("R1")
                expect(side("x")).to_have_value("-4")
                expect(side("y")).to_have_value("-0.5")
                expect(side("placement")).to_have_value("top")
                drag_pad(r1_pad, 0, .5)
                expect(side("y")).to_have_value("0")
                side("ref").select_option(ref)
                side("gesture").select_option("from")
                side("pcb").locator('[data-pad="R1:1"]').click()
                expect(side("from")).to_have_value("R1:1")
                side("gesture").select_option("to")
                p.click()
                expect(side("to")).to_have_value(ref + ":1")
                side("connect").click()
                # Four-layer zone outlines use the shared model, never filled copper.
                for layer in ("top", "inner1", "inner2", "bottom"):
                    side("zone-layer").select_option(layer)
                    side("zone-add").click()
                    expect(side("pcb").locator(f'[data-zone][data-layer="{layer}"]')).to_have_count(1)
                expect(side("pcb").locator("[data-zone]")).to_have_count(4)
                side("layer").select_option("inner1")
                expect(side("pcb").locator("[data-zone]")).to_have_count(1)
                side("layer").select_option("all")
                side("zones").select_option("Z1")
                side("zone-xmin").fill("-11")
                side("zone-update").click()
                expect(side("status")).to_contain_text("拒否")
                expect(side("pcb").locator('[data-zone="Z1"]')).to_have_attribute("x", "-3")
                side("zone-xmin").fill("-2")
                side("zone-update").click()
                expect(side("pcb").locator('[data-zone="Z1"]')).to_have_attribute("x", "-2")
                side("undo").click()
                expect(side("pcb").locator('[data-zone="Z1"]')).to_have_attribute("x", "-3")
                side("redo").click()
                expect(side("pcb").locator('[data-zone="Z1"]')).to_have_attribute("x", "-2")
                side("review").click()
                expect(side("review-status")).to_contain_text("サービス未接続")
                side("autoroute").click()
                expect(side("autoroute-status")).to_contain_text("銅箔ゾーン")
                side("assembly-bom").click()
                expect(side("assembly-status")).to_contain_text("銅箔ゾーン")
                with side_page.expect_download() as zone_download:
                    side("save").click()
                zone_file = Path(zone_download.value.path()).read_bytes()
                assert len(json.loads(zone_file)["zones"]) == 4
                side("file").set_input_files({"name":"zones.json","mimeType":"application/json","buffer":zone_file})
                side("load").click()
                expect(side("pcb").locator("[data-zone]")).to_have_count(4)
                # Zoned download selects the distinct endpoint, never the zone-free service.
                import hashlib, io, zipfile
                zoned_endpoint = "**/api/detached-zoned-plots"
                zoned_info = {"service":"pcbwb-detached-zoned-plots-v1","orderReady":False,
                              "copperLayers":4,"zoneFill":False,"assemblyVerified":False,
                              "assemblyAnchorAudit":True}
                zoned_state = {"posts":0,"mode":"source"}
                def zoned_response(route):
                    if route.request.method == "GET":
                        route.fulfill(json=zoned_info)
                        return
                    zoned_state["posts"] += 1
                    source = route.request.post_data_buffer
                    assert json.loads(source) == json.loads(zone_file)
                    buffer = io.BytesIO()
                    with zipfile.ZipFile(buffer,"w") as archive:
                        archive.writestr("source-project.json",source)
                    body = buffer.getvalue()
                    route.fulfill(body=body, content_type="application/zip",headers={
                        "X-PCBWB-Source-SHA256": "0"*64 if zoned_state["mode"]=="source" else hashlib.sha256(source).hexdigest(),
                        "X-PCBWB-Bundle-SHA256": "0"*64 if zoned_state["mode"]=="bundle" else hashlib.sha256(body).hexdigest()})
                side_page.route(zoned_endpoint,zoned_response)
                side("review").click()
                expect(side("review-status")).to_contain_text("未対応")
                assert zoned_state["posts"] == 0
                zoned_info["zoneFill"] = True
                side("review").click()
                expect(side("review-status")).to_contain_text("入力照合に失敗")
                zoned_state["mode"] = "bundle"
                side("review").click()
                expect(side("review-status")).to_contain_text("内容が一致しません")
                zoned_state["mode"] = "valid"
                with side_page.expect_download() as zoned_download:
                    side("review").click()
                assert zoned_download.value.suggested_filename == "PCBWB-DETACHED-ZONED-DO-NOT-ORDER.zip"
                with zipfile.ZipFile(zoned_download.value.path()) as archive:
                    assert json.loads(archive.read("source-project.json")) == json.loads(zone_file)
                expect(side("review-status")).to_contain_text("銅箔充填")
                expect(side("review-status")).to_contain_text("発注不可")
                assert zoned_state["posts"] == 3
                side_page.unroute(zoned_endpoint,zoned_response)
                # Synthetic display-only input; real contour generation is covered by KiCad CI.
                import hashlib
                hashes = side_page.evaluate("""async () => {
                    const {previewSnapshotHash} = await import('./detached-zone-preview.js');
                    return Promise.all(['catalog.json','footprint-preview.json'].map(async p => previewSnapshotHash(await (await fetch(p)).json())));
                }""")
                preview = {"format":"pcbwb-detached-zone-preview","version":1,"orderReady":False,
                           "modelSha256":hashlib.sha256(zone_file).hexdigest(),
                           "catalogSha256":hashes[0],"footprintsSha256":hashes[1],
                           "filledBoardSha256":"a"*64,"zones":[
                               {"id":z["id"],"net":z["net"],"layer":z["layer"],
                                "contours":[[[0,0],[1,0],[1,1],[0,1]]]}
                               for z in json.loads(zone_file)["zones"]]}
                # Mock only the HTTP transport; use actual browser validation/rendering.
                fill_calls = []
                fill_info = {"service":"pcbwb-detached-zone-preview-v1","orderReady":False,"copperLayers":4,"previewOnly":True}
                def fill_response(route):
                    if route.request.method == "GET":
                        route.fulfill(json=fill_info)
                    else:
                        fill_calls.append(json.loads(route.request.post_data))
                        route.fulfill(json=preview)
                side_page.route("**/api/detached-zone-preview", fill_response)
                side("fill-run").click()
                expect(side("pcb").locator("[data-filled-zone]")).to_have_count(4)
                expect(side("fill-status")).to_contain_text("サーバー充填形状")
                assert fill_calls == [json.loads(zone_file)]
                side("fill-clear").click()
                expect(side("pcb").locator("[data-filled-zone]")).to_have_count(0)
                # Reject incompatible service and stale preview without displaying copper.
                fill_info["previewOnly"] = False
                side("fill-run").click()
                expect(side("fill-status")).to_contain_text("未対応")
                assert len(fill_calls) == 1
                fill_info["previewOnly"] = True
                original_hash = preview["modelSha256"]
                preview["modelSha256"] = "b"*64
                side("fill-run").click()
                expect(side("fill-status")).to_contain_text("リビジョン不一致")
                expect(side("pcb").locator("[data-filled-zone]")).to_have_count(0)
                preview["modelSha256"] = original_hash
                side_page.unroute("**/api/detached-zone-preview", fill_response)
                side("fill-file").set_input_files({"name":"preview.json","mimeType":"application/json","buffer":json.dumps(preview).encode()})
                side("fill-load").click()
                expect(side("pcb").locator("[data-filled-zone]")).to_have_count(4)
                expect(side("fill-status")).to_contain_text("真正性未確認")
                side("layer").select_option("inner1")
                expect(side("pcb").locator("[data-filled-zone]")).to_have_count(1)
                side("layer").select_option("all")
                side("zone-xmin").fill("-1")
                side("zone-update").click()
                expect(side("pcb").locator("[data-filled-zone]")).to_have_count(0)
                side("fill-load").click()
                expect(side("fill-status")).to_contain_text("リビジョン不一致")
                side("undo").click()
                expect(side("pcb").locator("[data-filled-zone]")).to_have_count(0)
                for zid in ("Z1", "Z2", "Z3", "Z4"):
                    side("zones").select_option(zid)
                    side("zone-delete").click()
                expect(side("pcb").locator("[data-zone]")).to_have_count(0)
                side("route").click()
                expect(side("status")).to_contain_text("拒否")
                side("gesture").select_option("waypoint")
                side("pcb").click()
                expect(side("waypoints")).to_have_value("0,0")
                side("clear-waypoints").click()
                expect(side("waypoints")).to_have_value("")
                side("gesture").select_option("via")
                side("via-layer").select_option("top")
                side("pcb").click()
                expect(side("status")).to_contain_text("Invalid explicit through-via destination")
                expect(side("waypoints")).to_have_value("")
                side("via-layer").select_option("bottom")
                side("pcb").click()
                expect(side("waypoints")).to_have_value("0,0,0.6,0.3,bottom")
                expect(side("pcb").locator('[data-draft="segment"]')).to_have_count(2)
                expect(side("pcb").locator('[data-draft="via"]')).to_have_count(1)
                expect(side("pcb").locator("[data-route]")).to_have_count(0)
                side("route").click()
                expect(side("pcb").locator("[data-draft]")).to_have_count(0)
                expect(side("pcb").locator('[data-route][data-layer="top"]')).to_have_count(1)
                expect(side("pcb").locator('[data-route][data-layer="bottom"]')).to_have_count(1)
                expect(side("pcb").locator("[data-via]")).to_have_count(1)
                side("undo").click()
                expect(side("pcb").locator("[data-route]")).to_have_count(0)
                expect(side("pcb").locator("[data-via]")).to_have_count(0)
                expect(side("waypoints")).to_have_value("")
                # Rejected cross-side edit must preserve redo history.
                side("route").click()
                expect(side("status")).to_contain_text("拒否")
                expect(side("redo")).to_be_enabled()
                side("redo").click()
                expect(side("pcb").locator("[data-route]")).to_have_count(2)
                expect(side("pcb").locator("[data-via]")).to_have_count(1)
                side("layer").select_option("bottom")
                expect(side("pcb").locator('[data-pad][data-layer="top"]')).to_have_count(0)
                expect(side("pcb").locator('[data-pad][data-layer="bottom"]')).to_have_count(2)
                side("gesture").select_option("drag")
                drag_pad(p, .5, .5, preview=False)
                expect(side("status")).to_contain_text("Delete attached routes")
                expect(side("x")).to_have_value("4")
                expect(side("pcb").locator('[data-route][data-layer="bottom"]')).to_have_count(1)
                side("gesture").select_option("none")
                side("placement").select_option("top")
                side("place").click()
                expect(side("status")).to_contain_text("Delete attached routes")
                with side_page.expect_download() as d:
                    side("save").click()
                raw = Path(d.value.path()).read_bytes()
                model = json.loads(raw)
                assert model["components"][1]["pcb"]["side"] == "bottom"
                assert len(model["routes"]) == 1
                import csv, hashlib, io
                for kind, filename in (("bom","REVIEW_ONLY-parts.csv"),("placement","REVIEW_ONLY-placement.csv")):
                    with side_page.expect_download() as table:
                        side("assembly-"+kind).click()
                    assert table.value.suggested_filename == filename
                    rows = list(csv.DictReader(io.StringIO(Path(table.value.path()).read_text(encoding="utf-8"))))
                    assert len(rows) == len(model["components"])
                    by_ref = {c["ref"]: c for c in model["components"]}
                    assert set(by_ref) == {row["Reference"] for row in rows}
                    for row in rows:
                        component = by_ref[row["Reference"]]
                        assert row["Status"] == "REVIEW_ONLY_DO_NOT_ORDER"
                        assert row["Revision SHA-256"] == hashlib.sha256(raw).hexdigest()
                        assert row["LCSC"] == component["lcsc"]
                        if kind == "placement":
                            assert row["Model side"] == component["pcb"].get("side","top").title()
                            assert float(row["Model rotation deg (NOT JLCPCB)"]) == component["pcb"]["rotation"]
                            assert float(row["Model X mm (board center)"]) == component["pcb"]["x"]
                            assert float(row["Model Y mm (up)"]) == component["pcb"]["y"]
                    expect(side("assembly-status")).to_contain_text("発注不可")
                # Static Pages must not pretend that a hosted engine is available.
                side("review").click()
                expect(side("review-status")).to_contain_text("サービス未接続")
                # Mock transport only; actual independent DRC is covered by manufacturing CI.
                import hashlib, io, zipfile
                review_state = {"valid": False, "audit": False, "posts": 0}
                endpoint = "**/api/detached-side-plots"
                def review_response(route):
                    if route.request.method == "GET":
                        route.fulfill(json={"service":"pcbwb-detached-side-plots-v1",
                                           "orderReady":False,"copperLayers":4,"assemblyVerified":False,
                                           **({"assemblyAnchorAudit":True} if review_state["audit"] else {})})
                        return
                    review_state["posts"] += 1
                    source = route.request.post_data_buffer
                    assert json.loads(source) == model
                    buffer = io.BytesIO()
                    with zipfile.ZipFile(buffer, "w") as archive:
                        archive.writestr("source-project.json", source)
                    body = buffer.getvalue()
                    route.fulfill(body=body, content_type="application/zip", headers={
                        "X-PCBWB-Source-SHA256":hashlib.sha256(source).hexdigest(),
                        "X-PCBWB-Bundle-SHA256":hashlib.sha256(body).hexdigest() if review_state["valid"] else "0"*64})
                side_page.route(endpoint, review_response)
                side("review").click()
                expect(side("review-status")).to_contain_text("実装基準点監査に対応した")
                assert review_state["posts"] == 0
                review_state["audit"] = True
                side("review").click()
                expect(side("review-status")).to_contain_text("内容が一致しません")
                review_state["valid"] = True
                with side_page.expect_download() as review_download:
                    side("review").click()
                assert review_download.value.suggested_filename == "PCBWB-DETACHED-SIDE-DO-NOT-ORDER.zip"
                with zipfile.ZipFile(review_download.value.path()) as archive:
                    assert json.loads(archive.read("source-project.json")) == model
                expect(side("review-status")).to_contain_text("参考部品表と配置基準点照合")
                expect(side("review-status")).to_contain_text("発注不可")
                side_page.unroute(endpoint, review_response)
                side("file").set_input_files({"name": "side.json", "mimeType": "application/json", "buffer": raw})
                side("load").click()
                expect(side("status")).to_contain_text("設計を表示しました")
                expect(side("undo")).to_be_disabled()
                expect(side("redo")).to_be_disabled()
                expect(p).to_have_attribute("data-layer", "bottom")
                expect(side("waypoints")).to_have_value("")
                expect(side("gesture")).to_have_value("none")
                side("delete-route").click()
                expect(side("pcb").locator("[data-route]")).to_have_count(0)
                side("layer").select_option("all")
                # Hosted candidate transport: never overwrite existing logical/placement data.
                side("autoroute").click()
                expect(side("autoroute-status")).to_contain_text("サービス未接続")
                auto_endpoint = "**/api/detached-four-layer-route"
                auto_state = {"valid": False}
                def auto_response(route):
                    if route.request.method == "GET":
                        route.fulfill(json={"service":"pcbwb-detached-four-layer-route-v1","orderReady":False,"copperLayers":4,"zoneReservation":False})
                        return
                    source = route.request.post_data_buffer
                    assert json.loads(source)["routes"] == []
                    candidate = json.loads(json.dumps(model))
                    if not auto_state["valid"]:
                        candidate["name"] = "unexpected mutation"
                    route.fulfill(json={"format":"pcbwb-detached-four-layer-route-v1",
                                        "sourceSha256":hashlib.sha256(source).hexdigest(),
                                        "project":candidate,"independentDrc":False,"orderReady":False})
                side_page.route(auto_endpoint, auto_response)
                side("autoroute").click()
                expect(side("autoroute-status")).to_contain_text("自動配線不可")
                expect(side("pcb").locator("[data-route]")).to_have_count(0)
                auto_state["valid"] = True
                side("autoroute").click()
                expect(side("autoroute-status")).to_contain_text("独立DRC未実施")
                expect(side("pcb").locator("[data-via]")).to_have_count(1)
                side("undo").click()
                expect(side("pcb").locator("[data-route]")).to_have_count(0)
                side("redo").click()
                expect(side("pcb").locator("[data-via]")).to_have_count(1)
                side("undo").click()
                side_page.unroute(auto_endpoint, auto_response)
                # Reverse direction: a bottom start may transition to top, not bottom.
                side("from").select_option(ref + ":1")
                side("to").select_option("R1:1")
                side("gesture").select_option("via")
                side("via-layer").select_option("bottom")
                side("pcb").click()
                expect(side("status")).to_contain_text("Invalid explicit through-via destination")
                expect(side("waypoints")).to_have_value("")
                side("via-layer").select_option("top")
                side("pcb").click()
                expect(side("waypoints")).to_have_value("0,0,0.6,0.3,top")
                expect(side("pcb").locator('[data-draft="segment"]')).to_have_count(2)
                side("route").click()
                expect(side("pcb").locator("[data-via]")).to_have_count(1)
                side("delete-route").click()
                side("waypoints").fill("0,0,0.6,0.3,bottom")
                side("track-width").fill("0.4")
                side("gesture").select_option("waypoint")
            side_page.close()
            assert saved() == legacy_saved
            assert page.evaluate("(k) => JSON.parse(localStorage.getItem(k)).name", draft_key) == "Second tab winner"
            # Explicit shared v2 draft, no implicit writes; stale cooperating tabs fail closed.
            first = context.new_page()
            second = context.new_page()
            for tab in (first, second):
                tab.on("dialog", lambda dialog: dialog.accept())
                tab.goto(f"http://127.0.0.1:{server.server_port}/detached-side-editor.html")
                expect(tab.locator("#side-controls")).to_be_visible()
                tab.locator("#side-file").set_input_files({"name": "side.json", "mimeType": "application/json", "buffer": raw})
                tab.locator("#side-load").click()
                expect(tab.locator("#side-status")).to_contain_text("設計を表示しました")
            first.locator("#side-name").fill("Shared draft winner")
            first.locator("#side-properties").click()
            assert page.evaluate("(k) => JSON.parse(localStorage.getItem(k)).name", draft_key) == "Second tab winner"
            first.locator("#side-draft-save").click()
            expect(first.locator("#side-draft-status")).to_contain_text("保存済み")
            second.locator("#side-name").fill("Stale loser")
            second.locator("#side-properties").click()
            second.locator("#side-draft-save").click()
            expect(second.locator("#side-draft-status")).to_contain_text("未保存")
            assert page.evaluate("(k) => JSON.parse(localStorage.getItem(k)).name", draft_key) == "Shared draft winner"
            second.locator("#side-draft-restore").click()
            expect(second.locator("#side-name")).to_have_value("Shared draft winner")
            expect(second.locator("#side-undo")).to_be_disabled()
            second.locator("#side-name").fill("Restored revision")
            second.locator("#side-properties").click()
            second.locator("#side-draft-save").click()
            expect(second.locator("#side-draft-status")).to_contain_text("保存済み")
            assert page.evaluate("(k) => JSON.parse(localStorage.getItem(k)).name", draft_key) == "Restored revision"
            assert saved() == legacy_saved
            # Named projects coexist with the shared slot and each other.
            named_key = "pcbwb.native-four-layer.projects.v1"
            assert page.evaluate("(k) => localStorage.getItem(k)", named_key) is None
            first.locator("#side-name").fill("Named A")
            first.locator("#side-properties").click()
            first.locator("#side-named-copy").click()
            expect(first.locator("#side-named-status")).to_contain_text("保存済み")
            a_id = first.locator("#side-named-list").input_value()
            second.locator("#side-file").set_input_files({"name":"zoned.json","mimeType":"application/json","buffer":zone_file})
            second.locator("#side-load").click()
            expect(second.locator("#side-pcb").locator("[data-zone]")).to_have_count(4)
            second.locator("#side-name").fill("Named B")
            second.locator("#side-properties").click()
            second.locator("#side-named-copy").click()
            expect(second.locator("#side-named-status")).to_contain_text("保存済み")
            b_id = second.locator("#side-named-list").input_value()
            assert a_id != b_id
            # Ordinary editor lists both revisions without touching either legacy slot.
            page.locator("#named-directory-refresh").click()
            links = page.locator("#named-directory a")
            expect(links).to_have_count(2)
            expect(links.filter(has_text="Named A")).to_have_attribute("href","detached-side-editor.html#project="+a_id)
            expect(links.filter(has_text="Named B")).to_have_attribute("href","detached-side-editor.html#project="+b_id)
            before_directory = page.evaluate("(k) => localStorage.getItem(k)", named_key)
            with context.expect_page() as opened:
                links.filter(has_text="Named B").click()
            directory_tab = opened.value
            expect(directory_tab.locator("#side-controls")).to_be_visible()
            expect(directory_tab.locator("#side-named-list")).to_have_value(b_id)
            expect(directory_tab.locator("#side-named-update")).to_be_disabled()
            expect(directory_tab.locator("#side-pcb").locator("[data-zone]")).to_have_count(0)
            directory_tab.locator("#side-named-open").click()
            expect(directory_tab.locator("#side-name")).to_have_value("Named B")
            expect(directory_tab.locator("#side-pcb").locator("[data-zone]")).to_have_count(4)
            assert page.evaluate("(k) => localStorage.getItem(k)", named_key) == before_directory
            directory_tab.close()
            missing_tab = context.new_page()
            missing_tab.goto(f"http://127.0.0.1:{server.server_port}/detached-side-editor.html#project=missing")
            expect(missing_tab.locator("#side-controls")).to_be_visible()
            expect(missing_tab.locator("#side-named-status")).to_contain_text("指定された保存版がありません")
            assert missing_tab.locator("#side-named-list").evaluate("(el) => el.selectedIndex") == -1
            missing_tab.locator("#side-named-open").click()
            expect(missing_tab.locator("#side-status")).to_contain_text("拒否")
            expect(missing_tab.locator("#side-named-update")).to_be_disabled()
            missing_tab.close()
            assert saved() == legacy_saved
            assert page.evaluate("(k) => JSON.parse(localStorage.getItem(k)).name", draft_key) == "Restored revision"
            first.locator("#side-named-refresh").click()
            expect(first.locator("#side-named-list option")).to_have_count(2)
            first.locator("#side-named-list").select_option(b_id)
            first.locator("#side-named-open").click()
            expect(first.locator("#side-name")).to_have_value("Named B")
            expect(first.locator("#side-pcb").locator("[data-zone]")).to_have_count(4)
            first.locator("#side-name").fill("Named B winner")
            first.locator("#side-properties").click()
            first.locator("#side-named-update").click()
            expect(first.locator("#side-named-status")).to_contain_text("保存済み")
            second.locator("#side-name").fill("Named stale")
            second.locator("#side-properties").click()
            second.locator("#side-named-update").click()
            expect(second.locator("#side-named-status")).to_contain_text("未保存")
            entries = page.evaluate("(k) => JSON.parse(localStorage.getItem(k)).entries", named_key)
            assert {e["id"]:e["project"]["name"] for e in entries} == {a_id:"Named A",b_id:"Named B winner"}
            assert page.evaluate("(k) => JSON.parse(localStorage.getItem(k)).name", draft_key) == "Restored revision"
            assert saved() == legacy_saved
            second.locator("#side-named-refresh").click()
            second.locator("#side-named-list").select_option(a_id)
            second.locator("#side-named-open").click()
            expect(second.locator("#side-name")).to_have_value("Named A")
            expect(second.locator("#side-undo")).to_be_disabled()
            second.locator("#side-new").click()
            expect(second.locator("#side-named-update")).to_be_disabled()
            # Back up the saved revision (not the unsaved canvas); a stale backup cannot delete.
            first.locator("#side-named-refresh").click()
            first.locator("#side-named-list").select_option(b_id)
            first.locator("#side-named-delete").click()
            expect(first.locator("#side-named-status")).to_contain_text("未削除")
            with first.expect_download() as backup_download:
                first.locator("#side-named-backup").click()
            backup = backup_download.value.path().read_bytes()
            assert json.loads(backup)["name"] == "Named B winner"
            second.locator("#side-named-refresh").click()
            second.locator("#side-named-list").select_option(b_id)
            second.locator("#side-named-open").click()
            second.locator("#side-name").fill("Named B latest")
            second.locator("#side-properties").click()
            second.locator("#side-named-update").click()
            expect(second.locator("#side-named-status")).to_contain_text("保存済み")
            first.locator("#side-named-list").select_option(b_id)
            first.locator("#side-named-delete").click()
            expect(first.locator("#side-named-status")).to_contain_text("未削除")
            first.locator("#side-named-list").select_option(b_id)
            with first.expect_download() as latest_download:
                first.locator("#side-named-backup").click()
            latest = latest_download.value.path().read_bytes()
            assert json.loads(latest)["name"] == "Named B latest"
            first.locator("#side-named-delete").click()
            expect(first.locator("#side-named-status")).to_contain_text("削除済み")
            expect(first.locator("#side-name")).to_have_value("Named B winner")
            expect(first.locator("#side-named-update")).to_be_disabled()
            assert [e["id"] for e in page.evaluate("(k) => JSON.parse(localStorage.getItem(k)).entries", named_key)] == [a_id]
            second.locator("#side-named-update").click()
            expect(second.locator("#side-named-status")).to_contain_text("未保存")
            first.locator("#side-file").set_input_files({"name":"backup.json","mimeType":"application/json","buffer":latest})
            first.locator("#side-load").click()
            expect(first.locator("#side-name")).to_have_value("Named B latest")
            expect(first.locator("#side-pcb").locator("[data-zone]")).to_have_count(4)
            first.locator("#side-named-copy").click()
            expect(first.locator("#side-named-status")).to_contain_text("保存済み")
            entries = page.evaluate("(k) => JSON.parse(localStorage.getItem(k)).entries", named_key)
            assert len(entries) == 2 and b_id not in [e["id"] for e in entries]
            assert next(e["project"] for e in entries if e["id"] != a_id) == json.loads(latest)
            assert page.evaluate("(k) => JSON.parse(localStorage.getItem(k)).name", draft_key) == "Restored revision"
            assert saved() == legacy_saved
            first.close()
            second.close()
            assert not errors, errors
            context.close()
            # Electrical wire split is explicit, and distinct from drawing deletion.
            split_context = browser.new_context(viewport={"width":1440,"height":1000})
            split_page = split_context.new_page()
            split_page.on("pageerror", lambda error: errors.append(str(error)))
            split_page.on("dialog", handle_dialog)
            split_page.goto(f"http://127.0.0.1:{server.server_port}/editor.html")
            expect(split_page.locator("#controls")).to_be_visible()
            for lcsc, ref in [("C17414","R2"),("C14663","C1")]:
                a,b,c = {"ref":"R1","pin":"1"},{"ref":ref,"pin":"1"},{"ref":ref,"pin":"2"}
                source = {"schemaVersion":1,"name":"Split "+ref,"board":{"width":20,"height":15},
                          "components":[{"ref":r,"lcsc":part,"schematic":{"x":x,"y":0,"rotation":0},
                                         "pcb":{"x":x,"y":0,"rotation":0}}
                                        for r,part,x in [("R1","C17414",-4),(ref,lcsc,4)]],
                          "nets":[{"name":"N","pins":[a,b,c],"schematicWires":[
                              {"id":"W1","from":a,"to":b,"waypoints":[{"x":0,"y":3}]},
                              {"id":"W2","from":b,"to":c,"waypoints":[{"x":4,"y":-3}]}]}]}
                split_page.locator("#import").set_input_files({"name":"split.json","mimeType":"application/json",
                                                               "buffer":json.dumps(source).encode()})
                expect(split_page.locator("#project-name")).to_have_value(source["name"])
                wire = split_page.locator('[data-schematic-wire="W1"]')
                expect(wire).to_have_count(1)
                expect(split_page.locator("#schematic-connectivity")).to_contain_text("明示接続完了 1")
                expect(split_page.locator("#schematic-connectivity")).to_contain_text("ピン属性の参考検査")
                before = split_page.evaluate("(k) => JSON.parse(localStorage.getItem(k))", KEY)
                dialog_policy["accept"] = False
                try:
                    wire.press("Shift+Delete")
                finally:
                    dialog_policy["accept"] = True
                assert split_page.evaluate("(k) => JSON.parse(localStorage.getItem(k))", KEY) == before
                dialog_policy["prompt_text"] = "OTHER"
                try:
                    wire.press("Shift+Delete")
                finally:
                    dialog_policy.pop("prompt_text", None)
                expect(wire).to_have_count(0)
                after = split_page.evaluate("(k) => JSON.parse(localStorage.getItem(k))", KEY)
                assert after["components"] == before["components"]
                assert after["nets"] == [{"name":"N","pins":[a]},
                                         {"name":"OTHER","pins":[b,c],"schematicWires":[source["nets"][0]["schematicWires"][1]]}]
                split_page.reload()
                expect(split_page.locator('[data-schematic-wire="W2"]')).to_have_count(1)
                assert split_page.evaluate("(k) => JSON.parse(localStorage.getItem(k))", KEY) == after
                expect(split_page.locator("#schematic-connectivity")).to_contain_text("N: 単独ピン")
                split_page.locator('[data-schematic-wire="W2"]').press("Delete")
                expect(split_page.locator("#schematic-connectivity")).to_contain_text("OTHER: 論理接続のみ (2 グループ)")
            split_context.close()
            assert not errors, errors
            # Fresh browser context: direct ordinary-to-named copy of two generic
            # routed designs, with explicit cancellation and unsupported-artwork refusal.
            copy_context = browser.new_context(viewport={"width":1440,"height":1000})
            ordinary = copy_context.new_page()
            ordinary.on("pageerror", lambda error: errors.append(str(error)))
            ordinary.on("dialog", handle_dialog)
            ordinary.goto(f"http://127.0.0.1:{server.server_port}/editor.html")
            expect(ordinary.locator("#controls")).to_be_visible()
            for lcsc, ref in [("C17414","R2"),("C14663","C1")]:
                source = {"schemaVersion":1,"name":"Direct "+ref,"board":{"width":20,"height":15},
                          "components":[{"ref":r,"lcsc":part,"schematic":{"x":x,"y":0,"rotation":0},
                                         "pcb":{"x":x,"y":0,"rotation":0}}
                                        for r,part,x in [("R1","C17414",-4),(ref,lcsc,4)]],
                          "nets":[{"name":"N","pins":[{"ref":r,"pin":"1"} for r in ["R1",ref]]}],
                          "routes":[{"id":"T1","net":"N","layer":"top","width":.25,
                                     "from":{"ref":"R1","pin":"1"},"to":{"ref":ref,"pin":"1"},
                                     "waypoints":[{"x":-2,"y":0,"via":{"diameter":.8,"drill":.4}},
                                                  {"x":2,"y":0,"via":{"diameter":.8,"drill":.4}}]}]}
                ordinary.locator("#import").set_input_files({"name":"source.json","mimeType":"application/json",
                                                            "buffer":json.dumps(source).encode()})
                expect(ordinary.locator("#project-name")).to_have_value(source["name"])
                original = ordinary.evaluate("(k) => localStorage.getItem(k)", KEY)
                archive_before = ordinary.evaluate("(k) => localStorage.getItem(k)", named_key)
                dialog_policy["accept"] = False
                ordinary.locator("#named-directory-copy").click()
                expect(ordinary.locator("#named-copy-status")).to_contain_text("中止")
                assert ordinary.evaluate("(k) => localStorage.getItem(k)", named_key) == archive_before
                dialog_policy["accept"] = True
                ordinary.locator("#named-directory-copy").click()
                expect(ordinary.locator("#named-copy-status")).to_contain_text("保存済み")
                entries = ordinary.evaluate("(k) => JSON.parse(localStorage.getItem(k)).entries", named_key)
                entry = next(e for e in entries if e["project"]["name"] == source["name"])
                copied = entry["project"]
                assert entry["revision"] == 1 and copied["schemaVersion"] == 2
                assert copied["board"]["copperLayerCount"] == 4
                assert copied["components"] == source["components"] and copied["nets"] == source["nets"]
                assert [w["via"]["toLayer"] for w in copied["routes"][0]["waypoints"]] == ["bottom","top"]
                assert ordinary.evaluate("(k) => localStorage.getItem(k)", KEY) == original
                assert ordinary.evaluate("(k) => localStorage.getItem(k)", draft_key) is None
                expect(ordinary.locator("#named-directory a").filter(has_text=source["name"])).to_have_attribute(
                    "href","detached-side-editor.html#project="+entry["id"])
            assert len(entries) == 2
            source["name"] = "Unsupported artwork"
            source["silkscreen"] = [{"id":"S1","layer":"top","width":.2,"from":{"x":-1,"y":2},"to":{"x":1,"y":2}}]
            ordinary.locator("#import").set_input_files({"name":"artwork.json","mimeType":"application/json",
                                                        "buffer":json.dumps(source).encode()})
            expect(ordinary.locator("#project-name")).to_have_value(source["name"])
            archive_before = ordinary.evaluate("(k) => localStorage.getItem(k)", named_key)
            original = ordinary.evaluate("(k) => localStorage.getItem(k)", KEY)
            ordinary.locator("#named-directory-copy").click()
            expect(ordinary.locator("#named-copy-status")).to_contain_text("シルク")
            assert ordinary.evaluate("(k) => localStorage.getItem(k)", named_key) == archive_before
            assert ordinary.evaluate("(k) => localStorage.getItem(k)", KEY) == original
            assert ordinary.evaluate("(k) => localStorage.getItem(k)", draft_key) is None
            # A blank named project is independent even when ordinary artwork cannot migrate.
            ordinary.locator("#named-new-name").fill("  ")
            ordinary.locator("#named-new-submit").click()
            expect(ordinary.locator("#named-new-status")).to_contain_text("新規作成不可")
            assert ordinary.evaluate("(k) => localStorage.getItem(k)", named_key) == archive_before
            ordinary.locator("#named-new-name").fill("Fresh four-layer")
            ordinary.locator("#named-new-width").fill("32.5")
            ordinary.locator("#named-new-height").fill("24")
            ordinary.locator("#named-new-submit").click()
            expect(ordinary.locator("#named-new-status")).to_contain_text("保存済み")
            entries = ordinary.evaluate("(k) => JSON.parse(localStorage.getItem(k)).entries", named_key)
            fresh = next(e for e in entries if e["project"]["name"] == "Fresh four-layer")
            assert len(entries) == 3 and fresh["revision"] == 1
            assert fresh["project"]["board"] == {"width":32.5,"height":24,"copperLayerCount":4}
            assert fresh["project"]["components"] == [] and fresh["project"]["nets"] == []
            assert ordinary.evaluate("(k) => localStorage.getItem(k)", KEY) == original
            assert ordinary.evaluate("(k) => localStorage.getItem(k)", draft_key) is None
            assert [e for e in entries if e["id"] != fresh["id"]] == json.loads(archive_before)["entries"]
            with copy_context.expect_page() as opened:
                ordinary.locator("#named-directory a").filter(has_text="Fresh four-layer").click()
            fresh_tab = opened.value
            expect(fresh_tab.locator("#side-controls")).to_be_visible()
            expect(fresh_tab.locator("#side-named-list")).to_have_value(fresh["id"])
            fresh_tab.locator("#side-named-open").click()
            expect(fresh_tab.locator("#side-name")).to_have_value("Fresh four-layer")
            expect(fresh_tab.locator("#side-pcb").locator("[data-ref]")).to_have_count(0)
            fresh_tab.close()
            copy_context.close()
            assert not errors, errors
            # Common schema-4 working copy: frozen asymmetric RR/RC evidence.
            common_side_context = browser.new_context(accept_downloads=True)
            common_side_page = common_side_context.new_page()
            common_side_page.on("pageerror", lambda error: errors.append(str(error)))
            common_side_page.on("dialog", handle_dialog)
            common_side_page.goto(f"http://127.0.0.1:{server.server_port}/editor.html")
            expect(common_side_page.locator("#controls")).to_be_visible()
            common_side_page.locator("#common-side-panel > summary").click()
            cs = lambda name: common_side_page.locator("#common-side-" + name)
            original_storage = common_side_page.evaluate("(k)=>localStorage.getItem(k)", KEY)
            for code, ref in [("C17414","R2"),("C14663","C1")]:
                doc = common_side_page.evaluate("""async ([code,ref])=>{
                  const {enableIndependentRegisteredDraftBatch}=await import('./draft-workspace.js');
                  const catalog=await (await fetch('catalog.json')).json();
                  const pin=(ref,pin)=>({ref,pin});
                  const p={schemaVersion:1,name:'Synthetic common '+ref,board:{width:40,height:30},
                    components:[['R1','C17414',-7],[ref,code,7]].map(([ref,lcsc,x])=>({ref,lcsc,
                      schematic:{x,y:0,rotation:0},pcb:{x,y:0,rotation:0}})),
                    nets:[{name:'SIGNAL',pins:[pin('R1','1'),pin(ref,'2')]}],routes:[]};
                  const refs=[...new Set(['C17414',code])].map(lcsc=>{
                    const part=catalog.parts.find(p=>p.lcsc===lcsc);
                    return {format:'pcbwb-exact-footprint-reference',version:1,units:'mm',lcsc,
                      manufacturerPart:part.manufacturerPart,package:part.package,
                      source:'https://example.invalid/smd',drawing:'Synthetic fixture',datum:'Top view',
                      pads:[{pin:'1',x:-1,y:.25,width:1,height:1,shape:'rect',rotation:0},
                            {pin:'2',x:1,y:-.5,width:1,height:1,shape:'rect',rotation:0}]};
                  });
                  return {format:'pcbwb-persistent-mixed-review',version:1,
                    evidence:enableIndependentRegisteredDraftBatch(catalog,p,[],refs),
                    project:{...p,schemaVersion:4,board:{...p.board,copperLayerCount:4}}};
                }""", [code,ref])
                cs("load").set_input_files({"name":"common.json","mimeType":"application/json","buffer":json.dumps(doc).encode()})
                expect(cs("status")).to_contain_text("参考設計")
                expect(cs("plots")).to_be_disabled()
                expect(cs("assembly-template")).to_be_disabled()
                expect(cs("assembly-submit")).to_be_disabled()
                expect(cs("preview").locator('[data-side-pad][data-layer="top"]')).to_have_count(4)
                # Atomic board settings: resize, reject out-of-board pads, restore.
                cs("project-name").fill("Resized " + ref)
                cs("board-width").fill("48")
                cs("board-height").fill("36")
                cs("board-settings").click()
                expect(cs("preview")).to_have_attribute("viewBox", "-25 -19 50 38")
                expect(cs("preview").locator('[data-side-pad]')).to_have_count(4)
                cs("board-width").fill("4")
                cs("board-settings").click()
                expect(cs("status")).to_contain_text("変更拒否")
                expect(cs("preview")).to_have_attribute("viewBox", "-25 -19 50 38")
                with common_side_page.expect_download() as resized_download:
                    cs("save").click()
                resized_doc = json.loads(Path(resized_download.value.path()).read_text())
                assert resized_doc["project"]["name"] == "Resized " + ref
                assert resized_doc["project"]["board"] == {"width":48,"height":36,"copperLayerCount":4}
                assert resized_doc["project"]["components"] == doc["project"]["components"]
                assert resized_doc["evidence"] == doc["evidence"]
                cs("project-name").fill(doc["project"]["name"])
                cs("board-width").fill("40")
                cs("board-height").fill("30")
                cs("board-settings").click()
                expect(cs("preview")).to_have_attribute("viewBox", "-21 -16 42 32")
                # Rename, explicitly merge, and delete through real browser controls.
                cs("net-name").select_option("SIGNAL")
                cs("net-new-name").fill("INPUT")
                cs("net-rename").click()
                expect(cs("preview").locator('[data-side-ratline="INPUT"]')).to_have_count(1)
                cs("net-name").select_option("INPUT")
                cs("net-new-name").fill("SIGNAL")
                cs("net-rename").click()
                net_pin = lambda r,p: json.dumps({"ref":r,"pin":p},separators=(",",":"))
                def add_second_net():
                    cs("net-from").select_option(net_pin("R1","2"))
                    cs("net-to").select_option(net_pin(ref,"1"))
                    cs("net-connect").click()
                    expect(cs("net-name").locator("option")).to_have_count(2)
                    cs("net-name").select_option(index=1)
                    cs("net-new-name").fill("RETURN")
                    cs("net-rename").click()
                    expect(cs("preview").locator('[data-side-ratline="RETURN"]')).to_have_count(1)
                add_second_net()
                cs("net-name").select_option("RETURN")
                cs("net-remove").click()
                expect(cs("net-name").locator("option")).to_have_count(1)
                add_second_net()
                cs("net-name").select_option("RETURN")
                cs("net-target").select_option("SIGNAL")
                cs("net-merge").click()
                expect(cs("net-name").locator("option")).to_have_count(1)
                expect(cs("preview").locator('[data-side-ratline="SIGNAL"]')).to_have_count(3)
                for r,p in [("R1","2"),(ref,"1")]:
                    cs("net-from").select_option(net_pin(r,p))
                    cs("net-disconnect").click()
                expect(cs("preview").locator('[data-side-ratline="SIGNAL"]')).to_have_count(1)
                cs("new-part").select_option("C17414")
                cs("new-x").fill("0")
                cs("new-y").fill("8")
                cs("new-face").select_option("bottom")
                cs("add-part").click()
                added_ref = "R3" if ref == "R2" else "R2"
                expect(cs("preview").locator('[data-side-ref="'+added_ref+'"][data-layer="bottom"]')).to_have_count(2)
                pin_value = lambda r,p: json.dumps({"ref":r,"pin":p},separators=(",",":"))
                schematic = cs("schematic")
                symbol = schematic.locator('[data-ref="'+added_ref+'"]')
                symbol.focus()
                symbol.press("ArrowUp")
                symbol = schematic.locator('[data-ref="'+added_ref+'"]')
                symbol.press("r")
                # Same shared graphics as the ordinary schematic: select pins by actual SVG click.
                schematic.locator('[data-ref="'+added_ref+'"] [data-pin="1"]').click()
                schematic.locator('[data-ref="R1"] [data-pin="1"]').click()
                expect(schematic.locator("[data-schematic-wire]")).to_have_count(1)
                cs("net-from").select_option(pin_value(added_ref,"1"))
                expect(cs("preview").locator('[data-side-ratline="SIGNAL"]')).to_have_count(2)
                cs("ref").select_option(added_ref)
                cs("remove-part").click()
                expect(cs("status")).to_contain_text("変更拒否")
                cs("net-disconnect").click()
                expect(schematic.locator("[data-schematic-wire]")).to_have_count(0)
                expect(cs("preview").locator('[data-side-ratline="SIGNAL"]')).to_have_count(1)
                cs("remove-part").click()
                expect(cs("preview").locator('[data-side-ref="'+added_ref+'"]')).to_have_count(0)
                cs("ref").select_option(ref)
                cs("angle").select_option("90")
                cs("face").select_option("bottom")
                cs("place").click()
                expect(cs("preview").locator('[data-side-pad][data-layer="bottom"]')).to_have_count(2)
                cs("view").select_option("bottom")
                expect(cs("preview").locator('[data-side-pad]')).to_have_count(2)
                cs("view").select_option("all")
                cs("drag").check()
                def drag_side(dx, dy, cancel=False, target_ref=None):
                    pad = cs("preview").locator('[data-side-ref="'+(target_ref or ref)+'"][data-side-pad]').first
                    pad.scroll_into_view_if_needed()
                    box = pad.bounding_box()
                    assert box is not None
                    start_x, start_y = box["x"]+box["width"]/2, box["y"]+box["height"]/2
                    delta = cs("preview").evaluate("""(svg,[dx,dy])=>{
                      const m=svg.getScreenCTM();
                      return [m.a*dx-m.c*dy,m.b*dx-m.d*dy];
                    }""", [dx,dy])
                    mouse = common_side_page.mouse
                    mouse.move(start_x,start_y)
                    mouse.down()
                    mouse.move(start_x+delta[0],start_y+delta[1],steps=5)
                    if cancel:
                        expect(cs("preview").locator("[data-side-drag-preview]")).to_have_count(1)
                        if target_ref == "J1":
                            expect(cs("preview").locator("[data-side-drag-preview] circle")).to_have_count(4)
                            expect(cs("preview").locator("[data-side-plated-hole]")).to_have_count(2)
                        common_side_page.keyboard.press("Escape")
                    mouse.up()
                    expect(cs("preview").locator("[data-side-drag-preview]")).to_have_count(0)
                drag_side(2,-1)
                expect(cs("x")).to_have_value("9")
                expect(cs("y")).to_have_value("-1")
                expect(cs("face")).to_have_value("bottom")
                expect(cs("angle")).to_have_value("90")
                drag_side(2,1,cancel=True)
                expect(cs("x")).to_have_value("9")
                expect(cs("y")).to_have_value("-1")
                drag_side(12,0)
                expect(cs("status")).to_contain_text("変更拒否")
                expect(cs("x")).to_have_value("9")
                drag_side(-2,1)
                expect(cs("x")).to_have_value("7")
                expect(cs("y")).to_have_value("0")
                cs("drag").uncheck()
                cs("from").select_option(json.dumps({"ref":"R1","pin":"1"},separators=(",",":")))
                cs("to").select_option(json.dumps({"ref":ref,"pin":"2"},separators=(",",":")))
                cs("add").click()
                expect(cs("status")).to_contain_text("変更拒否")
                # Actual SVG clicks, ephemeral draft, wrong-net and wrong-layer rejection,
                # cancellation and through-via route on both frozen RR/RC coupons.
                cs("sketch").check()
                def click_pad(r, pin):
                    cs("preview").locator('[data-side-pad="'+r+':'+pin+'"]').click()
                def click_xy(x,y):
                    svg = cs("preview")
                    svg.scroll_into_view_if_needed()
                    px,py = svg.evaluate("""(svg,[x,y])=>{
                      const p=new DOMPoint(x,-y).matrixTransform(svg.getScreenCTM());
                      return [p.x,p.y];
                    }""",[x,y])
                    common_side_page.mouse.click(px,py)
                click_pad("R1","1")
                expect(cs("preview").locator("[data-side-sketch-preview]")).to_have_count(1)
                click_pad(ref,"1")
                expect(cs("sketch-status")).to_contain_text("仮配線拒否")
                click_pad(ref,"2")
                expect(cs("sketch-status")).to_contain_text("ビア")
                expect(cs("preview").locator("[data-side-segment]")).to_have_count(0)
                click_xy(-2,3)
                expect(cs("sketch-status")).to_contain_text("中継点 1")
                cs("sketch-back").click()
                expect(cs("sketch-status")).to_contain_text("中継点 0")
                common_side_page.keyboard.press("Escape")
                expect(cs("preview").locator("[data-side-sketch-preview]")).to_have_count(0)
                click_pad("R1","1")
                cs("sketch-via").check()
                cs("sketch-layer").select_option("top")
                click_xy(0,3)
                expect(cs("sketch-status")).to_contain_text("仮配線拒否")
                cs("sketch-layer").select_option("bottom")
                click_xy(0,3)
                expect(cs("sketch-status")).to_contain_text("bottom")
                expect(cs("preview").locator("[data-side-via]")).to_have_count(0)
                expect(cs("plots")).to_be_disabled()
                click_pad(ref,"2")
                expect(cs("sketch-status")).to_contain_text("配線を確定")
                expect(cs("preview").locator("[data-side-sketch-preview]")).to_have_count(0)
                cs("sketch").uncheck()
                expect(cs("preview").locator('[data-side-segment][data-layer="top"]')).to_have_count(1)
                expect(cs("preview").locator('[data-side-segment][data-layer="bottom"]')).to_have_count(1)
                expect(cs("preview").locator('[data-side-via]')).to_have_count(1)
                expect(cs("plots")).to_be_enabled()
                cs("drag").check()
                drag_side(2,1)
                expect(cs("status")).to_contain_text("変更拒否")
                expect(cs("x")).to_have_value("7")
                expect(cs("y")).to_have_value("0")
                expect(cs("preview").locator('[data-side-via]')).to_have_count(1)
                cs("drag").uncheck()
                plot_methods = []
                def bad_plot_service(route):
                    plot_methods.append(route.request.method)
                    route.fulfill(status=200, content_type="application/json", body='{"service":"wrong"}')
                common_side_page.route("**/api/common-side-model-plots", bad_plot_service)
                cs("plots").click()
                expect(cs("plots-status")).to_contain_text("取得不可")
                assert plot_methods == ["GET"], plot_methods
                common_side_page.unroute("**/api/common-side-model-plots", bad_plot_service)
                assembly_methods = []
                def template_service(route):
                    import hashlib
                    import io
                    import zipfile
                    assembly_methods.append(route.request.method)
                    if route.request.method == "GET":
                        route.fulfill(json={"service":"pcbwb-common-side-assembly-preview-v1",
                            "orderReady":False,"assemblyVerified":False,"copperLayers":4,
                            "localEvidenceOptIn":True,"templateRequired":True})
                        return
                    raw = route.request.post_data_buffer
                    req = json.loads(raw)
                    assert req["corrections"] is None
                    rows = [{"ref":c["ref"],"lcsc":c["lcsc"],"manufacturerPart":"Synthetic",
                        "package":"0805","side":"Bottom" if c["pcb"].get("side")=="bottom" else "Top",
                        **dict.fromkeys(("offsetXmm","offsetYmm","angleOffsetDeg","datumSource","orientationSource"))}
                        for c in req["document"]["project"]["components"]]
                    template = {"format":"pcbwb-hosted-common-side-correction-input","version":1,
                        "orderReady":False,"localEvidence":req["localEvidence"],"inputDocumentSha256":"a"*64,
                        "commonDocumentSha256":"b"*64,"footprintsSha256":"c"*64,"placements":rows}
                    output = io.BytesIO()
                    with zipfile.ZipFile(output,"w",zipfile.ZIP_DEFLATED) as z:
                        z.writestr("source-request.json",raw)
                        z.writestr("corrections-template.json",json.dumps(template))
                    body = output.getvalue()
                    route.fulfill(status=200,content_type="application/zip",body=body,headers={
                        "X-PCBWB-Source-SHA256":hashlib.sha256(raw).hexdigest(),
                        "X-PCBWB-Bundle-SHA256":hashlib.sha256(body).hexdigest()})
                common_side_page.route("**/api/common-side-assembly-preview",template_service)
                cs("assembly-template").click()
                expect(cs("assembly-status")).to_contain_text("2 部品")
                expect(cs("assembly-fields").locator("input")).to_have_count(10)
                expect(cs("assembly-fields").locator("input").first).to_have_value("")
                expect(cs("assembly-submit")).to_be_enabled()
                cs("assembly-submit").click()
                expect(cs("assembly-status")).to_contain_text("全て入力")
                assert assembly_methods == ["GET","POST"], assembly_methods
                expect(cs("assembly-combined")).to_be_enabled()
                cs("assembly-combined").click()
                expect(cs("assembly-status")).to_contain_text("全て入力")
                combined_methods = []
                def bad_combined_service(route):
                    combined_methods.append(route.request.method)
                    route.fulfill(json={"service":"pcbwb-common-side-assembly-preview-v1",
                        "orderReady":False,"assemblyVerified":False,"copperLayers":4,
                        "localEvidenceOptIn":True,"templateRequired":True})
                common_side_page.route("**/api/common-side-combined-review",bad_combined_service)
                for i in range(10):
                    cs("assembly-fields").locator("input").nth(i).fill("0" if i%5<3 else "Synthetic evidence")
                cs("assembly-combined").click()
                expect(cs("assembly-status")).to_contain_text("取得不可")
                assert combined_methods == ["GET"], combined_methods
                common_side_page.unroute("**/api/common-side-combined-review",bad_combined_service)
                common_side_page.unroute("**/api/common-side-assembly-preview",template_service)
                cs("face").select_option("top")
                cs("place").click()
                expect(cs("status")).to_contain_text("変更拒否")
                expect(cs("preview").locator('[data-side-pad][data-layer="bottom"]')).to_have_count(2)
                cs("route").select_option("T1")
                cs("width").fill("0.3")
                cs("update").click()
                expect(cs("assembly-fields").locator("input")).to_have_count(0)
                expect(cs("assembly-submit")).to_be_disabled()
                expect(cs("assembly-combined")).to_be_disabled()
                with common_side_page.expect_download() as output:
                    cs("save").click()
                saved_side = json.loads(Path(output.value.path()).read_text())
                assert saved_side["evidence"] == doc["evidence"]
                assert saved_side["project"]["nets"] == doc["project"]["nets"]
                assert saved_side["project"]["components"][1]["schematic"] == doc["project"]["components"][1]["schematic"]
                assert saved_side["project"]["components"][1]["pcb"]["side"] == "bottom"
                assert saved_side["project"]["routes"][0]["width"] == .3
                with common_side_page.expect_download() as output:
                    cs("board").click()
                assert '(layer "B.Cu")' in Path(output.value.path()).read_text()
                cs("load").set_input_files({"name":"reload.json","mimeType":"application/json","buffer":json.dumps(saved_side).encode()})
                expect(cs("preview").locator('[data-side-via]')).to_have_count(1)
                cs("route").select_option("T1")
                cs("remove").click()
                expect(cs("preview").locator('[data-side-via]')).to_have_count(0)
                # Route from the bottom endpoint through an internal layer back to top.
                cs("sketch").check()
                click_pad(ref,"2")
                cs("sketch-via").check()
                cs("sketch-layer").select_option("inner1")
                click_xy(2,3)
                cs("sketch-via").check()
                cs("sketch-layer").select_option("top")
                click_xy(-2,3)
                click_pad("R1","1")
                expect(cs("sketch-status")).to_contain_text("配線を確定")
                for layer in ["top","inner1","bottom"]:
                    expect(cs("preview").locator('[data-side-segment][data-layer="'+layer+'"]')).to_have_count(1)
                expect(cs("preview").locator("[data-side-via]")).to_have_count(2)
                cs("sketch").uncheck()
                cs("route").select_option("T1")
                cs("remove").click()
                expect(cs("preview").locator("[data-side-via]")).to_have_count(0)
                assert common_side_page.evaluate("(k)=>localStorage.getItem(k)", KEY) == original_storage
            # Explicit mixed physical editing; single-mount plots are review-only.
            for code, ref, inner in [("C17414","R1","inner1"),("C14663","C1","inner2")]:
                mixed = common_side_page.evaluate("""async ([code,ref,inner])=>{
                  const {enableIndependentRegisteredDraftBatch}=await import('./draft-workspace.js');
                  const catalog=await (await fetch('catalog.json')).json();
                  const pin=(ref,pin)=>({ref,pin});
                  const part=catalog.parts.find(p=>p.lcsc===code);
                  const p={schemaVersion:1,name:'Mixed physical '+ref,board:{width:40,height:30},
                    components:[['J1','C158012',-7],[ref,code,7]].map(([ref,lcsc,x])=>({ref,lcsc,
                      schematic:{x,y:0,rotation:0},pcb:{x,y:0,rotation:0}})),
                    nets:[{name:'SIGNAL',pins:[pin('J1','1'),pin(ref,'1')]}],routes:[]};
                  const reference={format:'pcbwb-exact-footprint-reference',version:1,units:'mm',lcsc:code,
                    manufacturerPart:part.manufacturerPart,package:part.package,
                    source:'https://example.invalid/smd',drawing:'Synthetic fixture',datum:'Top view',
                    pads:[{pin:'1',x:0,y:-1.27,width:1,height:.8,shape:'rect',rotation:0},
                          {pin:'2',x:0,y:1.27,width:1,height:.8,shape:'rect',rotation:0}]};
                  const evidence=enableIndependentRegisteredDraftBatch(catalog,p,[],[reference]);
                  p.components[1].pcb.side='bottom';
                  p.routes=[{id:'T1',net:'SIGNAL',from:pin('J1','1'),to:pin(ref,'1'),layer:inner,width:.25,
                    waypoints:[{x:0,y:-1.27,via:{diameter:.7,drill:.3,toLayer:'bottom'}}]}];
                  return {format:'pcbwb-persistent-mixed-review',version:1,evidence,
                    project:{...p,schemaVersion:4,board:{...p.board,copperLayerCount:4}}};
                }""",[code,ref,inner])
                # A single mounting technology must not force a dummy component.
                # Both single-mount variants can request geometry, parts and individual corrections.
                cs("mixed-load").check()
                for plated in (False, True):
                    single = json.loads(json.dumps(mixed))
                    first = single["project"]["components"][0 if plated else 1]
                    second = json.loads(json.dumps(first))
                    second["ref"] = "J2" if plated else ref[0] + "3"
                    first["pcb"]["x"] = -7
                    second["pcb"]["x"] = 7
                    first["schematic"]["x"] = -7
                    second["schematic"]["x"] = 7
                    endpoints = [{"ref": c["ref"], "pin": "1"} for c in (first, second)]
                    single["project"]["components"] = [first, second]
                    single["project"]["nets"] = [{"name": "SIGNAL", "pins": endpoints}]
                    single["project"]["routes"] = []
                    cs("load").set_input_files({"name":"single.json","mimeType":"application/json","buffer":json.dumps(single).encode()})
                    expect(cs("status")).to_contain_text("単一実装")
                    expect(cs("add")).to_be_enabled()
                    expect(cs("sketch")).to_be_enabled()
                    cs("view").select_option("all")
                    cs("from").select_option(json.dumps(endpoints[0],separators=(",",":")))
                    cs("to").select_option(json.dumps(endpoints[1],separators=(",",":")))
                    cs("start-layer").select_option(inner if plated else "bottom")
                    for control in ("plots","auto-review","parts-plots","assembly-template","fill-run"):
                        expect(cs(control)).to_be_disabled()
                    cs("waypoints").fill("[]")
                    cs("add").click()
                    expect(cs("preview").locator("[data-side-segment]")).to_have_count(1)
                    for control in ("plots","auto-review","parts-plots"):
                        expect(cs(control)).to_be_enabled()
                    expect(cs("auto-review-status")).to_contain_text("部品表/配置基準点付き")
                    expect(cs("parts-plots")).to_contain_text("単一実装4層")
                    expect(cs("plots")).to_contain_text("単一実装4層")
                    expect(cs("auto-review-status")).to_contain_text("単一実装4層")
                    for control in ("board","assembly-submit","assembly-combined","fill-run"):
                        expect(cs(control)).to_be_disabled()
                    expect(cs("assembly-template")).to_be_enabled()
                    with common_side_page.expect_download() as single_output:
                        cs("save").click()
                    routed = json.loads(Path(single_output.value.path()).read_text())
                    assert len(routed["project"]["routes"]) == 1
                    cs("load").set_input_files(single_output.value.path())
                    expect(cs("preview").locator("[data-side-segment]")).to_have_count(1)
                    expect(cs("plots")).to_be_enabled()
                    expect(cs("auto-review")).to_be_enabled()
                    expect(cs("parts-plots")).to_be_enabled()
                    expect(cs("assembly-template")).to_be_enabled()
                    expect(cs("assembly-submit")).to_be_disabled()
                    if not plated:
                        # Exact SMD-only inner-layer escape without a dummy THT.
                        cs("route").select_option("T1")
                        escape = [{"x":-2,"y":0,"via":{"diameter":.7,"drill":.3,"toLayer":inner}},
                                  {"x":2,"y":0,"via":{"diameter":.7,"drill":.3,"toLayer":"bottom"}}]
                        cs("waypoints").fill(json.dumps(escape))
                        cs("update").click()
                        expect(cs("preview").locator('[data-side-segment][data-layer="'+inner+'"]')).to_have_count(1)
                        expect(cs("preview").locator('[data-side-segment][data-layer="bottom"]')).to_have_count(2)
                        expect(cs("preview").locator("[data-side-via]")).to_have_count(2)
                        expect(cs("plots")).to_be_enabled()
                        expect(cs("auto-review")).to_be_enabled()
                        expect(cs("parts-plots")).to_be_enabled()
                        expect(cs("board")).to_be_disabled()
                        expect(cs("assembly-template")).to_be_enabled()
                        with common_side_page.expect_download() as escape_output:
                            cs("save").click()
                        escaped = json.loads(Path(escape_output.value.path()).read_text())
                        assert escaped["project"]["routes"][0]["waypoints"] == escape
                        assert escaped["project"]["components"] == routed["project"]["components"]
                    cs("route").select_option("T1")
                    cs("remove").click()
                    expect(cs("preview").locator("[data-side-ratline]")).to_have_count(1)
                    for control in ("plots","auto-review","parts-plots","assembly-template"):
                        expect(cs(control)).to_be_disabled()
                cs("load").set_input_files({"name":"mixed.json","mimeType":"application/json","buffer":json.dumps(mixed).encode()})
                expect(cs("status")).to_contain_text("混在編集")
                expect(cs("preview").locator('[data-side-pad][data-layer="all"]')).to_have_count(2)
                expect(cs("preview").locator('[data-side-plated-hole]')).to_have_count(2)
                expect(cs("preview").locator('[data-side-pad][data-layer="bottom"]')).to_have_count(2)
                expect(cs("plots")).to_be_enabled()
                # The mixed editor reuses the existing atomic placement gesture.
                # Routed endpoints must reject movement, even with drag enabled.
                expect(cs("drag")).to_be_enabled()
                cs("drag").check()
                drag_side(2, 1, target_ref="J1")
                expect(cs("status")).to_contain_text("変更拒否")
                expect(cs("x")).to_have_value("-7")
                drag_side(2, 1)
                expect(cs("status")).to_contain_text("変更拒否")
                expect(cs("x")).to_have_value("7")
                cs("preview").press("ArrowLeft")
                expect(cs("status")).to_contain_text("変更拒否")
                expect(cs("x")).to_have_value("7")
                cs("route").select_option("T1")
                cs("remove").click()
                cs("drag").check()
                cs("view").select_option(inner)
                drag_side(2, 1, cancel=True, target_ref="J1")
                expect(cs("x")).to_have_value("-7")
                expect(cs("y")).to_have_value("0")
                drag_side(2, 1, target_ref="J1")
                expect(cs("x")).to_have_value("-5")
                expect(cs("y")).to_have_value("1")
                expect(cs("face")).to_have_value("top")
                cs("preview").press("ArrowRight")
                expect(cs("x")).to_have_value("-4.75")
                cs("preview").press("ArrowUp")
                expect(cs("y")).to_have_value("1.25")
                cs("view").select_option("bottom")
                drag_side(-2, -1)
                expect(cs("x")).to_have_value("5")
                expect(cs("y")).to_have_value("-1")
                expect(cs("face")).to_have_value("bottom")
                drag_side(16, 0)
                expect(cs("status")).to_contain_text("変更拒否")
                expect(cs("x")).to_have_value("5")
                cs("preview").press("ArrowLeft")
                expect(cs("x")).to_have_value("4.75")
                cs("preview").press("ArrowDown")
                expect(cs("y")).to_have_value("-1.25")
                expect(cs("face")).to_have_value("bottom")
                cs("drag").uncheck()
                cs("preview").press("ArrowRight")
                expect(cs("x")).to_have_value("4.75")
                cs("view").select_option("all")
                with common_side_page.expect_download() as moved:
                    cs("save").click()
                moved_doc = json.loads(Path(moved.value.path()).read_text())
                expected = json.loads(json.dumps(mixed))
                expected["project"]["routes"] = []
                expected["project"]["components"][0]["pcb"].update(x=-4.75,y=1.25,side="top")
                expected["project"]["components"][1]["pcb"].update(x=4.75,y=-1.25)
                assert moved_doc == expected, (moved_doc, expected)
                # Advisory setting is independent of the saved model and includes
                # unassigned same-component pins on the bottom side.
                cs("clearance").fill("5")
                cs("clearance").press("Tab")
                expect(cs("pad-clearances")).not_to_contain_text("0 件")
                expect(cs("preview").locator('[data-side-ref="'+ref+'"][data-side-pad-clearance]').first).to_be_visible()
                cs("clearance").fill("0")
                cs("clearance").press("Tab")
                expect(cs("pad-clearances")).to_contain_text("無効")
                expect(cs("preview").locator("[data-side-pad-clearance]")).to_have_count(0)
                cs("clearance").fill("0.2")
                cs("clearance").press("Tab")
                with common_side_page.expect_download() as unchanged:
                    cs("save").click()
                assert json.loads(Path(unchanged.value.path()).read_text()) == expected
                # Move the bottom SMD pad onto the plated pad using actual
                # projected centers; advisory must not mutate or reject the draft.
                expect(cs("pad-contacts")).to_contain_text("0 件")
                jpad = cs("preview").locator('[data-side-pad][data-side-ref="J1"]').first
                spad = cs("preview").locator('[data-side-pad][data-side-ref="'+ref+'"]').first
                jx, jy = float(jpad.get_attribute("cx")), float(jpad.get_attribute("cy"))
                sx = float(spad.get_attribute("x")) + float(spad.get_attribute("width"))/2
                sy = float(spad.get_attribute("y")) + float(spad.get_attribute("height"))/2
                cs("ref").select_option(ref)
                cs("x").fill(str(round(4.75+jx-sx,6)))
                cs("y").fill(str(round(-1.25-jy+sy,6)))
                cs("place").click()
                expect(cs("preview").locator('[data-side-ref="J1"][data-side-pad-contact]').first).to_be_visible()
                expect(cs("preview").locator('[data-side-ref="'+ref+'"][data-side-pad-contact]').first).to_be_visible()
                expect(cs("pad-contacts")).not_to_contain_text("0 件")
                cs("view").select_option(inner)
                expect(cs("preview").locator('[data-side-ref="J1"][data-side-pad-contact]').first).to_be_visible()
                cs("view").select_option("all")
                cs("x").fill("4.75")
                cs("y").fill("-1.25")
                cs("place").click()
                expect(cs("pad-contacts")).to_contain_text("0 件")
                expect(cs("preview").locator("[data-side-pad-contact]")).to_have_count(0)
                # Reload the original routed coupon for the existing HTTP tests.
                cs("load").set_input_files({"name":"mixed.json","mimeType":"application/json","buffer":json.dumps(mixed).encode()})
                expect(cs("plots")).to_be_enabled()
                with common_side_page.expect_download() as output:
                    cs("save").click()
                mixed_snapshot = json.loads(Path(output.value.path()).read_text())
                # Adjacent unassigned connector pin is within 5 mm of its
                # routed neighbor on both synthetic mixed coupon families.
                cs("clearance").fill("5")
                cs("clearance").press("Tab")
                expect(cs("route-clearances")).not_to_contain_text("候補: 0 件")
                expect(cs("copper-clearances")).to_contain_text("間隔候補: 0 件（層別）")
                expect(cs("preview").locator("[data-side-segment][data-side-route-clearance]").first).to_have_attribute("stroke", "#ffb347")
                expect(cs("preview").locator('[data-side-ref="J1"][data-side-route-clearance]').first).to_be_visible()
                cs("clearance").fill("0")
                cs("clearance").press("Tab")
                expect(cs("route-clearances")).to_contain_text("無効")
                expect(cs("preview").locator("[data-side-route-clearance]")).to_have_count(0)
                expect(cs("copper-clearances")).to_contain_text("無効")
                expect(cs("preview").locator("[data-side-copper-clearance]")).to_have_count(0)
                cs("clearance").fill("0.2")
                cs("clearance").press("Tab")
                with common_side_page.expect_download() as advisory_save:
                    cs("save").click()
                assert json.loads(Path(advisory_save.value.path()).read_text()) == mixed_snapshot
                mixed_methods = []
                def mixed_service(route):
                    mixed_methods.append(route.request.method)
                    if route.request.method == "GET":
                        route.fulfill(json={"service":"pcbwb-common-mixed-four-layer-plots-v1",
                            "orderReady":False,"assemblyVerified":False,"copperLayers":4,
                            "gerberLayers":9,"localEvidenceOptIn":False})
                    else:
                        payload = route.request.post_data_json
                        assert payload == {"document":mixed_snapshot,"localEvidence":False}
                        route.fulfill(status=400, body="test rejection")
                common_side_page.route("**/api/common-mixed-four-layer-plots", mixed_service)
                cs("plots").click()
                expect(cs("plots-status")).to_contain_text("取得不可")
                assert mixed_methods == ["GET","POST"], mixed_methods
                common_side_page.unroute("**/api/common-mixed-four-layer-plots", mixed_service)

                expect(cs("parts-plots")).to_be_enabled()
                parts_methods = []
                def mixed_parts_service(route):
                    parts_methods.append(route.request.method)
                    if route.request.method == "GET":
                        route.fulfill(json={"service":"pcbwb-common-mixed-four-layer-parts-review-v1",
                            "orderReady":False,"assemblyVerified":False,"copperLayers":4,
                            "gerberLayers":9,"localEvidenceOptIn":False,"partsReview":True,"manifestFiles":18})
                    else:
                        assert route.request.post_data_json == {"document":mixed_snapshot,"localEvidence":False}
                        route.fulfill(status=400, body="test rejection")
                common_side_page.route("**/api/common-mixed-four-layer-parts-review", mixed_parts_service)
                cs("parts-plots").click()
                expect(cs("plots-status")).to_contain_text("取得不可")
                assert parts_methods == ["GET","POST"], parts_methods
                common_side_page.unroute("**/api/common-mixed-four-layer-parts-review", mixed_parts_service)

                # Hold the actual browser fetch pending until its AbortSignal fires.
                # No server or ZIP is simulated as a successful result.
                common_side_page.evaluate("""()=>{
                  const original=window.fetch;
                  window.mixedAbortEvents=[];
                  window.restoreMixedFetch=()=>{window.fetch=original;};
                  window.fetch=(url,opts)=>{
                    if(!String(url).endsWith('/api/common-mixed-four-layer-plots'))
                      return original(url,opts);
                    const method=opts?.method??'GET';
                    window.mixedAbortEvents.push(method);
                    if(method==='GET')return Promise.resolve(new Response(JSON.stringify({
                      service:'pcbwb-common-mixed-four-layer-plots-v1',orderReady:false,
                      assemblyVerified:false,copperLayers:4,gerberLayers:9,localEvidenceOptIn:false
                    }),{headers:{'Content-Type':'application/json'}}));
                    return new Promise((resolve,reject)=>{
                      const abort=()=>{window.mixedAbortEvents.push('aborted');reject(opts.signal.reason);};
                      if(opts.signal.aborted)abort();
                      else opts.signal.addEventListener('abort',abort,{once:true});
                    });
                  };
                }""")
                cs("plots").click()
                common_side_page.wait_for_function("window.mixedAbortEvents.includes('POST')")
                expect(cs("plots-cancel")).to_be_enabled()
                expect(cs("plots")).to_be_disabled()
                expect(cs("parts-plots")).to_be_disabled()
                cs("plots-cancel").click()
                expect(cs("plots-status")).to_contain_text("取得を中止")
                expect(cs("plots")).to_be_enabled()
                expect(cs("plots-cancel")).to_be_disabled()
                assert common_side_page.evaluate("window.mixedAbortEvents") == ["GET","POST","aborted"]
                common_side_page.evaluate("window.mixedAbortEvents=[]")
                cs("plots").click()
                common_side_page.wait_for_function("window.mixedAbortEvents.includes('POST')")
                cs("route").select_option("T1")
                cs("width").fill("0.3")
                cs("update").click()
                expect(cs("plots-status")).to_contain_text("設計変更により取得を無効化")
                expect(cs("plots")).to_be_enabled()
                assert common_side_page.evaluate("window.mixedAbortEvents") == ["GET","POST","aborted"]
                common_side_page.evaluate("window.restoreMixedFetch()")

                expect(cs("assembly-template")).to_be_enabled()
                expect(cs("assembly-submit")).to_be_disabled()
                expect(cs("assembly-combined")).to_be_disabled()
                # Mixed template discovery must use the new endpoint, not the SMD-only path.
                mixed_assembly_methods = []
                def mixed_assembly_service(route):
                    mixed_assembly_methods.append(route.request.method)
                    if route.request.method == "GET":
                        route.fulfill(json={"service":"pcbwb-common-mixed-four-layer-assembly-preview-v1",
                            "orderReady":False,"assemblyVerified":False,"copperLayers":4,
                            "localEvidenceOptIn":False,"templateRequired":True,"combinedFabrication":True})
                    else:
                        payload = route.request.post_data_json
                        assert payload["document"]["project"]["routes"][0]["width"] == 0.3
                        assert payload["localEvidence"] is False
                        assert payload["corrections"] is None
                        route.fulfill(status=400, body="test rejection")
                common_side_page.route("**/api/common-mixed-four-layer-assembly-preview", mixed_assembly_service)
                cs("assembly-template").click()
                expect(cs("assembly-status")).to_contain_text("取得不可")
                assert mixed_assembly_methods == ["GET","POST"], mixed_assembly_methods
                expect(cs("assembly-submit")).to_be_disabled()
                expect(cs("assembly-combined")).to_be_disabled()
                common_side_page.unroute("**/api/common-mixed-four-layer-assembly-preview", mixed_assembly_service)
                # Exercise the assembly controller with a pending browser request.
                common_side_page.evaluate("""()=>{
                  const original=window.fetch;
                  window.assemblyAbortEvents=[];
                  window.restoreAssemblyFetch=()=>{window.fetch=original;};
                  window.fetch=(url,opts)=>{
                    if(!String(url).endsWith('/api/common-mixed-four-layer-assembly-preview'))
                      return original(url,opts);
                    const method=opts?.method??'GET';
                    window.assemblyAbortEvents.push(method);
                    if(method==='GET')return Promise.resolve(new Response(JSON.stringify({
                      service:'pcbwb-common-mixed-four-layer-assembly-preview-v1',orderReady:false,
                      assemblyVerified:false,copperLayers:4,localEvidenceOptIn:false,
                      templateRequired:true,combinedFabrication:true
                    }),{headers:{'Content-Type':'application/json'}}));
                    return new Promise((resolve,reject)=>{
                      const abort=()=>{window.assemblyAbortEvents.push('aborted');reject(opts.signal.reason);};
                      if(opts.signal.aborted)abort();
                      else opts.signal.addEventListener('abort',abort,{once:true});
                    });
                  };
                }""")
                try:
                    expect(cs("assembly-cancel")).to_be_disabled()
                    cs("assembly-template").click()
                    common_side_page.wait_for_function("window.assemblyAbortEvents.includes('POST')")
                    expect(cs("assembly-cancel")).to_be_enabled()
                    expect(cs("plots")).to_be_disabled()
                    cs("assembly-cancel").click()
                    expect(cs("assembly-status")).to_contain_text("取得を中止")
                    expect(cs("assembly-template")).to_be_enabled()
                    expect(cs("assembly-cancel")).to_be_disabled()
                    expect(cs("assembly-fields").locator("input")).to_have_count(0)
                    assert common_side_page.evaluate("window.assemblyAbortEvents") == ["GET","POST","aborted"]
                    common_side_page.evaluate("window.assemblyAbortEvents=[]")
                    cs("assembly-template").click()
                    common_side_page.wait_for_function("window.assemblyAbortEvents.includes('POST')")
                    cs("route").select_option("T1")
                    cs("width").fill("0.31")
                    cs("update").click()
                    expect(cs("assembly-status")).to_contain_text("設計変更により実装参考ZIP取得を無効化")
                    expect(cs("assembly-template")).to_be_enabled()
                    expect(cs("assembly-cancel")).to_be_disabled()
                    expect(cs("assembly-combined")).to_be_disabled()
                    assert common_side_page.evaluate("window.assemblyAbortEvents") == ["GET","POST","aborted"]
                    cs("route").select_option("T1")
                    cs("width").fill("0.3")
                    cs("update").click()
                finally:
                    common_side_page.evaluate("window.restoreAssemblyFetch()")
                expect(cs("sketch")).to_be_enabled()
                expect(cs("drag")).to_be_enabled()
                cs("view").select_option(inner)
                expect(cs("preview").locator('[data-side-plated-hole]')).to_have_count(2)
                expect(cs("preview").locator('[data-side-pad][data-layer="bottom"]')).to_have_count(0)
                cs("view").select_option("all")
                cs("route").select_option("T1")
                expect(cs("start-layer")).to_have_value(inner)
                cs("width").fill("0.3")
                cs("update").click()
                expect(cs("status")).to_contain_text("混在編集")
                with common_side_page.expect_download() as output:
                    cs("save").click()
                saved = json.loads(Path(output.value.path()).read_text())
                assert saved["project"]["routes"][0]["width"] == .3
                assert saved["project"]["routes"][0]["layer"] == inner
                assert saved["project"]["nets"] == mixed["project"]["nets"]
                assert saved["evidence"] == mixed["evidence"]
                cs("route").select_option("T1")
                cs("remove").click()
                expect(cs("preview").locator("[data-side-via]")).to_have_count(0)
                cs("from").select_option(json.dumps({"ref":"J1","pin":"1"},separators=(",",":")))
                cs("to").select_option(json.dumps({"ref":ref,"pin":"1"},separators=(",",":")))
                cs("start-layer").select_option(inner)
                cs("waypoints").fill(json.dumps(mixed["project"]["routes"][0]["waypoints"]))
                cs("add").click()
                expect(cs("preview").locator("[data-side-via]")).to_have_count(1)
                # Graphical route in both directions, including explicit plated start
                # and a plated finish on an inner copper layer.
                cs("route").select_option("T1")
                cs("remove").click()
                cs("sketch").check()
                cs("start-layer").select_option(inner)
                click_pad(ref,"1")
                expect(cs("sketch-status")).to_contain_text("/ bottom /")
                cs("sketch-via").check()
                cs("sketch-layer").select_option(inner)
                click_xy(0,-1.25)
                click_pad("J1","1")
                expect(cs("sketch-status")).to_contain_text("配線を確定")
                with common_side_page.expect_download() as output:
                    cs("save").click()
                reverse = json.loads(Path(output.value.path()).read_text())
                assert reverse["project"]["routes"][0]["layer"] == "bottom"
                assert reverse["project"]["routes"][0]["waypoints"][0]["via"]["toLayer"] == inner
                assert reverse["evidence"] == mixed["evidence"]
                cs("route").select_option("T1")
                cs("remove").click()
                cs("sketch").check()
                cs("start-layer").select_option(inner)
                click_pad("J1","1")
                expect(cs("sketch-status")).to_contain_text("/ "+inner+" /")
                # Hover the adjacent unassigned plated pin: live advisory must
                # flag only the ghost, then clear when moving to open copper.
                cs("preview").locator('[data-side-pad="J1:2"]').hover()
                expect(cs("sketch-clearances")).not_to_contain_text("候補: 0 件")
                expect(cs("preview").locator("[data-sketch-clearance]").first).to_have_attribute("stroke", "#ffb347")
                xy = cs("preview").evaluate("""svg=>{
                  const pad=svg.querySelector('[data-side-pad="J1:1"]');
                  const p=new DOMPoint(Number(pad.getAttribute("cx")),Number(pad.getAttribute("cy"))-4)
                    .matrixTransform(svg.getScreenCTM());
                  return [p.x,p.y];
                }""")
                common_side_page.mouse.move(*xy)
                expect(cs("sketch-clearances")).to_contain_text("候補: 0 件")
                expect(cs("preview").locator("[data-sketch-clearance]")).to_have_count(0)
                expect(cs("preview").locator("[data-side-segment]")).to_have_count(0)
                click_pad(ref,"1")
                expect(cs("sketch-status")).to_contain_text("終点の面")
                expect(cs("preview").locator("[data-side-segment]")).to_have_count(0)
                expect(cs("preview").locator("[data-side-via]")).to_have_count(0)
                # The optional final admission must reject a deliberately large
                # reference clearance on both mixed coupons without changing the model.
                cs("sketch-cancel").click()
                cs("clearance").fill("5")
                cs("clearance").press("Tab")
                expect(cs("sketch-protect")).not_to_be_checked()
                cs("sketch-protect").check()
                click_pad("J1","1")
                cs("sketch-via").check()
                cs("sketch-layer").select_option("bottom")
                click_xy(0,-1.25)
                with common_side_page.expect_download() as before_block:
                    cs("save").click()
                click_pad(ref,"1")
                expect(cs("sketch-status")).to_contain_text("配線確定保護")
                expect(cs("preview").locator("[data-side-sketch-preview]")).to_have_count(1)
                expect(cs("preview").locator("[data-side-segment]")).to_have_count(0)
                expect(cs("preview").locator("[data-side-via]")).to_have_count(0)
                with common_side_page.expect_download() as after_block:
                    cs("save").click()
                assert json.loads(Path(before_block.value.path()).read_text()) == json.loads(Path(after_block.value.path()).read_text())
                # Return to normal reference spacing; exact same valid route
                # can be attempted with the optional protection still enabled.
                cs("clearance").fill("0.2")
                cs("clearance").press("Tab")
                click_pad("J1","1")
                cs("sketch-via").check()
                cs("sketch-layer").select_option("bottom")
                click_xy(0,-1.25)
                click_pad(ref,"1")
                expect(cs("sketch-status")).to_contain_text("配線を確定")
                cs("sketch-protect").uncheck()
                for layer in [inner,"bottom"]:
                    expect(cs("preview").locator('[data-side-segment][data-layer="'+layer+'"]')).to_have_count(1)
                expect(cs("preview").locator("[data-side-via]")).to_have_count(1)
                with common_side_page.expect_download() as output:
                    cs("save").click()
                graphical = json.loads(Path(output.value.path()).read_text())
                assert graphical["project"]["routes"][0]["layer"] == inner
                assert graphical["project"]["routes"][0]["waypoints"] == [{"x":0,"y":-1.25,"via":{"diameter":.7,"drill":.3,"toLayer":"bottom"}}]
                assert graphical["project"]["nets"] == mixed["project"]["nets"]
                assert graphical["evidence"] == mixed["evidence"]
                cs("sketch").uncheck()
                tht_code = "C158012" if code == "C17414" else "C144395"
                tht_count = 2 if tht_code == "C158012" else 4
                cs("new-part").select_option(tht_code)
                cs("new-x").fill("-7")
                cs("new-y").fill("-8")
                cs("new-face").select_option("bottom")
                cs("add-part").click()
                expect(cs("status")).to_contain_text("変更拒否")
                expect(cs("preview").locator('[data-side-ref="J2"]')).to_have_count(0)
                cs("new-face").select_option("top")
                cs("add-part").click()
                expect(cs("preview").locator('[data-side-ref="J2"]')).to_have_count(tht_count)
                expect(cs("preview").locator('[data-side-plated-hole^="J2:"]')).to_have_count(tht_count)
                with common_side_page.expect_download() as output:
                    cs("save").click()
                plated = json.loads(Path(output.value.path()).read_text())
                assert plated["project"]["components"][-1]["lcsc"] == tht_code
                assert plated["project"]["routes"] == graphical["project"]["routes"]
                assert plated["evidence"] == mixed["evidence"]
                cs("ref").select_option("J2")
                cs("remove-part").click()
                expect(cs("preview").locator('[data-side-ref="J2"]')).to_have_count(0)
                expect(cs("preview").locator("[data-side-via]")).to_have_count(1)
                cs("new-part").select_option(code)
                cs("new-x").fill("12")
                cs("new-y").fill("6")
                cs("new-face").select_option("top")
                cs("add-part").click()
                new_ref = ref[0] + "2"
                expect(cs("preview").locator('[data-side-ref="'+new_ref+'"]')).to_have_count(2)
                schematic = cs("schematic")
                symbol = schematic.locator('[data-ref="'+new_ref+'"]')
                for _ in range(16):
                    symbol.press("ArrowUp")
                symbol.press("r")
                schematic.locator('[data-ref="'+new_ref+'"] [data-pin="1"]').click()
                schematic.locator('[data-ref="J1"] [data-pin="1"]').click()
                expect(schematic.locator("[data-schematic-wire]")).to_have_count(1)
                expect(cs("preview").locator("[data-side-ratline]")).to_have_count(1)
                cs("net-name").select_option("SIGNAL")
                cs("net-new-name").fill("INPUT")
                cs("net-rename").click()
                with common_side_page.expect_download() as output:
                    cs("save").click()
                logical = json.loads(Path(output.value.path()).read_text())
                assert logical["project"]["routes"][0]["net"] == "INPUT"
                assert logical["project"]["routes"][0]["layer"] == inner
                assert logical["project"]["components"][-1]["schematic"]["rotation"] == 90
                assert logical["project"]["components"][-1]["schematic"]["y"] != 0
                assert len(logical["project"]["nets"][0]["schematicWires"]) == 1
                assert logical["evidence"] == mixed["evidence"]
                cs("net-from").select_option(json.dumps({"ref":new_ref,"pin":"1"},separators=(",",":")))
                cs("net-disconnect").click()
                expect(cs("preview").locator("[data-side-ratline]")).to_have_count(0)
                cs("ref").select_option(new_ref)
                cs("remove-part").click()
                expect(cs("preview").locator('[data-side-ref="'+new_ref+'"]')).to_have_count(0)
                expect(cs("preview").locator("[data-side-via]")).to_have_count(1)
                expect(cs("plots")).to_be_enabled()
                # Load a complete drawn net with an exact waypoint, then branch
                # from an unused plated pin via the shared keyboard interaction.
                mixed["project"]["nets"][0]["schematicWires"] = [
                    {"id":"W1","from":{"ref":"J1","pin":"1"},"to":{"ref":ref,"pin":"1"},
                     "waypoints":[{"x":0,"y":7}]}
                ]
                cs("load").set_input_files({"name":"mixed-junction.json","mimeType":"application/json","buffer":json.dumps(mixed).encode()})
                expect(cs("status")).to_contain_text("混在編集")
                schematic.locator('[data-ref="J1"] [data-pin="2"]').click()
                schematic.locator('[data-schematic-waypoint="W1:0"]').press("Enter")
                junction = schematic.locator('[data-schematic-junction="J1"]')
                expect(junction).to_have_count(1)
                expect(schematic.locator("[data-schematic-wire]")).to_have_count(3)
                junction.press("ArrowUp")
                junction.press("l")
                expect(schematic.locator('[data-schematic-junction-label="J1"]')).to_have_count(1)
                with common_side_page.expect_download() as output:
                    cs("save").click()
                branched = json.loads(Path(output.value.path()).read_text())
                assert branched["project"]["routes"] == mixed["project"]["routes"]
                assert branched["project"]["components"] == mixed["project"]["components"]
                assert branched["evidence"] == mixed["evidence"]
                assert len(branched["project"]["nets"][0]["pins"]) == 3
                assert branched["project"]["nets"][0]["schematicJunctions"][0]["y"] != 7
                expect(cs("preview").locator("[data-side-ratline]")).to_have_count(1)
                expect(cs("plots")).to_be_disabled()
                assert common_side_page.evaluate("(k)=>localStorage.getItem(k)", KEY) == original_storage
            common_side_context.close()
            local_context = browser.new_context(accept_downloads=True)
            local_page = local_context.new_page()
            local_page.on("pageerror", lambda error: errors.append(str(error)))
            local_page.on("dialog", lambda dialog: dialog.accept())
            local_page.goto(f"http://127.0.0.1:{server.server_port}/editor.html")
            expect(local_page.locator("#controls")).to_be_visible()
            local_page.locator("#local-tht-common-panel summary").click()
            def lt(s):
                return local_page.locator("#local-tht-"+s)
            initial_storage = local_page.evaluate("(k)=>localStorage.getItem(k)", KEY)
            lt("new").click()
            expect(lt("board")).to_be_disabled()
            expect(lt("fabrication")).to_be_disabled()
            ref = {"format":"pcbwb-round-tht-reference","version":1,"units":"mm",
                   "manufacturerPart":"TEST_J","package":"TEST_2","source":"https://example.invalid/tht",
                   "drawing":"Synthetic test","datum":"Top view",
                   "pads":[{"pin":str(i),"x":0,"y":y,"diameter":1.8,"drill":1} for i,y in [(1,-1.27),(2,1.27)]]}
            start,end = {"ref":"J1","pin":"1"},{"ref":"J2","pin":"1"}
            edits = [{"type":"register-local-tht","id":"header","reference":ref},
                     {"type":"add-local-component","id":"header","x":-8,"y":0,"rotation":0},
                     {"type":"add-local-component","id":"header","x":8,"y":0,"rotation":0},
                     {"type":"connect-pins","from":start,"to":end,"waypoints":[]},
                     {"type":"add-route","from":start,"to":end,"layer":"top","width":.25,"waypoints":[]}]
            def local_edit(items):
                lt("command").fill(json.dumps({"type":"edit","edits":items}))
                lt("apply").click()
            # Register measured/reference dimensions and place two components without JSON.
            for field,value in [("id","header"),("name",ref["manufacturerPart"]),("package",ref["package"]),
                                ("source",ref["source"]),("drawing",ref["drawing"]),("datum",ref["datum"])]:
                lt("part-"+field).fill(value)
            for pad in ref["pads"]:
                for key in ["x","y","diameter","drill"]:
                    lt("part-pads").get_by_label("Pin "+pad["pin"]+" "+key+" mm",exact=True).fill(str(pad[key]))
            lt("part-pads").get_by_label("Pin 2 drill mm",exact=True).fill("")
            lt("register").click()
            expect(lt("status")).to_contain_text("以前の設計を保持")
            expect(lt("part-picker").locator("option")).to_have_count(1)
            lt("part-pads").get_by_label("Pin 2 drill mm",exact=True).fill("1")
            lt("register").click()
            expect(lt("part-picker")).to_have_value("header")
            expect(lt("part-remove")).to_be_enabled()
            lt("register").click()
            expect(lt("status")).to_contain_text("以前の設計を保持")
            lt("part-remove").click()
            expect(lt("part-picker").locator("option")).to_have_count(1)
            lt("register").click()
            lt("part-x").fill("-8")
            lt("part-place").click()
            expect(lt("part-remove")).to_be_disabled()
            lt("part-x").fill("8")
            lt("part-place").click()
            schematic = lt("schematic")
            expect(schematic.locator('[data-ref="J1"]')).to_have_count(1)
            expect(schematic.locator('[data-ref="J2"]')).to_have_count(1)
            assert schematic.locator('[data-ref="J1"]').get_attribute("transform") != schematic.locator('[data-ref="J2"]').get_attribute("transform")
            schematic.locator('[data-ref="J2"]').press("ArrowUp")
            schematic.locator('[data-ref="J2"]').press("r")
            schematic.locator('[data-ref="J1"] [data-pin="1"]').click()
            schematic.locator('[data-ref="J2"] [data-pin="1"]').click()
            expect(schematic.locator("[data-schematic-wire]")).to_have_count(1)
            expect(lt("preview").locator("[data-local-ratline]")).to_have_count(1)
            expect(lt("fabrication")).to_be_disabled()
            local_edit(edits[4:])
            expect(lt("status")).to_contain_text("変更反映済み")
            expect(lt("board")).to_be_enabled()
            original = json.loads(lt("inspect").text_content())
            old_net = original["nets"][0]["name"]
            lt("edit-name").fill("Renamed board")
            lt("edit-width").fill("5")
            lt("edit-height").fill("5")
            lt("edit-board").click()
            expect(lt("status")).to_contain_text("以前の設計を保持")
            assert json.loads(lt("inspect").text_content()) == original
            lt("edit-width").fill("50")
            lt("edit-height").fill("35")
            lt("edit-board").click()
            expect(lt("status")).to_contain_text("変更反映済み")
            lt("ref-select").select_option("J1")
            lt("ref-name").fill("J10")
            lt("rename-ref").click()
            expect(schematic.locator('[data-ref="J10"]')).to_have_count(1)
            expect(lt("preview").locator('[data-local-pad="J10:1"]')).to_have_count(1)
            lt("net-select").select_option(old_net)
            lt("net-name").fill("SIGNAL")
            lt("rename-net").click()
            changed = json.loads(lt("inspect").text_content())
            assert changed["name"] == "Renamed board"
            assert changed["board"] == {"width":50,"height":35}
            assert changed["routes"][0]["net"] == "SIGNAL"
            assert changed["routes"][0]["from"] == {"ref":"J10","pin":"1"}
            expect(lt("preview").locator("[data-local-ratline]")).to_have_count(0)
            # Restore the original identities and geometry for subsequent archive tests.
            lt("ref-select").select_option("J10")
            lt("ref-name").fill("J1")
            lt("rename-ref").click()
            lt("net-select").select_option("SIGNAL")
            lt("net-name").fill(old_net)
            lt("rename-net").click()
            lt("edit-name").fill(original["name"])
            lt("edit-width").fill(str(original["board"]["width"]))
            lt("edit-height").fill(str(original["board"]["height"]))
            lt("edit-board").click()
            assert json.loads(lt("inspect").text_content()) == original
            # Unfilled zones are visible outlines but never manufacturing copper.
            lt("zone-net").select_option(old_net)
            lt("zone-layer").select_option("bottom")
            lt("zone-add").click()
            expect(lt("status")).to_contain_text("変更反映済み")
            expect(lt("preview").locator('[data-local-zone="Z1"]')).to_have_count(1)
            expect(lt("board")).to_be_disabled()
            expect(lt("fabrication")).to_be_disabled()
            expect(lt("fabrication-parts")).to_be_disabled()
            zoned = json.loads(lt("inspect").text_content())
            assert zoned["routes"] == original["routes"]
            lt("zone-xMax").fill("100")
            lt("zone-update").click()
            expect(lt("status")).to_contain_text("以前の設計を保持")
            assert json.loads(lt("inspect").text_content()) == zoned
            lt("zone-xMax").fill("7")
            lt("zone-update").click()
            expect(lt("status")).to_contain_text("変更反映済み")
            assert json.loads(lt("inspect").text_content())["zones"][0]["bounds"]["xMax"] == 7
            lt("zone-remove").click()
            expect(lt("preview").locator("[data-local-zone]")).to_have_count(0)
            expect(lt("board")).to_be_enabled()
            assert json.loads(lt("inspect").text_content()) == original
            with local_page.expect_download() as output:
                lt("save").click()
            local_doc = json.loads(Path(output.value.path()).read_text())
            assert local_doc["project"]["components"][0]["localPartId"] == "header"
            assert len(local_doc["project"]["routes"]) == 1
            assert local_doc["project"]["components"][1]["schematic"]["rotation"] == 90
            assert local_doc["project"]["components"][1]["schematic"]["y"] != 0
            assert local_doc["project"]["nets"][0]["schematicWires"][0]["from"] == start
            assert "@local-tht/" not in json.dumps(local_doc)
            import csv, io
            for mode, expected in [("parts-review", "Local part ID"), ("placement-review", "Model anchor X (mm)")]:
                with local_page.expect_download() as output:
                    lt(mode).click()
                assert output.value.suggested_filename == "DO_NOT_ORDER-local-tht-"+mode+".csv"
                rows = list(csv.DictReader(io.StringIO(Path(output.value.path()).read_text())))
                assert [row["Designator"] for row in rows] == ["J1","J2"]
                assert all(row["Review scope"] == "DO_NOT_ORDER_REFERENCE_ONLY" for row in rows)
                assert expected in rows[0]
                if mode == "parts-review":
                    assert all(row["Local part ID"] == "header" and row["Catalog LCSC (unverified)"] == "" for row in rows)
                else:
                    assert [float(row["Model anchor X (mm)"]) for row in rows] == [-8,8]
            expect(lt("fabrication")).to_be_enabled()
            expect(lt("fabrication-parts")).to_be_enabled()
            endpoint = "/api/local-tht-fabrication-review"
            info = {"service":"pcbwb-local-tht-fabrication-review-v1","orderReady":False,
                    "independentDrc":True,"copperLayers":2,"gerberLayers":6,"partsReview":False,
                    "assemblyVerified":False,"sourceAuthenticityVerified":False,"partIdentityVerified":False,
                    "manifestFiles":11}
            calls = []
            def local_capabilities(route):
                route.fulfill(json={"service":"pcbwb-manufacturing-capabilities-v1","orderReady":False,
                                    "endpoints":[{"path":endpoint,"response":"zip","capability":info}]})
            def local_fabrication(route):
                calls.append(json.loads(route.request.post_data))
                route.fulfill(status=200,content_type="application/zip",body=b"PK\\x03\\x04invalid")
            local_page.route("**/api/manufacturing-capabilities", local_capabilities)
            local_page.route("**"+endpoint, local_fabrication)
            info["orderReady"] = True
            lt("fabrication").click()
            expect(lt("fabrication-status")).to_contain_text("取得不可")
            assert calls == []
            info["orderReady"] = False
            lt("fabrication").click()
            expect(lt("fabrication-status")).to_contain_text("ハッシュ照合に失敗")
            assert calls == [local_doc]
            local_page.unroute("**/api/manufacturing-capabilities")
            local_page.unroute("**"+endpoint)
            endpoint = "/api/local-tht-parts-review"
            info.update(service="pcbwb-local-tht-parts-review-v1", partsReview=True, manifestFiles=14)
            calls.clear()
            local_page.route("**/api/manufacturing-capabilities", local_capabilities)
            local_page.route("**"+endpoint, local_fabrication)
            info["partsReview"] = False
            lt("fabrication-parts").click()
            expect(lt("fabrication-status")).to_contain_text("取得不可")
            assert calls == []
            info["partsReview"] = True
            lt("fabrication-parts").click()
            expect(lt("fabrication-status")).to_contain_text("ハッシュ照合に失敗")
            assert calls == [local_doc]
            local_page.unroute("**/api/manufacturing-capabilities")
            local_page.unroute("**"+endpoint)
            # Shaped-only path: exercise real Chromium ZIP/digest handling with a
            # synthetic service response. Real KiCad archives are tested separately.
            import hashlib, zipfile
            shaped = json.loads(json.dumps(local_doc))
            reference = shaped["localParts"][0]["reference"]
            reference["format"] = "pcbwb-shaped-tht-reference"
            reference["pads"] = [
                {"pin":p["pin"],"x":p["x"],"y":p["y"],"shape":"rect" if i==0 else "circle",
                 "width":p["diameter"],"height":p["diameter"],"drill":p["drill"]}
                for i,p in enumerate(reference["pads"])]
            for layer_count in (2,4):
                lt("load").set_input_files({"name":"shaped.json","mimeType":"application/json","buffer":json.dumps(shaped).encode()})
                expect(lt("status")).to_contain_text("変更反映済み")
                if layer_count == 4:
                    lt("upgrade-four").click()
                    expect(lt("upgrade-four")).to_be_disabled()
                expect(lt("board")).to_be_disabled()
                expect(lt("fabrication")).to_be_disabled()
                expect(lt("fabrication-parts")).to_be_disabled()
                expect(lt("fabrication-zone")).to_be_disabled()
                expect(lt("fabrication-shaped")).to_be_enabled()
                expect(lt("fabrication-shaped-parts")).to_be_enabled()
                before_shaped = json.loads(lt("inspect").text_content())
                assembly_mode = False
                endpoint = "/api/shaped-plated-review"
                info = {"service":"pcbwb-shaped-plated-review-v1","orderReady":False,
                        "copperLayers":[2,4],"shapedPlated":True,"assemblyVerified":False}
                calls.clear()
                tampered = False
                def shaped_fabrication(route):
                    raw = route.request.post_data.encode()
                    submitted = json.loads(raw)
                    calls.append(submitted)
                    assert submitted["format"] == "pcbwb-detached-round-tht-board"
                    assert submitted["version"] == (2 if layer_count == 4 else 1)
                    assert submitted["routes"] == before_shaped["routes"]
                    assert all("schematic" not in c and "reference" in c for c in submitted["components"])
                    assert submitted["components"][0]["reference"]["pads"][0]["shape"] == "rect"
                    def sha(b): return hashlib.sha256(b).hexdigest()
                    def js(v): return json.dumps(v).encode()
                    members = {"design.json":js(submitted),"reference.kicad_pcb":b"synthetic board",
                               "reference.kicad_dru":b"synthetic rules",
                               "drc.json":js({"violations":[],"unconnected_items":[]}),
                               "plots/reference-PTH.drl":b"synthetic drill"}
                    def plot(name,ext):
                        file = "reference-"+name+ext
                        data = ("synthetic "+name).encode()
                        members["plots/"+file] = data
                        return {"file":file,"sha256":sha(data)}
                    layers = {"F.Cu":plot("F_Cu",".gtl"),"B.Cu":plot("B_Cu",".gbl")}
                    if layer_count == 4:
                        layers.update({"In1.Cu":plot("In1_Cu",".g1"),"In2.Cu":plot("In2_Cu",".g2")})
                    gerber = {"orderReady":False,"outlineGeometryVerified":True,"layers":layers,
                              "outlineGeometry":{"segments":4,"widthMm":str(submitted["board"]["width"]),"heightMm":str(submitted["board"]["height"])},
                              "maskGeometry":{"F.Mask":plot("F_Mask",".gts"),"B.Mask":plot("B_Mask",".gbs")},
                              "outlineIdentity":plot("Edge_Cuts",".gm1"),"frontPasteGeometry":plot("F_Paste",".gtp")}
                    manifest = {"format":"pcbwb-shaped-plated-fabrication-review","version":1,"status":"review-only",
                                "orderReady":False,"manufacturingQualified":False,"independentDrcExecuted":True,
                                "copperLayers":layer_count,"drc":{"errors":0,"unconnected":0,"findings":0},
                                "audit":{"format":"pcbwb-shaped-plated-parity","version":1,"orderReady":False,
                                         "nets":{"serializedNetAssignmentsVerified":True,"gerberNetAttributesVerified":False},
                                         "drills":{"file":"reference-PTH.drl","platedComponentHoles":4,"platedViaHoles":0,
                                                   "orderReady":False,"platingQualified":False},"gerber":gerber},
                                "files":{n:{"bytes":len(b),"sha256":sha(b)} for n,b in members.items()}}
                    if assembly_mode:
                        revision = sha(members["design.json"])
                        parts = [["Scope","Design SHA-256","Designator","Declared LCSC (unverified)","Manufacturer part","Package","Mount","Reference URL","Drawing","Datum","Quantity"]]
                        placement = [["Scope","Design SHA-256","Designator","Model anchor X (mm)","Model anchor Y (mm)","Model rotation (deg)","KiCad anchor X (mm)","KiCad anchor Y (mm)","KiCad rotation (deg)","Side","Datum"]]
                        def safe(v):
                            return "'"+v if isinstance(v,str) and v.lstrip().startswith(("=","+","-","@")) else v
                        for c in submitted["components"]:
                            ref, p = c["reference"], c["pcb"]
                            plated = ref["format"] in ("pcbwb-round-tht-reference","pcbwb-shaped-tht-reference")
                            scope = ["DO_NOT_ORDER_REFERENCE_ONLY",revision,c["ref"]]
                            parts.append(scope+["" if plated else ref["lcsc"],ref["manufacturerPart"],ref["package"],"THT" if plated else "SMD",ref["source"],ref["drawing"],ref["datum"],1])
                            placement.append(scope+[p["x"],p["y"],p["rotation"],100+p["x"],100-p["y"],p["rotation"],"Top",ref["datum"]])
                        if tampered:
                            placement[1][6] += 1
                        for n, rows in (("REFERENCE_ONLY-parts.csv",parts),("REFERENCE_ONLY-placement.csv",placement)):
                            buf = io.StringIO(newline="")
                            csv.writer(buf,quoting=csv.QUOTE_ALL).writerows([[safe(v) for v in row] for row in rows])
                            members[n] = buf.getvalue().encode()
                            manifest["files"][n] = {"bytes":len(members[n]),"sha256":sha(members[n])}
                        manifest["assemblyReference"] = {"format":"pcbwb-shaped-assembly-reference","version":1,
                            "components":len(submitted["components"]),"designSha256":revision,"serializedAnchorParity":True,
                            "orderReady":False,"supplierAuthenticated":False,"centroidVerified":False,"rotationQualified":False}
                        # Synthetic transport evidence only; real KiCad generation is tested separately.
                        manifest["independentAnchorEvidence"] = {"format":"pcbwb-shaped-independent-anchor-audit","version":1,
                            "designSha256":revision,"boardSha256":sha(members["reference.kicad_pcb"]),
                            "partsSha256":sha(members["REFERENCE_ONLY-parts.csv"]),
                            "placementSha256":sha(members["REFERENCE_ONLY-placement.csv"]),
                            "kiCadPositionsSha256":"a"*64,"kiCadVersion":"10.0.9",
                            "components":len(submitted["components"]),"anchorParity":True,"modelAngleParity":True,
                            "supplierAuthenticated":False,"centroidVerified":False,"rotationQualified":False,
                            "assemblyVerified":False,"orderReady":False,
                            "positions":[{"ref":c["ref"],"modelXmm":c["pcb"]["x"],"modelYmm":c["pcb"]["y"],
                                "modelRotationDeg":c["pcb"]["rotation"],"kiCadXmm":100+c["pcb"]["x"],
                                "kiCadYmm":c["pcb"]["y"]-100,"kiCadRotationDeg":c["pcb"]["rotation"],"side":"Top"}
                                for c in submitted["components"]]}
                    members["review-manifest.json"] = js(manifest)
                    members["DO_NOT_ORDER.txt"] = b"REVIEW ONLY"
                    if tampered and not assembly_mode:
                        members["plots/reference-PTH.drl"] += b"tampered"
                    out = io.BytesIO()
                    with zipfile.ZipFile(out,"w",compression=zipfile.ZIP_DEFLATED) as z:
                        for n,b in members.items(): z.writestr(n,b)
                    body = out.getvalue()
                    route.fulfill(status=200,headers={"Content-Type":"application/zip",
                                  "X-PCBWB-Source-SHA256":sha(raw),"X-PCBWB-Bundle-SHA256":sha(body)},body=body)
                local_page.route("**/api/manufacturing-capabilities", local_capabilities)
                local_page.route("**"+endpoint, shaped_fabrication)
                try:
                    info["orderReady"] = True
                    lt("fabrication-shaped").click()
                    expect(lt("fabrication-status")).to_contain_text("取得不可")
                    assert calls == []
                    info["orderReady"] = False
                    with local_page.expect_download() as output:
                        lt("fabrication-shaped").click()
                    assert output.value.suggested_filename == "PCBWB-SHAPED-PLATED-DO-NOT-ORDER.zip"
                    expect(lt("fabrication-status")).to_contain_text("独立照合済み参考ZIP取得")
                    assert len(calls) == 1
                    assert json.loads(lt("inspect").text_content()) == before_shaped
                    tampered = True
                    lt("fabrication-shaped").click()
                    expect(lt("fabrication-status")).to_contain_text("内部照合に失敗")
                    assert len(calls) == 2
                    local_page.unroute("**"+endpoint)
                    assembly_mode = True
                    endpoint = "/api/shaped-plated-assembly-reference"
                    info.update(service="pcbwb-shaped-plated-assembly-reference-v1",assemblyReference=False)
                    local_page.route("**"+endpoint, shaped_fabrication)
                    tampered = False
                    lt("fabrication-shaped-parts").click()
                    expect(lt("fabrication-status")).to_contain_text("取得不可")
                    assert len(calls) == 2
                    info["assemblyReference"] = True
                    with local_page.expect_download() as output:
                        lt("fabrication-shaped-parts").click()
                    assert output.value.suggested_filename == "PCBWB-SHAPED-ASSEMBLY-REFERENCE-DO-NOT-ORDER.zip"
                    expect(lt("fabrication-status")).to_contain_text("参考部品・配置 2 件")
                    expect(lt("fabrication-status")).to_contain_text("KiCad配置基準点照合済み")
                    assert len(calls) == 3
                    # Exercise the separate browser review page with the synthetic
                    # 2/4-layer archive; no live service or real stock assertion.
                    evidence_page = local_context.new_page()
                    evidence_page.on("pageerror", lambda error: errors.append(str(error)))
                    supplier_calls = []
                    def supplier_service(route):
                        supplier_calls.append(route.request.url)
                        assert route.request.method == "GET" and route.request.post_data is None
                        code = route.request.url.split("q=",1)[1].split("&",1)[0]
                        item = identities[code]
                        route.fulfill(status=200, headers={"Access-Control-Allow-Origin":"*"},
                                      json={"components":[{"lcsc":code,"mfr":item["manufacturerPart"],"package":item["package"]}]})
                    evidence_page.route("https://jlcsearch.tscircuit.com/api/search?**", supplier_service)
                    evidence_page.goto(f"http://127.0.0.1:{server.server_port}/shaped-evidence-editor.html")
                    ep = lambda name: evidence_page.locator("#"+name)
                    expect(ep("observe-suppliers")).to_be_disabled()
                    expect(ep("observe-datasheets")).to_be_disabled()
                    # New acquisition must bind the exact exported current design,
                    # refuse a wrong capability before POST, and reject a tampered response.
                    with local_page.expect_download() as source_download:
                        lt("shaped-review-source").click()
                    assert source_download.value.suggested_filename == "DO_NOT_ORDER-shaped-review-source.json"
                    assert json.loads(Path(source_download.value.path()).read_text()) == calls[-1]
                    evidence_page.on("dialog", lambda dialog: dialog.accept())
                    evidence_page.route("**/api/manufacturing-capabilities", local_capabilities)
                    evidence_page.route("**"+endpoint, shaped_fabrication)
                    ep("fresh-source").set_input_files(source_download.value.path())
                    info["assemblyReference"] = False
                    old_count = len(calls)
                    ep("fresh-open").click()
                    expect(ep("status")).to_contain_text("新規検証取得不可")
                    assert len(calls) == old_count
                    expect(ep("review")).to_be_disabled()
                    info["assemblyReference"] = True
                    tampered = True
                    ep("fresh-open").click()
                    expect(ep("status")).to_contain_text("新規検証取得不可")
                    expect(ep("review")).to_be_disabled()
                    tampered = False
                    ep("fresh-open").click()
                    expect(ep("status")).to_contain_text("新規検証応答の内部整合性確認済み")
                    expect(ep("review")).to_be_enabled()
                    assert len(calls) == old_count + 2
                    assert calls[-1] == calls[-2]
                    del calls[old_count:]
                    fresh_template = json.loads(ep("evidence").input_value())
                    ep("archive").set_input_files(output.value.path())
                    expect(ep("review")).to_be_disabled()
                    ep("open").click()
                    expect(ep("status")).to_contain_text("内部整合性確認済み")
                    evidence = json.loads(ep("evidence").input_value())
                    assert fresh_template == evidence
                    identities = {}
                    for index, item in enumerate(evidence["placements"]):
                        code = item["declaredLcsc"] or "C"+str(990000+index)
                        item.update(supplierLcsc=code,supplierUrl="https://jlcpcb.com/partdetail/"+code,
                                    supplierSource="Synthetic test only",offsetXmm=0,offsetYmm=0,angleOffsetDeg=0,
                                    datumSource="Synthetic datum",orientationSource="Synthetic rotation")
                        identities[code]=item
                    # Exercise the structured form against the same two/four-layer ZIPs.
                    original_json = ep("evidence").input_value()
                    first_ref = evidence["placements"][0]["ref"]
                    field = lambda ref, key: evidence_page.locator(f'#form-rows input[data-ref="{ref}"][data-field="{key}"]')
                    ep("form-open").click()
                    expect(ep("form-panel")).to_be_visible()
                    expect(ep("review")).to_be_disabled()
                    expect(ep("evidence")).to_be_disabled()
                    expect(field(first_ref,"offsetXmm")).to_have_value("")
                    field(first_ref,"offsetXmm").fill("0x10")
                    ep("form-apply").click()
                    expect(ep("status")).to_contain_text("フォーム入力不可")
                    assert ep("evidence").input_value() == original_json
                    ep("form-cancel").click()
                    expect(ep("form-panel")).to_be_hidden()
                    assert ep("evidence").input_value() == original_json
                    ep("form-open").click()
                    for item in evidence["placements"]:
                        for key in ("supplierLcsc","supplierUrl","supplierSource","offsetXmm","offsetYmm","angleOffsetDeg","datumSource","orientationSource"):
                            field(item["ref"],key).fill(str(item[key]))
                    ep("form-apply").click()
                    expect(ep("form-panel")).to_be_hidden()
                    assert json.loads(ep("evidence").input_value()) == evidence
                    ep("review").click()
                    expect(ep("status")).to_contain_text("参考補正計算完了")
                    assert supplier_calls == []
                    ep("observe-suppliers").click()
                    expect(ep("status")).to_contain_text("非公式部品情報の照合完了")
                    expect(ep("supplier-result")).to_contain_text("情報一致")
                    assert len(supplier_calls)==len(identities)
                    with evidence_page.expect_download() as observed:
                        ep("report").click()
                    observed_report=json.loads(Path(observed.value.path()).read_text())
                    assert observed_report["supplierObservation"]["allIdentityMatches"] is True
                    assert observed_report["supplierObservation"]["stockVerified"] is False
                    assert observed_report["orderReady"] is False
                    expect(ep("observe-datasheets")).to_be_disabled()
                    with evidence_page.expect_download() as geom:
                        ep("geometry-template").click()
                    geometry = json.loads(Path(geom.value.path()).read_text())
                    pdf_url = "https://datasheet.lcsc.com/datasheet/pdf/"+"b"*32+".pdf"
                    pdf_bytes = b"%PDF-1.7\\nsynthetic"
                    by_ref = {p["ref"]:p for p in evidence["placements"]}
                    for component in calls[-1]["components"]:
                        ref = json.loads(json.dumps(component["reference"]))
                        ref["source"] = pdf_url+"?productCode="+by_ref[component["ref"]]["supplierLcsc"]
                        ref["drawing"] = "Synthetic second drawing"
                        geometry["entries"].append({"ref":component["ref"],"supplierLcsc":by_ref[component["ref"]]["supplierLcsc"],"reference":ref})
                    pdf_calls = []
                    def pdf_service(route):
                        pdf_calls.append(route.request.url)
                        assert route.request.method == "GET" and route.request.post_data is None
                        route.fulfill(status=200,headers={"Access-Control-Allow-Origin":"*","Content-Type":"application/pdf"},body=pdf_bytes)
                    evidence_page.route(pdf_url,pdf_service)
                    # Blank GUI transcription: no design geometry is prefilled.
                    ep("drawing-open").click()
                    expect(ep("drawing-panel")).to_be_visible()
                    expect(ep("report")).to_be_disabled()
                    expect(ep("review")).to_be_disabled()
                    ep("drawing-apply").click()
                    expect(ep("status")).to_contain_text("別図面入力不可")
                    ep("drawing-cancel").click()
                    expect(ep("drawing-panel")).to_be_hidden()
                    ep("review").click()
                    expect(ep("status")).to_contain_text("参考補正計算完了")
                    ep("drawing-open").click()
                    for entry in geometry["entries"]:
                        group=ep("drawing-rows").locator(f'fieldset[data-ref="{entry["ref"]}"]')
                        group.locator('input[data-field="include"]').check()
                        ref=entry["reference"]
                        for key in ("source","drawing","datum"):
                            control=group.locator(f'input[data-field="{key}"]')
                            expect(control).to_have_value("")
                            control.fill(ref[key])
                        for pad in ref["pads"]:
                            item=group.locator(f'fieldset[data-pin="{pad["pin"]}"]')
                            for key,value in pad.items():
                                if key=="pin":
                                    continue
                                control=item.locator(f'[data-field="{key}"]')
                                expect(control).to_have_value("")
                                if key=="shape":
                                    control.select_option(value)
                                else:
                                    control.fill(str(value))
                    ep("drawing-apply").click()
                    expect(ep("drawing-panel")).to_be_hidden()
                    expect(ep("status")).to_contain_text("参考補正計算完了")
                    expect(ep("observe-datasheets")).to_be_enabled()
                    with evidence_page.expect_download() as transcribed:
                        ep("drawing-save").click()
                    transcribed_geometry=json.loads(Path(transcribed.value.path()).read_text())
                    assert {e["ref"]:e for e in transcribed_geometry["entries"]} == {e["ref"]:e for e in geometry["entries"]}
                    with evidence_page.expect_download() as compared:
                        ep("report").click()
                    compared_report=json.loads(Path(compared.value.path()).read_text())
                    assert compared_report["footprintComparison"]["allNumericMatches"] is True
                    assert compared_report["orderReady"] is False
                    expect(ep("table-zip")).to_be_enabled()
                    with evidence_page.expect_download() as tables:
                        ep("table-zip").click()
                    assert tables.value.suggested_filename == "PCBWB-SHAPED-JLCPCB-TABLES-DO-NOT-ORDER.zip"
                    with zipfile.ZipFile(tables.value.path()) as table_zip:
                        assert sorted(table_zip.namelist()) == ["DO_NOT_ORDER.txt","REVIEW_ONLY-JLCPCB-BOM.csv","REVIEW_ONLY-JLCPCB-CPL.csv","review.json"]
                        table_report=json.loads(table_zip.read("review.json"))
                        assert table_report["jlcpcbPreview"]["freshIndependentPosAudit"] is False
                        assert table_report["jlcpcbPreview"]["orderReady"] is False
                        assert table_zip.read("REVIEW_ONLY-JLCPCB-BOM.csv").decode() == compared_report["jlcpcbPreview"]["files"]["REVIEW_ONLY-JLCPCB-BOM.csv"]
                    expect(ep("combined-zip")).to_be_enabled()
                    with evidence_page.expect_download() as combined:
                        ep("combined-zip").click()
                    assert combined.value.suggested_filename == "PCBWB-SHAPED-COMBINED-DO-NOT-ORDER.zip"
                    with zipfile.ZipFile(combined.value.path()) as bundle:
                        manifest=json.loads(bundle.read("combined-review-manifest.json"))
                        assert manifest["orderReady"] is False and manifest["freshGerberAudit"] is False
                        assert any(n.startswith("fabrication-review/plots/") for n in bundle.namelist())
                        assert "fabrication-review/review-manifest.json" in bundle.namelist()
                        assert json.loads(bundle.read("evidence/geometry.json")) == transcribed_geometry
                        for name,entry in manifest["files"].items():
                            data=bundle.read(name)
                            assert entry["bytes"] == len(data) and entry["sha256"] == hashlib.sha256(data).hexdigest()
                    ep("geometry").set_input_files({"name":"geometry.json","mimeType":"application/json","buffer":json.dumps(geometry).encode()})
                    expect(ep("combined-zip")).to_be_disabled()
                    ep("review").click()
                    expect(ep("status")).to_contain_text("参考補正計算完了")
                    expect(ep("observe-datasheets")).to_be_enabled()
                    assert pdf_calls == []
                    ep("observe-datasheets").click()
                    expect(ep("status")).to_contain_text("資料取得記録完了")
                    expect(ep("datasheet-result")).to_contain_text(hashlib.sha256(pdf_bytes).hexdigest())
                    assert pdf_calls == [pdf_url]
                    with evidence_page.expect_download() as pdf_report:
                        ep("report").click()
                    pdf_result=json.loads(Path(pdf_report.value.path()).read_text())["datasheetObservation"]
                    assert pdf_result["datasheetContentVerified"] is False and pdf_result["orderReady"] is False
                    assert all(o["status"]=="pdf-bytes-observed" for o in pdf_result["observations"])
                    ep("form-open").click()
                    expect(ep("report")).to_be_disabled()
                    expect(ep("observe-datasheets")).to_be_disabled()
                    expect(ep("datasheet-result")).to_have_text("")
                    ep("form-cancel").click()
                    ep("evidence-file").set_input_files({"name":"correction.json","mimeType":"application/json","buffer":json.dumps(evidence).encode()})
                    expect(ep("form-open")).to_be_disabled()
                    ep("evidence-file").set_input_files([])
                    expect(ep("form-open")).to_be_enabled()
                    ep("evidence").fill(json.dumps(evidence)+" ")
                    expect(ep("datasheet-result")).to_have_text("")
                    expect(ep("observe-datasheets")).to_be_disabled()
                    expect(ep("supplier-result")).to_have_text("")
                    expect(ep("observe-suppliers")).to_be_disabled()
                    expect(ep("report")).to_be_disabled()
                    evidence_page.close()
                    tampered = True
                    lt("fabrication-shaped-parts").click()
                    expect(lt("fabrication-status")).to_contain_text("内部照合に失敗")
                    assert len(calls) == 4
                    assert json.loads(lt("inspect").text_content()) == before_shaped
                    expect(lt("fabrication-shaped-zone")).to_be_disabled()
                    lt("zone-net").select_option(before_shaped["nets"][0]["name"])
                    lt("zone-layer").select_option("bottom")
                    lt("zone-add").click()
                    expect(lt("status")).to_contain_text("変更反映済み")
                    expect(lt("fabrication-shaped")).to_be_disabled()
                    expect(lt("fabrication-shaped-parts")).to_be_disabled()
                    expect(lt("fabrication-shaped-zone")).to_be_enabled()
                    zoned_shaped = json.loads(lt("inspect").text_content())
                    local_page.unroute("**"+endpoint)
                    endpoint = "/api/shaped-plated-zone-plots"
                    info = {"service":"pcbwb-shaped-plated-zone-plots-v1","orderReady":False,
                            "copperLayers":[2,4],"shapedPlated":True,"assemblyVerified":False,"filledZones":False}
                    local_page.route("**"+endpoint, local_fabrication)
                    lt("fabrication-shaped-zone").click()
                    expect(lt("fabrication-status")).to_contain_text("取得不可")
                    assert len(calls) == 4
                    info["filledZones"] = True
                    lt("fabrication-shaped-zone").click()
                    expect(lt("fabrication-status")).to_contain_text("ハッシュ照合に失敗")
                    assert len(calls) == 5
                    envelope = calls[-1]
                    assert envelope["format"] == "pcbwb-shaped-zone-review" and envelope["version"] == 1
                    assert envelope["design"]["version"] == (2 if layer_count == 4 else 1)
                    assert envelope["design"]["routes"] == before_shaped["routes"]
                    assert envelope["zones"] == zoned_shaped["zones"]
                    assert all("schematic" not in c for c in envelope["design"]["components"])
                    assert json.loads(lt("inspect").text_content()) == zoned_shaped
                    lt("zone-remove").click()
                    expect(lt("fabrication-shaped-zone")).to_be_disabled()
                    expect(lt("fabrication-shaped")).to_be_enabled()
                    lt("route-select").select_option("T1")
                    lt("remove-route").click()
                    expect(lt("fabrication-shaped")).to_be_disabled()
                    expect(lt("fabrication-shaped-parts")).to_be_disabled()
                    # A matching zone makes the candidate requestable, not
                    # connected: the trace gap and ordinary denial must remain.
                    expect(lt("fabrication-shaped-zone")).to_be_disabled()
                    gap_net = next(route["net"] for route in before_shaped["routes"] if route["id"] == "T1")
                    lt("zone-net").select_option(gap_net)
                    lt("zone-add").click()
                    expect(lt("fabrication-shaped-zone")).to_be_enabled()
                    expect(lt("fabrication-shaped")).to_be_disabled()
                    expect(lt("fabrication-shaped-parts")).to_be_disabled()
                    gap_project = json.loads(lt("inspect").text_content())
                    lt("fabrication-shaped-zone").click()
                    expect(lt("fabrication-status")).to_contain_text("ハッシュ照合に失敗")
                    assert len(calls) == 6
                    assert calls[-1]["design"]["routes"] == gap_project["routes"]
                    assert calls[-1]["zones"] == gap_project["zones"]
                    assert json.loads(lt("inspect").text_content()) == gap_project
                    lt("zone-remove").click()
                    expect(lt("fabrication-shaped-zone")).to_be_disabled()
                finally:
                    local_page.unroute("**/api/manufacturing-capabilities")
                    local_page.unroute("**"+endpoint)
            # Explicit destructive controls use the shared model; no hidden cascading deletes.
            for layer_count in (2,4):
                lt("load").set_input_files({"name":"local-removal.json","mimeType":"application/json","buffer":json.dumps(local_doc).encode()})
                expect(lt("status")).to_contain_text("変更反映済み")
                if layer_count == 4:
                    lt("upgrade-four").click()
                    expect(lt("upgrade-four")).to_be_disabled()
                lt("ref-select").select_option("J1")
                expect(lt("remove-ref")).to_be_disabled()
                expect(lt("disconnect")).to_be_disabled()
                lt("route-select").select_option("T1")
                before_width = json.loads(lt("inspect").text_content())
                old_width = before_width["routes"][0]["width"]
                expect(lt("edit-route-width")).to_have_value(str(old_width))
                lt("edit-route-width").fill("0.35")
                lt("update-route-width").click()
                expect(lt("status")).to_contain_text("変更反映済み")
                expected_width = json.loads(json.dumps(before_width))
                expected_width["routes"][0]["width"] = 0.35
                assert json.loads(lt("inspect").text_content()) == expected_width
                assert all(float(s.get_attribute("stroke-width")) == 0.35 for s in lt("preview").locator("[data-local-segment]").all())
                lt("edit-route-width").fill("0.01")
                lt("update-route-width").click()
                expect(lt("status")).to_contain_text("以前の設計を保持")
                assert json.loads(lt("inspect").text_content()) == expected_width
                assert json.loads(lt("edit-route-points").input_value()) == expected_width["routes"][0]["waypoints"]
                new_layer = "inner2" if layer_count == 4 else "bottom"
                lt("edit-route-layer").select_option(new_layer)
                lt("edit-route-points").fill('[{"x":0,"y":3}]')
                lt("update-route-geometry").click()
                expect(lt("status")).to_contain_text("変更反映済み")
                expected_path = json.loads(json.dumps(expected_width))
                expected_path["routes"][0].update(layer=new_layer,waypoints=[{"x":0,"y":3}])
                assert json.loads(lt("inspect").text_content()) == expected_path
                expect(lt("preview").locator("[data-local-segment]")).to_have_count(2)
                lt("edit-route-points").fill('[{"x":99,"y":3}]')
                lt("update-route-geometry").click()
                expect(lt("status")).to_contain_text("以前の設計を保持")
                assert json.loads(lt("inspect").text_content()) == expected_path
                lt("mode").select_option("edit-route")
                handle = lt("preview").locator('[data-local-route-point="0"]')
                expect(handle).to_have_count(1)
                handle.click()
                expect(handle).to_have_attribute("aria-pressed", "true")
                lt("cancel").click()
                expect(handle).to_have_attribute("aria-pressed", "false")
                assert json.loads(lt("inspect").text_content()) == expected_path
                handle.click()
                xy = lt("preview").evaluate("(svg) => {const p=new DOMPoint(1,-4).matrixTransform(svg.getScreenCTM());return {x:p.x,y:p.y}}")
                local_page.mouse.click(xy["x"],xy["y"])
                expect(lt("status")).to_contain_text("変更反映済み")
                expected_path["routes"][0]["waypoints"] = [{"x":1,"y":4}]
                assert json.loads(lt("inspect").text_content()) == expected_path
                expect(handle).to_have_attribute("aria-pressed","false")
                expect(handle).to_have_attribute("cx","1")
                expect(handle).to_have_attribute("cy","-4")
                lt("mode").select_option("insert-route")
                handle.click()
                xy = lt("preview").evaluate("(svg) => {const p=new DOMPoint(3,-4).matrixTransform(svg.getScreenCTM());return {x:p.x,y:p.y}}")
                local_page.mouse.click(xy["x"],xy["y"])
                expect(lt("status")).to_contain_text("変更反映済み")
                expected_path["routes"][0]["waypoints"].append({"x":3,"y":4})
                assert json.loads(lt("inspect").text_content()) == expected_path
                lt("mode").select_option("edit-route")
                lt("preview").locator('[data-local-route-point="1"]').click()
                expect(lt("remove-point")).to_be_enabled()
                lt("remove-point").click()
                expected_path["routes"][0]["waypoints"].pop()
                assert json.loads(lt("inspect").text_content()) == expected_path
                expect(lt("remove-point")).to_be_disabled()
                lt("mode").select_option("connect")
                expect(handle).to_have_count(0)
                lt("remove-route").click()
                expect(lt("update-route-width")).to_be_disabled()
                expect(lt("update-route-geometry")).to_be_disabled()
                expect(lt("preview").locator("[data-local-segment]")).to_have_count(0)
                expect(lt("preview").locator("[data-local-ratline]")).to_have_count(1)
                expect(lt("fabrication")).to_be_disabled()
                expect(lt("remove-ref")).to_be_disabled()
                expect(lt("disconnect")).to_be_enabled()
                lt("disconnect").click()
                expect(lt("preview").locator("[data-local-ratline]")).to_have_count(0)
                expect(lt("remove-ref")).to_be_enabled()
                lt("remove-ref").click()
                expect(schematic.locator('[data-ref="J1"]')).to_have_count(0)
                expect(lt("preview").locator('[data-local-pad^="J1:"]')).to_have_count(0)
                removed = json.loads(lt("inspect").text_content())
                assert [c["ref"] for c in removed["components"]] == ["J2"]
                assert removed["localParts"] == original["localParts"]
                assert removed["routes"] == []
                assert local_page.evaluate("(k)=>localStorage.getItem(k)", KEY) == initial_storage
            lt("load").set_input_files({"name":"local-restore.json","mimeType":"application/json","buffer":json.dumps(local_doc).encode()})
            expect(lt("status")).to_contain_text("変更反映済み")
            local_edit([{"type":"remove-route","id":"T1"},{"type":"remove-component","ref":"J1"}])
            expect(lt("status")).to_contain_text("以前の設計を保持")
            with local_page.expect_download() as output:
                lt("save").click()
            assert json.loads(Path(output.value.path()).read_text()) == local_doc
            with local_page.expect_download() as output:
                lt("board").click()
            assert "thru_hole" in Path(output.value.path()).read_text()
            lt("new").click()
            expect(lt("board")).to_be_disabled()
            expect(lt("parts-review")).to_be_disabled()
            expect(lt("placement-review")).to_be_disabled()
            expect(lt("fabrication-parts")).to_be_disabled()
            lt("load").set_input_files({"name":"local.json","mimeType":"application/json","buffer":json.dumps(local_doc).encode()})
            expect(lt("board")).to_be_enabled()
            # Use graphical pins for a second net and route; validate against the same JSON.
            lt("mode").select_option("connect")
            lt("preview").locator('[data-local-pad="J1:2"]').click()
            lt("preview").locator('[data-local-pad="J2:2"]').click()
            expect(lt("preview").locator("[data-local-ratline]")).to_have_count(1)
            lt("mode").select_option("route")
            lt("preview").locator('[data-local-pad="J1:2"]').click()
            lt("preview").locator('[data-local-pad="J2:2"]').click()
            expect(lt("preview").locator("[data-local-segment]")).to_have_count(2)
            expect(lt("preview").locator("[data-local-ratline]")).to_have_count(0)
            with local_page.expect_download() as output:
                lt("save").click()
            graphical = json.loads(Path(output.value.path()).read_text())
            assert len(graphical["project"]["routes"]) == 2
            assert graphical["project"]["components"] == local_doc["project"]["components"]
            assert graphical["localParts"] == local_doc["localParts"]
            lt("mode").select_option("move")
            lt("preview").locator('[data-local-pad="J1:2"]').click()
            point = lt("preview").evaluate("(s)=>{const p=new DOMPoint(0,5).matrixTransform(s.getScreenCTM());return {x:p.x,y:p.y}}")
            local_page.mouse.click(point["x"],point["y"])
            # The validator blocks movement of a routed component.
            expect(lt("status")).to_contain_text("以前の設計を保持")
            lt("cancel").click()
            with local_page.expect_download() as output:
                lt("save").click()
            assert json.loads(Path(output.value.path()).read_text()) == graphical
            # A physical route blocks electrical detach; drawing-only edits retain copper.
            schematic.locator('[data-ref="J1"] [data-pin="1"]').press("Shift+Delete")
            expect(lt("status")).to_contain_text("以前の設計を保持")
            local_edit([{"type":"update-schematic-wire","id":"W1","waypoints":[{"x":9,"y":4}]}])
            expect(schematic.locator('[data-schematic-waypoint="W1:0"]')).to_have_count(1)
            schematic.locator('[data-schematic-wire="W1"]').press("Delete")
            expect(schematic.locator('[data-schematic-wire="W1"]')).to_have_count(0)
            with local_page.expect_download() as output:
                lt("save").click()
            drawing = json.loads(Path(output.value.path()).read_text())
            assert drawing["project"]["routes"] == graphical["project"]["routes"]
            assert [n["pins"] for n in drawing["project"]["nets"]] == [n["pins"] for n in graphical["project"]["nets"]]
            assert drawing["project"]["components"] == graphical["project"]["components"]
            assert local_page.evaluate("(k)=>localStorage.getItem(k)", KEY) == initial_storage
            # Logical export/import is a new unrouted working copy, not a physical reload.
            with local_page.expect_download() as output:
                lt("logical").click()
            bundle = json.loads(Path(output.value.path()).read_text())
            assert bundle["format"] == "pcbwb-local-tht-logical-bundle"
            assert bundle["orderReady"] is False
            assert "@local-tht/" not in json.dumps(bundle)
            def upload_logical(data):
                lt("load").set_input_files({"name": "logical.json", "mimeType": "application/json",
                                            "buffer": json.dumps(data).encode()})
            upload_logical(dict(bundle, orderReady=True))
            expect(lt("status")).to_contain_text("読込拒否")
            with local_page.expect_download() as output:
                lt("save").click()
            assert json.loads(Path(output.value.path()).read_text()) == drawing
            upload_logical(bundle)
            expect(lt("status")).to_contain_text("仮配置・PCB配線なし")
            with local_page.expect_download() as output:
                lt("save").click()
            logical_copy = json.loads(Path(output.value.path()).read_text())
            assert logical_copy["project"]["routes"] == []
            expect(lt("fabrication")).to_be_disabled()
            assert [n["pins"] for n in logical_copy["project"]["nets"]] == [n["pins"] for n in drawing["project"]["nets"]]
            with local_page.expect_download() as output:
                lt("logical").click()
            assert json.loads(Path(output.value.path()).read_text()) == bundle
            assert local_page.evaluate("(k)=>localStorage.getItem(k)", KEY) == initial_storage

            # Form-only mixed shape registration, atomic rejection and export denial.
            lt("new").click()
            lt("part-id").fill("shaped-header")
            lt("part-count").select_option("3")
            for pin,y,shape,width,height,drill in [
                ("1",-3,"rect",2,1.6,1),("2",0,"oval",1.6,2.4,.8),("3",3,"circle",1.8,1.8,1)
            ]:
                fields=lt("part-pads")
                fields.get_by_label("Pin "+pin+" shape",exact=True).select_option(shape)
                for key,value in [("x",0),("y",y),("diameter",width),("drill",drill)]:
                    fields.get_by_label("Pin "+pin+" "+key+" mm",exact=True).fill(str(value))
                height_input=fields.get_by_label("Pin "+pin+" height mm",exact=True)
                if shape=="circle":
                    expect(height_input).to_be_disabled()
                else:
                    height_input.fill(str(height))
            lt("part-pads").get_by_label("Pin 2 height mm",exact=True).fill("")
            lt("register").click()
            expect(lt("status")).to_contain_text("以前の設計を保持")
            expect(lt("part-picker").locator("option")).to_have_count(1)
            lt("part-pads").get_by_label("Pin 2 height mm",exact=True).fill("2.4")
            lt("register").click()
            expect(lt("part-picker")).to_have_value("shaped-header")
            lt("part-x").fill("-8")
            lt("part-place").click()
            lt("part-x").fill("8")
            lt("part-place").click()
            local_edit([{"type":"connect-pins","from":start,"to":end,"waypoints":[]},
                        {"type":"add-route","from":start,"to":end,"layer":"bottom","width":.25,"waypoints":[]}])
            expect(lt("status")).to_contain_text("変更反映済み")
            expect(lt("board")).to_be_disabled()
            expect(lt("fabrication")).to_be_disabled()
            expect(lt("fabrication-parts")).to_be_disabled()
            with local_page.expect_download() as output:
                lt("save").click()
            shaped_doc=json.loads(Path(output.value.path()).read_text())
            shaped_ref=shaped_doc["localParts"][0]["reference"]
            assert shaped_ref["format"]=="pcbwb-shaped-tht-reference"
            assert [p["shape"] for p in shaped_ref["pads"]]==["rect","oval","circle"]
            assert [(p["width"],p["height"]) for p in shaped_ref["pads"]]==[(2,1.6),(1.6,2.4),(1.8,1.8)]
            assert shaped_doc["project"]["routes"][0]["layer"]=="bottom"
            assert local_page.evaluate("(k)=>localStorage.getItem(k)", KEY)==initial_storage
            local_context.close()
            assert not errors, errors
            browser.close()
            print("Chromium editor smoke: placement, pin connection, via routing, rejection, undo, persistence and JSON roundtrip passed")
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


if __name__ == "__main__":
    run()
