"""Chromium regression against built static site; no user storage or external network."""
import functools
import http.server
import json
from pathlib import Path
import threading
import subprocess
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]

def run():
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0),
        functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT / "dist"))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(accept_downloads=True)
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(f"http://127.0.0.1:{server.server_port}/round-tht-editor.html")
            expect(page.locator("#status")).to_contain_text("形状検証済み")
            expect(page.locator("[data-pad]")).to_have_count(4)
            expect(page.locator("[data-drill]")).to_have_count(4)
            expect(page.locator("line[data-layer=bottom]")).to_have_count(1)
            page.locator("#layer").select_option("bottom")
            expect(page.locator("line[data-layer=top]")).to_have_count(0)
            expect(page.locator("[data-pad]")).to_have_count(4)
            page.locator("#example-mixed").click()
            expect(page.locator("[data-pad]")).to_have_count(2)
            page.locator("#layer").select_option("all")
            expect(page.locator("[data-pad]")).to_have_count(4)
            expect(page.locator("[data-drill]")).to_have_count(2)
            # Real reference selection uses the same transactional edit path.
            registered_before = json.loads(page.locator("#input").input_value())
            for code, count, drill in [("C158012", 2, 1), ("C144395", 4, 0.9)]:
                page.locator("#registered-tht").select_option(code)
                page.locator("#component-new-ref").fill("J9")
                page.locator("#component-x").fill("0")
                page.locator("#component-y").fill("7")
                page.locator("#registered-tht-add").click()
                registered = json.loads(page.locator("#input").input_value())
                assert registered["nets"] == registered_before["nets"] and registered["routes"] == registered_before["routes"]
                assert len(registered["components"][-1]["reference"]["pads"]) == count
                assert all(p["drill"] == drill for p in registered["components"][-1]["reference"]["pads"])
                expect(page.locator("[data-drill]")).to_have_count(2 + count)
                page.locator("#registered-tht-add").click()
                expect(page.locator("#component-status")).to_contain_text("変更を拒否")
                assert json.loads(page.locator("#input").input_value()) == registered
                page.locator("#component-remove").click()
                assert json.loads(page.locator("#input").input_value()) == registered_before
            # New independent geometry, not a registered part or a duplicate.
            page.locator("#explicit-part-panel summary").click()
            custom = dict(registered_before["components"][0]["reference"])
            custom["manufacturerPart"] = "Synthetic three-pin custom"
            custom["pads"] = [{"pin": str(i+1), "x": i*2.5-2.5, "y": 0, "diameter": 1.8, "drill": 1.0} for i in range(3)]
            page.locator("#explicit-part-json").fill(json.dumps(custom))
            page.locator("#component-new-ref").fill("J9")
            page.locator("#component-x").fill("0")
            page.locator("#component-y").fill("7")
            page.locator("#explicit-part-add").click()
            created = json.loads(page.locator("#input").input_value())
            assert created["components"][-1]["reference"] == custom
            assert created["nets"] == registered_before["nets"] and created["routes"] == registered_before["routes"]
            expect(page.locator("[data-drill]")).to_have_count(5)
            with page.expect_download() as custom_board:
                page.locator("#board").click()
            assert Path(custom_board.value.path()).read_text(encoding="utf8").count("thru_hole circle") == 5
            page.locator("#component-remove").click()
            assert json.loads(page.locator("#input").input_value()) == registered_before
            page.locator("#component-x").fill("14.75")
            page.locator("#explicit-part-add").click()
            expect(page.locator("#component-status")).to_contain_text("変更を拒否")
            assert json.loads(page.locator("#input").input_value()) == registered_before
            page.locator("#component-x").fill("0")
            page.locator("#explicit-part-json").fill(json.dumps(dict(custom, orderReady=True)))
            page.locator("#explicit-part-add").click()
            expect(page.locator("#component-status")).to_contain_text("変更を拒否")
            assert json.loads(page.locator("#input").input_value()) == registered_before
            # SMD reference works through the same path, without changing the original.
            smd_ref = registered_before["components"][1]["reference"]
            page.locator("#explicit-part-json").fill(json.dumps(smd_ref))
            page.locator("#explicit-part-add").click()
            expect(page.locator("[data-pad]")).to_have_count(6)
            page.locator("#component-remove").click()
            assert json.loads(page.locator("#input").input_value()) == registered_before
            page.locator("#explicit-part-panel summary").click()
            # Graphical logical-net edit: click a plated hole and an SMD pad, then connect.
            before_net = json.loads(page.locator("#input").input_value())
            page.locator("#net-pick-a").click()
            page.locator('[data-drill="J1:2"]').click()
            page.locator("#net-pick-b").click()
            page.locator('[data-pad="R1:2"]').click()
            page.locator("#net-name").fill("NEW")
            page.locator("#net-connect").click()
            connected = json.loads(page.locator("#input").input_value())
            assert connected["nets"][-1] == {"name": "NEW", "pins": [{"ref": "J1", "pin": "2"}, {"ref": "R1", "pin": "2"}]}
            assert connected["routes"] == before_net["routes"]
            expect(page.locator('[data-ratline="NEW"]')).to_have_count(1)
            page.locator("#route-layer").select_option("bottom")
            page.locator("#route-add").click()
            expect(page.locator("#route-status")).to_contain_text("変更を拒否")
            assert json.loads(page.locator("#input").input_value()) == connected
            page.locator("#route-layer").select_option("top")
            page.locator("#route-add").click()
            expect(page.locator('[data-ratline="NEW"]')).to_have_count(0)
            routed = json.loads(page.locator("#input").input_value())
            assert routed["routes"][-1] == {"id":"T2","net":"NEW","from":{"ref":"J1","pin":"2"},"to":{"ref":"R1","pin":"2"},"layer":"top","width":0.3,"waypoints":[]}
            assert routed["nets"] == connected["nets"]
            page.locator("#route-select").select_option("T2")
            page.locator("#route-remove").click()
            expect(page.locator('[data-ratline="NEW"]')).to_have_count(1)
            assert json.loads(page.locator("#input").input_value()) == connected
            page.locator("#net-pin-a").select_option('{"ref":"J1","pin":"1"}')
            page.locator("#net-connect").click()
            expect(page.locator("#net-status")).to_contain_text("変更を拒否")
            assert json.loads(page.locator("#input").input_value()) == connected
            page.locator("#net-disconnect").click()
            expect(page.locator("#net-status")).to_contain_text("変更を拒否")
            page.locator("#net-cascade").check()
            page.locator("#net-pin-a").select_option('{"ref":"J1","pin":"2"}')
            expect(page.locator("#net-cascade")).not_to_be_checked()
            page.locator("#net-pin-a").select_option('{"ref":"J1","pin":"1"}')
            page.locator("#net-cascade").check()
            page.locator("#net-disconnect").click()
            assert json.loads(page.locator("#input").input_value())["routes"] == []
            page.locator("#example-mixed").click()
            page.locator("#net-pick-a").click()
            page.keyboard.press("Escape")
            expect(page.locator("#net-pick-a")).to_have_attribute("aria-pressed", "false")
            # Add an unconnected copy without changing existing connectivity; remove it again.
            before = json.loads(page.locator("#input").input_value())
            page.locator("#placement-ref").select_option("J1")
            page.locator("#component-new-ref").fill("J3")
            page.locator("#component-x").fill("-9")
            page.locator("#component-y").fill("-6")
            page.locator("#component-add").click()
            added = json.loads(page.locator("#input").input_value())
            assert len(added["components"]) == 3
            assert added["components"][-1]["ref"] == "J3"
            assert added["components"][-1]["reference"] == before["components"][0]["reference"]
            assert added["nets"] == before["nets"] and added["routes"] == before["routes"]
            expect(page.locator("#placement-ref")).to_have_value("J3")
            expect(page.locator("[data-drill]")).to_have_count(4)
            page.locator("#component-add").click()
            expect(page.locator("#component-status")).to_contain_text("変更を拒否")
            assert json.loads(page.locator("#input").input_value()) == added
            page.locator("#component-remove").click()
            assert json.loads(page.locator("#input").input_value()) == before
            page.locator("#placement-ref").select_option("R1")
            page.locator("#component-remove").click()
            expect(page.locator("#component-status")).to_contain_text("変更を拒否")
            assert json.loads(page.locator("#input").input_value()) == before
            page.locator("#component-cascade").check()
            page.locator("#component-remove").click()
            removed = json.loads(page.locator("#input").input_value())
            assert [c["ref"] for c in removed["components"]] == ["J1"]
            assert removed["routes"] == [] and removed["nets"][0]["pins"] == [{"ref": "J1", "pin": "1"}]
            expect(page.locator("#component-cascade")).not_to_be_checked()
            # The last connected component still requires explicit cascade.
            page.locator("#component-remove").click()
            expect(page.locator("#component-status")).to_contain_text("変更を拒否")
            assert json.loads(page.locator("#input").input_value()) == removed
            page.locator("#component-cascade").check()
            page.locator("#component-remove").click()
            empty = json.loads(page.locator("#input").input_value())
            assert empty["board"] == removed["board"]
            assert empty["components"] == empty["nets"] == empty["routes"] == []
            expect(page.locator("#save")).to_be_enabled()
            expect(page.locator("#board")).to_be_disabled()
            expect(page.locator("#component-remove")).to_be_disabled()
            expect(page.locator("#net-connect")).to_be_disabled()
            expect(page.locator("#route-add")).to_be_disabled()
            expect(page.locator("#explicit-part-add")).to_be_enabled()
            page.locator("#example-mixed").click()
            # Explicit one-shot placement on the SVG, transformed through its actual viewport.
            page.locator("#placement-ref").select_option("J1")
            page.locator("#placement-move").click()
            def board_click(x, y):
                page.locator("#preview").scroll_into_view_if_needed()
                point = page.locator("#preview").evaluate(
                    "(el, p) => {const q=new DOMPoint(p[0],-p[1]).matrixTransform(el.getScreenCTM());return {x:q.x,y:q.y}}", [x, y])
                page.mouse.click(point["x"], point["y"])
            # Placement and waypoint tools must be mutually exclusive.
            page.locator("#route-select").select_option("T1")
            page.locator("#route-waypoint-add").click()
            expect(page.locator("#placement-move")).to_have_attribute("aria-pressed", "false")
            original = json.loads(page.locator("#input").input_value())
            board_click(0, 4.25)
            bent = json.loads(page.locator("#input").input_value())
            assert bent["routes"][0]["waypoints"] == [{"x": 0, "y": 4.25}]
            assert bent["nets"] == original["nets"]
            expect(page.locator("[data-waypoint]")).to_have_count(1)
            expect(page.locator("line[data-layer=top]")).to_have_count(2)
            page.locator("#route-waypoint-add").click()
            board_click(0, 4.25)
            expect(page.locator("#route-status")).to_contain_text("変更を拒否")
            assert json.loads(page.locator("#input").input_value()) == bent
            page.locator("#route-waypoint-add").click()
            board_click(15, 0)
            expect(page.locator("#route-status")).to_contain_text("変更を拒否")
            assert json.loads(page.locator("#input").input_value()) == bent
            page.locator("#route-waypoint-add").click()
            page.keyboard.press("Escape")
            board_click(0, 2)
            assert json.loads(page.locator("#input").input_value()) == bent
            page.locator("#route-waypoint-remove").click()
            assert json.loads(page.locator("#input").input_value()) == original
            expect(page.locator("[data-waypoint]")).to_have_count(0)
            page.locator("#placement-move").click()
            board_click(-4.25, 3)
            moved = json.loads(page.locator("#input").input_value())
            assert moved["components"][0]["pcb"] == {"x": -4.25, "y": 3, "rotation": 90}
            expect(page.locator("#placement-move")).to_have_attribute("aria-pressed", "false")
            expect(page.locator('[data-pad="J1:1"]')).to_have_attribute("cy", "-3")
            page.locator("#placement-rotate").click()
            rotated = json.loads(page.locator("#input").input_value())
            assert rotated["components"][0]["pcb"]["rotation"] == 180
            assert rotated["nets"] == moved["nets"] and rotated["routes"] == moved["routes"]
            expect(page.locator('[data-drill="J1:1"]')).to_have_attribute("cx", "-4.25")
            # Near the edge the rotated pad extends outside the board; reject without changing downloads.
            page.locator("#placement-move").click()
            board_click(14.75, 0)
            expect(page.locator("#placement-status")).to_contain_text("配置変更を拒否")
            assert json.loads(page.locator("#input").input_value()) == rotated
            expect(page.locator("#save")).to_be_enabled()
            page.locator("#placement-move").click()
            page.keyboard.press("Escape")
            board_click(0, 0)
            assert json.loads(page.locator("#input").input_value()) == rotated
            text = page.locator("#input").input_value()
            data = json.loads(text)
            data["routes"][0]["layer"] = "bottom"
            page.locator("#input").fill(json.dumps(data))
            expect(page.locator("#save")).to_be_disabled()
            expect(page.locator("#placement-ref")).to_be_disabled()
            expect(page.locator("#placement-move")).to_be_disabled()
            expect(page.locator("#component-add")).to_be_disabled()
            expect(page.locator("#explicit-part-add")).to_be_disabled()
            expect(page.locator("#component-remove")).to_be_disabled()
            expect(page.locator("#net-connect")).to_be_disabled()
            expect(page.locator("#net-pick-a")).to_be_disabled()
            expect(page.locator("#route-add")).to_be_disabled()
            expect(page.locator("#route-remove")).to_be_disabled()
            expect(page.locator("#route-waypoint-add")).to_be_disabled()
            expect(page.locator("#route-waypoint-remove")).to_be_disabled()
            expect(page.locator("#board")).to_be_disabled()
            page.locator("#validate").click()
            expect(page.locator("#status")).to_contain_text("検証失敗")
            expect(page.locator("[data-pad]")).to_have_count(0)
            page.locator("#file").set_input_files({"name": "valid.json", "mimeType": "application/json", "buffer": text.encode()})
            expect(page.locator("#status")).to_contain_text("形状検証済み")
            with page.expect_download() as result:
                page.locator("#save").click()
            assert json.loads(Path(result.value.path()).read_text(encoding="utf8")) == json.loads(text)
            with page.expect_download() as result:
                page.locator("#board").click()
            assert result.value.suggested_filename.startswith("DO_NOT_ORDER-")
            board = Path(result.value.path()).read_text(encoding="utf8")
            assert board.count("thru_hole circle") == 2
            assert board.count(" smd rect") == 2
            # Copy a conventional copper-free project using explicit geometry snapshots.
            page.locator("#example-mixed").click()
            sample = json.loads(page.locator("#input").input_value())
            tht, smd = sample["components"]
            pos1 = {"x": -6, "y": 0, "rotation": 90}
            pos2 = {"x": 6, "y": 0, "rotation": 0}
            ordinary = {"schemaVersion": 1, "name": "Migration coupon",
                        "board": {"width": 30, "height": 25},
                        "components": [{"ref": ref, "lcsc": smd["reference"]["lcsc"], "pcb": pos,
                                        "schematic": pos} for ref, pos in [("R1", pos1), ("R2", pos2)]],
                        "nets": [{"name": "N1", "pins": [{"ref": "R1", "pin": "1"}, {"ref": "R2", "pin": "2"}]}]}
            reference = smd["reference"]
            migration = {"format": "pcbwb-round-tht-import", "version": 1, "project": ordinary,
                         "catalog": {"version": 1, "parts": [{"lcsc": reference["lcsc"], "kind": "resistor",
                             "manufacturerPart": reference["manufacturerPart"], "package": reference["package"], "assembly": "smd"}]},
                         "references": [{"ref": ref, "reference": reference} for ref in ["R1", "R2"]],
                         "additionalTht": [{**tht, "pcb": {"x": 0, "y": 5, "rotation": 0}}]}
            page.locator("details summary").first.click()
            def import_copy(bundle):
                page.locator("#migration-file").set_input_files({"name": "migration.json", "mimeType": "application/json", "buffer": json.dumps(bundle).encode()})
            import_copy(migration)
            expect(page.locator("#migration-status")).to_contain_text("コピー完了")
            migrated = json.loads(page.locator("#input").input_value())
            assert migrated["nets"] == ordinary["nets"]
            assert migrated["routes"] == []
            assert [c["ref"] for c in migrated["components"]] == ["R1", "R2", "J1"]
            assert migrated["components"][0]["pcb"] == pos1
            expect(page.locator("[data-pad]")).to_have_count(6)
            expect(page.locator("[data-drill]")).to_have_count(2)
            expect(page.locator('[data-ratline="N1"]')).to_have_count(1)
            # Unsupported existing copper cannot silently disappear.
            migration["project"]["routes"] = [{}]
            import_copy(migration)
            expect(page.locator("#migration-status")).to_contain_text("コピー拒否")
            assert json.loads(page.locator("#input").input_value()) == migrated
            expect(page.locator("#save")).to_be_enabled()
            expect(page.locator("#board")).to_be_enabled()
            # Version 2 preserves explicitly matched existing planar traces.
            migration["version"] = 2
            migration["footprints"] = {"parts": {reference["lcsc"]: {"pads": reference["pads"]}}}
            migration["project"]["routes"] = [{"id": "T1", "net": "N1", "layer": "top", "width": 0.3,
                "from": {"ref": "R1", "pin": "1"}, "to": {"ref": "R2", "pin": "2"},
                "waypoints": [{"x": -3, "y": -3}, {"x": 3, "y": -3}]}]
            import_copy(migration)
            expect(page.locator("#migration-status")).to_contain_text("コピー完了")
            routed = json.loads(page.locator("#input").input_value())
            assert routed["routes"] == migration["project"]["routes"]
            expect(page.locator('#preview line[data-layer="top"]')).to_have_count(3)
            expect(page.locator('[data-ratline="N1"]')).to_have_count(0)
            with page.expect_download() as result:
                page.locator("#board").click()
            assert result.value.suggested_filename.startswith("DO_NOT_ORDER-")
            assert Path(result.value.path()).read_text(encoding="utf8").count("(segment ") == 3
            migration["footprints"]["parts"][reference["lcsc"]]["pads"] = []
            import_copy(migration)
            expect(page.locator("#migration-status")).to_contain_text("コピー拒否")
            assert json.loads(page.locator("#input").input_value()) == routed
            # Blank board creation, resize and SMD-first construction.
            page.locator("#draft-width").fill("40")
            page.locator("#draft-height").fill("35")
            page.once("dialog", lambda dialog: dialog.dismiss())
            page.locator("#new-blank").click()
            assert json.loads(page.locator("#input").input_value()) == routed
            expect(page.locator("#board")).to_be_enabled()
            page.once("dialog", lambda dialog: dialog.accept())
            page.locator("#new-blank").click()
            blank = json.loads(page.locator("#input").input_value())
            assert blank["board"] == {"width": 40, "height": 35}
            assert blank["components"] == blank["nets"] == blank["routes"] == []
            expect(page.locator("#save")).to_be_enabled()
            expect(page.locator("#board")).to_be_disabled()
            expect(page.locator("[data-pad]")).to_have_count(0)
            expect(page.locator("#net-pin-a")).to_be_disabled()
            expect(page.locator("#net-pick-a")).to_be_disabled()
            expect(page.locator("#route-add")).to_be_disabled()
            expect(page.locator("#route-select")).to_be_disabled()
            if not page.locator("#explicit-part-panel").evaluate("(el) => el.open"):
                page.locator("#explicit-part-panel summary").click()
            page.locator("#explicit-part-json").fill(json.dumps(reference))
            page.locator("#component-new-ref").fill("R8")
            page.locator("#component-x").fill("6")
            page.locator("#component-y").fill("0")
            page.locator("#explicit-part-add").click()
            expect(page.locator("[data-pad]")).to_have_count(2)
            expect(page.locator("#board")).to_be_disabled()
            page.locator("#explicit-part-json").fill(json.dumps(tht["reference"]))
            page.locator("#component-new-ref").fill("J8")
            page.locator("#component-x").fill("-6")
            page.locator("#explicit-part-add").click()
            expect(page.locator("#board")).to_be_enabled()
            expect(page.locator("[data-pad]")).to_have_count(4)
            # Resize a board with actual copper and logical connectivity, not just placements.
            page.locator("#net-pin-a").select_option('{"ref":"J8","pin":"1"}')
            page.locator("#net-pin-b").select_option('{"ref":"R8","pin":"1"}')
            page.locator("#net-name").fill("RESIZE")
            page.locator("#net-connect").click()
            page.locator("#route-layer").select_option("top")
            page.locator("#route-add").click()
            authored = json.loads(page.locator("#input").input_value())
            assert len(authored["nets"]) == len(authored["routes"]) == 1
            page.locator("#draft-width").fill("5")
            page.locator("#resize-board").click()
            expect(page.locator("#board-settings-status")).to_contain_text("変更を拒否")
            assert json.loads(page.locator("#input").input_value()) == authored
            page.locator("#draft-width").fill("30")
            page.locator("#draft-height").fill("25")
            page.locator("#resize-board").click()
            resized = json.loads(page.locator("#input").input_value())
            assert resized["board"] == {"width": 30, "height": 25}
            assert resized["components"] == authored["components"]
            assert resized["nets"] == authored["nets"] and resized["routes"] == authored["routes"]
            # Removing the final THT with explicit cascade leaves a valid SMD-only draft.
            page.locator("#placement-ref").select_option("J8")
            page.locator("#component-cascade").check()
            page.locator("#component-remove").click()
            smd_only = json.loads(page.locator("#input").input_value())
            assert [c["ref"] for c in smd_only["components"]] == ["R8"]
            assert smd_only["routes"] == []
            assert smd_only["nets"] == [{"name": "RESIZE", "pins": [{"ref": "R8", "pin": "1"}]}]
            expect(page.locator("#save")).to_be_enabled()
            expect(page.locator("#board")).to_be_disabled()
            expect(page.locator("#route-select")).to_be_disabled()
            assert page.evaluate("localStorage.length") == 0
            # Use actual real-IC fixtures, not hand-coded duplicate geometry.
            fixture_code = """import {readFileSync} from 'node:fs';
import {functionalShapedFixtures} from './tests/fixtures/shaped-functional-circuits.mjs';
const read=p=>JSON.parse(readFileSync(p,'utf8'));
console.log(JSON.stringify(functionalShapedFixtures(read('tests/fixtures/ti-independent-land-patterns.json'),read('tests/fixtures/uniroyal-independent-land-pattern.json'))));"""
            fixtures = json.loads(subprocess.check_output(
                ["node", "--input-type=module", "-e", fixture_code], cwd=ROOT, text=True))
            page.locator('a[href="shaped-circuit-block-editor.html"]').click()
            # Author a real drawing-based reference without a preexisting JSON file.
            page.get_by_text("メーカー図面から対称2列SMDランドを作成（SOIC・SSOP・TSSOP等）", exact=True).click()
            for layers in ("2", "4"):
                page.locator("#layers").select_option(layers)
                if page.locator("#current").input_value():
                    page.once("dialog", lambda dialog: dialog.accept())
                page.locator("#new").click()
                empty = json.loads(page.locator("#current").input_value())
                page.locator("#dual-row-example").click()
                data = json.loads(page.locator("#dual-row-input").input_value())
                assert data["lcsc"] == "C6807" and data["pinCount"] == 14
                page.locator("#dual-row-register").click()
                expect(page.locator("#library-count")).to_have_text("1")
                assert json.loads(page.locator("#current").input_value()) == empty
                page.locator("#dual-row-input").fill(json.dumps({**data, "pitch": 0.1}))
                page.locator("#dual-row-register").click()
                expect(page.locator("#status")).to_contain_text("参照作成を拒否")
                expect(page.locator("#library-count")).to_have_text("1")
                page.locator("#component-library").select_option("0")
                page.locator("#component-ref").fill("U1")
                page.locator("#component-rotation").select_option("90" if layers == "4" else "0")
                page.locator("#add-component").click()
                expect(page.locator("#status")).to_contain_text("部品を追加しました")
                current = json.loads(page.locator("#current").input_value())
                pads = current["components"][0]["reference"]["pads"]
                assert len(pads) == 14
                assert (pads[0]["x"], pads[0]["y"]) == (-2.9, 1.95)
                assert (pads[-1]["x"], pads[-1]["y"]) == (2.9, 1.95)
                expect(page.locator("#block-preview [data-pad]")).to_have_count(14)
                assert current["nets"] == [] and current["routes"] == []
                page.locator("#library-clear").click()
                expect(page.locator("#library-count")).to_have_text("0")
                assert json.loads(page.locator("#current").input_value()) == current
            for fixture in fixtures:
                doc = fixture["doc"]
                page.locator("#width").fill(str(doc["board"]["width"]))
                page.locator("#height").fill(str(doc["board"]["height"]))
                page.locator("#layers").select_option("4" if doc["version"] == 2 else "2")
                page.once("dialog", lambda dialog: dialog.accept()) if page.locator("#current").input_value() else None
                page.locator("#new").click()
                expect(page.locator("#review-handoff")).to_be_disabled()
                for key in ("components", "nets", "routes"):
                    block = {k: doc[k] if k == key else [] for k in ("components", "nets", "routes")}
                    if key == "routes":
                        first_route = doc["routes"][0]
                        for pin in (first_route["from"], first_route["to"]):
                            page.locator('#block-preview [data-pad="' + pin["ref"] + ":" + pin["pin"] + '"]').press("Enter")
                        page.locator("#route-id").fill(first_route["id"])
                        page.locator("#route-layer").select_option(first_route["layer"])
                        page.locator("#route-click-waypoint").check()
                        page.locator("#block-preview").scroll_into_view_if_needed()
                        point = page.locator("#block-preview").evaluate("""svg => { const p=svg.createSVGPoint(); p.x=16; p.y=-16; const q=p.matrixTransform(svg.getScreenCTM()); return [q.x,q.y]; }""")
                        page.mouse.click(*point)
                        assert json.loads(page.locator("#route-waypoints").input_value()) == [{"x":16,"y":16}]
                        page.locator("#route-click-waypoint").uncheck()
                        page.locator("#route-width").fill("0")
                        page.locator("#route-waypoints").fill(json.dumps(first_route["waypoints"]))
                        before_route = json.loads(page.locator("#current").input_value())
                        page.locator("#add-selected-route").click()
                        expect(page.locator("#status")).to_contain_text("変更を拒否")
                        assert json.loads(page.locator("#current").input_value()) == before_route
                        page.locator("#route-width").fill(str(first_route["width"]))
                        page.locator("#add-selected-route").click()
                        expect(page.locator("#status")).to_contain_text("手動配線を追加")
                        assert json.loads(page.locator("#current").input_value())["routes"] == [first_route]
                        expect(page.locator("#add-selected-route")).to_be_disabled()
                        block["routes"] = doc["routes"][1:]
                    if key == "components":
                        page.locator("#component-reference").set_input_files({"name":"bad.json","mimeType":"application/json","buffer":b"{}"})
                        page.locator("#component-ref").fill("INVALID")
                        page.locator("#add-component").click()
                        expect(page.locator("#status")).to_contain_text("変更を拒否")
                        assert json.loads(page.locator("#current").input_value())["components"] == []
                        page.locator("#library-clear").click() if page.locator("#library-clear").is_enabled() else None
                        references = []
                        for component in doc[key]:
                            if component["reference"] not in references:
                                references.append(component["reference"])
                        page.locator("#library-import").set_input_files([{"name":f"ref{i}.json","mimeType":"application/json","buffer":json.dumps(ref).encode()} for i,ref in enumerate(references)])
                        expect(page.locator("#library-count")).to_have_text(str(len(references)))
                        page.locator("#library-import").set_input_files({"name":"bad.json","mimeType":"application/json","buffer":b"{}"})
                        expect(page.locator("#status")).to_contain_text("ライブラリ読込を拒否")
                        expect(page.locator("#library-count")).to_have_text(str(len(references)))
                        page.locator("#library-save-local").click()
                        expect(page.locator("#status")).to_contain_text("ブラウザ内に保存")
                        page.reload()
                        expect(page.locator("#library-count")).to_have_text("0")
                        assert not page.locator("#current").input_value()
                        page.locator("#library-restore-local").click()
                        expect(page.locator("#library-count")).to_have_text(str(len(references)))
                        page.locator("#width").fill(str(doc["board"]["width"]))
                        page.locator("#height").fill(str(doc["board"]["height"]))
                        page.locator("#layers").select_option("4" if doc["version"] == 2 else "2")
                        page.locator("#new").click()
                        page.evaluate("""() => localStorage.setItem("pcbwb.shaped-footprint-library.v1", "{}")""")
                        page.locator("#library-restore-local").click()
                        expect(page.locator("#status")).to_contain_text("ライブラリ復元を拒否")
                        expect(page.locator("#library-count")).to_have_text(str(len(references)))
                        page.once("dialog", lambda dialog: dialog.accept())
                        page.locator("#library-delete-local").click()
                        expect(page.locator("#status")).to_contain_text("保存済み参照ライブラリを削除")
                        assert page.evaluate("localStorage.length") == 0
                        assert json.loads(page.locator("#current").input_value())["components"] == []
                        probe = next(ref for ref in references if ref.get("lcsc"))
                        pattern = "https://jlcsearch.tscircuit.com/api/search**"
                        conflict = {"components":[{"lcsc":probe["lcsc"],"mfr":probe["manufacturerPart"],"package":probe["package"]},{"lcsc":probe["lcsc"],"mfr":"conflicting","package":probe["package"]}]}
                        page.route(pattern, lambda route: route.fulfill(json=conflict, headers={"Access-Control-Allow-Origin":"*"}))
                        page.locator("#part-search-query").fill(probe["lcsc"])
                        page.locator("#part-search-run").click()
                        expect(page.locator("#part-search-results button")).to_be_disabled()
                        page.unroute(pattern)
                        page.route(pattern, lambda route: route.fulfill(status=503, headers={"Access-Control-Allow-Origin":"*"}))
                        page.locator("#part-search-run").click()
                        expect(page.locator("#part-search-status")).to_contain_text("検索失敗")
                        expect(page.locator("#part-search-results button")).to_have_count(0)
                        page.unroute(pattern)
                        assert json.loads(page.locator("#current").input_value())["components"] == []
                        for component in doc[key]:
                            ref = component["reference"]
                            if ref.get("lcsc"):
                                pattern = "https://jlcsearch.tscircuit.com/api/search**"
                                result = {"components":[{"lcsc":ref["lcsc"],"mfr":ref["manufacturerPart"],"package":ref["package"],"stock":0}]}
                                page.route(pattern, lambda route: route.fulfill(json=result, headers={"Access-Control-Allow-Origin":"*"}))
                                try:
                                    page.locator("#part-search-query").fill(ref["lcsc"])
                                    page.locator("#part-search-run").click()
                                    expect(page.locator("#part-search-results button")).to_have_text("登録済み参照を選択")
                                    page.locator("#part-search-results button").click()
                                    expect(page.locator("#component-library")).to_have_value(str(references.index(ref)))
                                finally:
                                    page.unroute(pattern)
                            else:
                                page.locator("#component-library").select_option(str(references.index(ref)))
                            page.locator("#component-ref").fill(component["ref"])
                            page.locator("#component-x").fill(str(component["pcb"]["x"]))
                            page.locator("#component-y").fill(str(component["pcb"]["y"]))
                            page.locator("#component-rotation").select_option(str(component["pcb"]["rotation"]))
                            page.locator("#add-component").click()
                            expect(page.locator("#status")).to_contain_text("部品を追加しました")
                            expect(page.locator("#add-component")).to_be_disabled()
                    else:
                        page.locator("#block").fill(json.dumps(block))
                        page.locator("#apply").click()
                        expect(page.locator("#status")).to_contain_text("回路ブロックを追加")
                    if key != "routes":
                        expect(page.locator("#review-handoff")).to_be_disabled()
                    if key == "components":
                        target = doc["components"][0]
                        page.locator("#placement-ref").select_option(target["ref"])
                        page.locator("#placement-click").check()
                        page.locator("#block-preview").scroll_into_view_if_needed()
                        point = page.locator("#block-preview").evaluate("""svg => { const p=svg.createSVGPoint(); p.x=8; p.y=-8; const q=p.matrixTransform(svg.getScreenCTM()); return [q.x,q.y]; }""")
                        page.mouse.click(*point)
                        assert page.locator("#placement-x").input_value() == "8"
                        assert page.locator("#placement-y").input_value() == "8"
                        assert json.loads(page.locator("#current").input_value())["components"] == doc["components"]
                        page.locator("#placement-rotation").select_option(str((target["pcb"]["rotation"] + 90) % 360))
                        page.locator("#placement-x").fill("100")
                        page.locator("#move-component").click()
                        expect(page.locator("#status")).to_contain_text("変更を拒否")
                        assert json.loads(page.locator("#current").input_value())["components"] == doc["components"]
                        page.locator("#placement-x").fill("8")
                        page.locator("#move-component").click()
                        expect(page.locator("#status")).to_contain_text("部品配置を更新")
                        assert json.loads(page.locator("#current").input_value())["components"][0]["pcb"] == {"x":8,"y":8,"rotation":(target["pcb"]["rotation"] + 90) % 360}
                        page.locator("#placement-ref").select_option(target["ref"])
                        page.locator("#placement-x").fill(str(target["pcb"]["x"]))
                        page.locator("#placement-y").fill(str(target["pcb"]["y"]))
                        page.locator("#placement-rotation").select_option(str(target["pcb"]["rotation"]))
                        page.locator("#move-component").click()
                        assert json.loads(page.locator("#current").input_value())["components"] == doc["components"]
                        expect(page.locator("#block-preview [data-pad]")).to_have_count(sum(len(c["reference"]["pads"]) for c in doc["components"]))
                        first = doc["nets"][0]["pins"][:2]
                        assert len(first) == 2
                        expect(page.locator("#logical-pins [data-logical-pin]")).to_have_count(sum(len(c["reference"]["pads"]) for c in doc["components"]))
                        expect(page.locator("#logical-schematic [data-schematic-component]")).to_have_count(len(doc["components"]))
                        expect(page.locator("#logical-schematic [data-schematic-pin]")).to_have_count(sum(len(c["reference"]["pads"]) for c in doc["components"]))
                        # Explicit separate schematic geometry must never change board design.
                        layout_original = page.locator("#current").input_value()
                        page.locator("details").filter(has=page.locator("#schematic-layout-json")).locator("summary").click()
                        page.locator("#schematic-layout-auto").click()
                        expect(page.locator("#logical-schematic [data-schematic-sheet]")).to_have_count(1)
                        layout_ref = doc["components"][0]["ref"]
                        page.locator("#schematic-layout-ref").select_option(layout_ref)
                        layout_block = page.locator('#logical-schematic [data-schematic-component="'+layout_ref+'"]')
                        surface = page.locator("[data-schematic-surface]")
                        # No movement outside explicit click mode.
                        surface.click(position={"x":480,"y":20})
                        expect(layout_block).to_have_attribute("transform","translate(0 0)")
                        page.locator("#schematic-layout-click").check()
                        surface.click(position={"x":480,"y":20})
                        expect(layout_block).to_have_attribute("transform","translate(480 20)")
                        expect(page.locator("#schematic-layout-click")).not_to_be_checked()
                        layout_saved = page.locator("#schematic-layout-json").input_value()
                        page.locator("#schematic-layout-x").fill("-1")
                        page.locator("#schematic-layout-move").click()
                        expect(page.locator("#schematic-layout-status")).to_contain_text("拒否")
                        expect(layout_block).to_have_attribute("transform","translate(480 20)")
                        page.locator("#schematic-layout-clear").click()
                        expect(page.locator("#logical-schematic [data-schematic-sheet]")).to_have_count(0)
                        page.locator("#schematic-layout-json").fill(layout_saved)
                        page.locator("#schematic-layout-apply").click()
                        expect(layout_block).to_have_attribute("transform","translate(480 20)")
                        assert page.locator("#current").input_value() == layout_original
                        # No accepted net exists yet: display geometry must fail closed.
                        page.locator("details").filter(has=page.locator("#schematic-path-waypoints")).locator("summary").click()
                        page.locator("#clear-pins").evaluate("(el) => { if (!el.disabled) el.click(); }")
                        for endpoint in first:
                            key_pin = endpoint["ref"] + ":" + endpoint["pin"]
                            page.locator('#logical-schematic [data-schematic-pin="'+key_pin+'"]').press("Enter")
                        page.locator("#schematic-path-waypoints").fill('[]')
                        page.locator("#schematic-path-save").click()
                        expect(page.locator("#schematic-layout-status")).to_contain_text("拒否")
                        expect(page.locator("#logical-schematic [data-schematic-path]")).to_have_count(0)
                        assert page.locator("#schematic-layout-json").input_value() == layout_saved
                        assert page.locator("#current").input_value() == layout_original
                        page.locator("#clear-pins").click()
                        page.locator("#schematic-layout-clear").click()
                        # Synthetic annotation only; exact pin set/identity, no design or ERC effect.
                        original = page.locator("#current").input_value()
                        target_component = doc["components"][0]
                        reference = target_component["reference"]
                        mapping = {"manufacturerPart":reference["manufacturerPart"],"package":reference["package"],"lcsc":reference.get("lcsc"),"source":"Synthetic regression only","pins":[{"pin":p["pin"],"name":"TEST_"+p["pin"],"type":"unknown"} for p in reference["pads"]]}
                        collection = {"format":"pcbwb-symbol-pin-map","version":1,"maps":[mapping]}
                        page.locator("details").filter(has=page.locator("#symbol-map-json")).locator("summary").click()
                        page.locator("#symbol-map-json").fill(json.dumps(collection))
                        page.locator("#symbol-map-apply").click()
                        block = page.locator('#logical-schematic [data-schematic-component="'+target_component["ref"]+'"]')
                        expect(block).to_have_attribute("data-symbol-map","declared")
                        for pin in mapping["pins"]:
                            expect(block.locator('[data-pin-name="'+pin["name"]+'"]')).to_have_count(1)
                        page.locator("#symbol-map-json").fill(json.dumps({**collection,"maps":[mapping,mapping]}))
                        page.locator("#symbol-map-apply").click()
                        expect(page.locator("#symbol-map-status")).to_contain_text("拒否")
                        expect(block).to_have_attribute("data-symbol-map","declared")
                        page.locator("#symbol-map-json").fill(json.dumps({**collection,"maps":[{**mapping,"pins":mapping["pins"][:-1]}]}))
                        page.locator("#symbol-map-apply").click()
                        expect(block.locator("[data-pin-name]")).to_have_count(0)
                        page.locator("#symbol-map-clear").click()
                        # Catalog labels reuse exact existing pinout evidence; no inferred types.
                        page.locator("details").filter(has=page.locator("#catalog-pin-load")).locator("summary").click()
                        page.locator("#catalog-pin-load").click()
                        expect(block).to_have_attribute("data-symbol-map","catalog")
                        names = ["NC","A","GND","Y","VCC"] if reference["lcsc"] == "C7836" else ["OUT1","IN1_N","IN1_P","V_N","IN2_P","IN2_N","OUT2","V_P"]
                        for pin, name in zip(reference["pads"], names):
                            expect(block.locator('[data-schematic-pin="'+target_component["ref"]+":"+pin["pin"]+'"] [data-pin-name="'+name+'"]')).to_have_count(1)
                        expect(block.locator("[data-pin-type]")).to_have_count(0)
                        expect(page.locator("#catalog-pin-status")).to_contain_text("出典未認証")
                        expect(page.locator("#electrical-review-summary")).to_contain_text("資料対応属性あり "+str(len(names))+" /")
                        expect(page.locator("#catalog-electrical-summary")).to_contain_text("資料属性 "+str(len(names))+" /")
                        expect(page.locator("#catalog-electrical-save")).to_be_enabled()
                        with page.expect_download() as electrical:
                            page.locator("#catalog-electrical-save").click()
                        electrical_report = json.loads(Path(electrical.value.path()).read_text(encoding="utf8"))
                        assert electrical.value.suggested_filename == "DO_NOT_ORDER-electrical-review.json"
                        assert electrical_report["coverage"]["knownPins"] == len(names)
                        assert electrical_report["coverage"]["unknownPins"] > 0
                        assert electrical_report["scope"] == "catalog-only-logical-advisory"
                        assert not electrical_report["ercPassed"] and not electrical_report["orderReady"]
                        assert page.locator("#current").input_value() == original
                        # Browser BOM preflight uses the same accepted model and catalog.
                        expect(page.locator("#catalog-bom-summary")).to_contain_text("未照合")
                        expect(page.locator("#catalog-bom-rows > li")).to_have_count(len(doc["components"]))
                        expect(page.locator('#catalog-bom-rows [data-bom-status="snapshot-match"]')).not_to_have_count(0)
                        expect(page.locator('#catalog-bom-rows [data-bom-status="explicit-supplier-binding-required"]')).not_to_have_count(0)
                        with page.expect_download() as bom:
                            page.locator("#catalog-bom-save").click()
                        bom_report = json.loads(Path(bom.value.path()).read_text(encoding="utf8"))
                        import hashlib
                        assert bom.value.suggested_filename == "DO_NOT_ORDER-catalog-bom-preflight.json"
                        assert bom_report["designSha256"] == hashlib.sha256(original.encode("utf8")).hexdigest()
                        serialized_catalog = page.evaluate("async () => JSON.stringify(await (await fetch('catalog.json')).json(),null,2)")
                        assert bom_report["catalogSnapshotSha256"] == hashlib.sha256(serialized_catalog.encode("utf8")).hexdigest()
                        assert bom_report["matched"] + bom_report["unresolved"] == len(doc["components"])
                        assert not bom_report["stockVerified"] and not bom_report["orderReady"]
                        assert page.locator("#current").input_value() == original
                        page.locator("#catalog-pin-clear").click()
                        expect(page.locator("#catalog-bom-save")).to_be_disabled()
                        expect(page.locator("#catalog-bom-rows > li")).to_have_count(0)
                        page.locator("#catalog-pin-load").click()
                        expect(page.locator("#catalog-bom-save")).to_be_enabled()
                        # Mock only the HTTP reply; exercise real Chromium UI, hash, download and history.
                        import hashlib
                        endpoint = "**/api/shaped-combined-diagnostic"
                        def reply(route, wrong=False):
                            raw = route.request.post_data_buffer
                            assert route.request.method == "POST" and json.loads(raw) == json.loads(original)
                            h = hashlib.sha256(raw).hexdigest()
                            b = "b" * 64
                            identities = []
                            for component in json.loads(raw)["components"]:
                                for pin in [None] + [p["pin"] for p in component["reference"]["pads"]]:
                                    identities.append({"uuid":"00000000-0000-4000-8000-"+str(len(identities)+1).zfill(12),"ref":component["ref"],"pin":pin})
                            route.fulfill(json={"format":"pcbwb-shaped-combined-diagnostic","version":1,
                                "requestSha256":b if wrong else h,"serverCatalogFileSha256":b,
                                "copperLayers":4 if doc["version"] == 2 else 2,"draftRatlines":2,
                                "ercPassed":False,"drcPassed":False,"physicalContinuityVerified":False,
                                "manufacturingQualified":False,"orderReady":False,
                                "schematicPcb":{"format":"pcbwb-schematic-pcb-diagnostic","version":1,
                                    "schematicPcbParity":True,"boardSha256":b,"physicalContinuityVerified":False,
                                    "boardAuthenticated":False,"ercPassed":False,"orderReady":False,
                                    "erc":{"format":"pcbwb-bound-kicad-erc-diagnostic","version":1,
                                        "ercExecuted":True,"netlistParity":True,"sourceAuthenticated":False,
                                        "ercPassed":False,"orderReady":False,
                                        "counts":{"total":2,"error":1,"warning":1,"other":0},"objectIdentities":identities,
                                        "report":{"sheets":[{"path":"/","violations":[{"type":"pin","severity":"error","description":"<img src=x onerror=alert(1)>","items":[{"description":"U1 pin 1","uuid":identities[1]["uuid"]}]},{"type":"pin","severity":"warning"}]}]}}},
                                "drc":{"executed":True,"boardSha256":b,"rulesSha256":b,"reportSha256":b,
                                    "counts":{"violations":1,"error":0,"warning":1,"other":0,"unconnected":2},
                                    "report":{"coordinate_units":"mm","violations":[{"type":"clearance","severity":"warning","items":[{"pos":{"x":100.25,"y":99.5}},{"pos":{"x":0,"y":0}}]}],"unconnected_items":[{},{}]}}})
                        expect(page.locator("#combined-run")).to_be_enabled()
                        expect(page.locator("#combined-save")).to_be_disabled()
                        page.route(endpoint, lambda route: reply(route, True))
                        page.once("dialog", lambda dialog: dialog.accept())
                        page.locator("#combined-run").click()
                        expect(page.locator("#combined-summary")).to_contain_text("診断不可")
                        expect(page.locator("#combined-save")).to_be_disabled()
                        page.unroute(endpoint)
                        page.route(endpoint, lambda route: reply(route, False))
                        page.once("dialog", lambda dialog: dialog.accept())
                        page.locator("#combined-run").click()
                        expect(page.locator("#combined-summary")).to_contain_text("独立診断実行済み")
                        expect(page.locator("#combined-summary")).to_contain_text("未接続 2")
                        expect(page.locator("#combined-findings > li")).to_have_count(5)
                        expect(page.locator("#combined-findings")).to_contain_text("<img src=x onerror=alert(1)>")
                        expect(page.locator("#combined-findings img")).to_have_count(0)
                        erc_button = page.locator("[data-combined-erc-show]")
                        expect(erc_button).to_have_count(1)
                        erc_button.click()
                        expect(erc_button).to_have_attribute("aria-pressed","true")
                        erc_marker = page.locator("#logical-schematic [data-combined-erc-marker]")
                        expect(erc_marker).to_have_count(1)
                        erc_component = json.loads(original)["components"][0]
                        first_key = erc_component["ref"] + ":" + erc_component["reference"]["pads"][0]["pin"]
                        expect(page.locator('#logical-schematic [data-schematic-pin="'+first_key+'"] > [data-combined-erc-marker]')).to_have_count(1)
                        erc_button.click()
                        expect(erc_marker).to_have_count(0)
                        erc_button.click()
                        marker_button = page.locator("[data-combined-show]:not([data-combined-erc-show])")
                        expect(marker_button).to_have_count(1)
                        marker_button.click()
                        expect(erc_marker).to_have_count(0)
                        expect(erc_button).to_have_attribute("aria-pressed","false")
                        expect(marker_button).to_have_attribute("aria-pressed","true")
                        markers = page.locator("[data-combined-marker]")
                        expect(markers).to_have_count(2)
                        expect(markers.first).to_have_attribute("cx","0.25")
                        expect(markers.first).to_have_attribute("cy","-0.5")
                        marker_button.click()
                        expect(markers).to_have_count(0)
                        marker_button.click()
                        expect(markers).to_have_count(2)
                        with page.expect_download() as combined:
                            page.locator("#combined-save").click()
                        saved = json.loads(Path(combined.value.path()).read_text(encoding="utf8"))
                        assert saved["requestSha256"] == hashlib.sha256(original.encode("utf8")).hexdigest()
                        assert combined.value.suggested_filename == "DO_NOT_ORDER-combined-diagnostic.json"
                        assert saved["orderReady"] is False
                        assert page.locator("#current").input_value() == original
                        erc_button.click()
                        expect(erc_marker).to_have_count(1)
                        expect(markers).to_have_count(0)
                        page.unroute(endpoint)
                        page.locator("#undo-design").click()
                        expect(erc_marker).to_have_count(0)
                        expect(page.locator("#combined-save")).to_be_disabled()
                        expect(page.locator("#combined-findings > li")).to_have_count(0)
                        expect(page.locator("[data-combined-marker]")).to_have_count(0)
                        page.locator("#redo-design").click()
                        expect(page.locator("#combined-save")).to_be_disabled()
                        assert page.locator("#current").input_value() == original
                        glyph = page.locator('[data-catalog-symbol="'+target_component["ref"]+'"]')
                        expect(glyph).to_have_attribute("data-symbol-kind","schmitt-buffer" if reference["lcsc"] == "C7836" else "dual-opamp")
                        expect(glyph.locator("[data-symbol-pin]")).to_have_count(len(names))
                        page.locator("#clear-pins").click() if page.locator("#clear-pins").is_enabled() else None
                        symbol_key = target_component["ref"] + ":" + reference["pads"][0]["pin"]
                        symbol_pin = glyph.locator('[data-symbol-pin="'+symbol_key+'"]')
                        symbol_pin.focus()
                        symbol_pin.press("Enter")
                        expect(symbol_pin).to_have_attribute("aria-pressed","true")
                        expect(page.locator('#logical-schematic [data-schematic-pin="'+symbol_key+'"]')).to_have_attribute("aria-pressed","true")
                        expect(page.locator('#block-preview [data-pad="'+symbol_key+'"]')).to_have_attribute("aria-pressed","true")
                        page.locator("#clear-pins").click()
                        page.locator("#symbol-map-json").fill(json.dumps(collection))
                        page.locator("#symbol-map-apply").click()
                        expect(block).to_have_attribute("data-symbol-map","declared")
                        expect(glyph).to_have_count(0)
                        expect(page.locator("#electrical-review-summary")).to_contain_text("資料対応属性あり 0 /")
                        expect(page.locator("#catalog-electrical-summary")).to_contain_text("資料属性 "+str(len(names))+" /")
                        page.locator("#symbol-map-clear").click()
                        expect(block).to_have_attribute("data-symbol-map","catalog")
                        expect(glyph).to_have_count(1)
                        expect(page.locator("#electrical-review-summary")).to_contain_text("資料対応属性あり "+str(len(names))+" /")
                        page.locator("#catalog-pin-clear").click()
                        expect(page.locator("#catalog-electrical-save")).to_be_disabled()
                        expect(page.locator("#catalog-electrical-issues li")).to_have_count(0)
                        expect(page.locator("#catalog-electrical-summary")).to_contain_text("必要")
                        expect(glyph).to_have_count(0)
                        expect(page.locator("#electrical-review-summary")).to_contain_text("資料対応属性あり 0 /")
                        expect(block.locator("[data-pin-name]")).to_have_count(0)
                        assert page.locator("#current").input_value() == original
                        for pin in first:
                            key_pin = pin["ref"] + ":" + pin["pin"]
                            page.locator('#logical-schematic [data-schematic-pin="' + key_pin + '"]').click()
                            expect(page.locator('#logical-pins [data-logical-pin="' + key_pin + '"]')).to_have_attribute("aria-pressed", "true")
                            expect(page.locator('#block-preview [data-pad="' + key_pin + '"]')).to_have_attribute("aria-pressed", "true")
                        expect(page.locator("#connect-pins")).to_be_enabled()
                        page.locator("#clear-pins").click()
                        before_wire = page.locator("#current").input_value()
                        page.locator("#schematic-wire-name").fill("invalid name")
                        page.locator("#schematic-wire-start").click()
                        expect(page.locator("#status")).to_contain_text("拒否")
                        assert page.locator("#current").input_value() == before_wire
                        page.locator("#schematic-wire-name").fill("GRAPH_TEST")
                        page.locator("#schematic-wire-start").click()
                        pin_a = first[0]["ref"] + ":" + first[0]["pin"]
                        pin_b = first[1]["ref"] + ":" + first[1]["pin"]
                        page.locator('#logical-schematic [data-schematic-pin="' + pin_a + '"]').click()
                        expect(page.locator("#schematic-wire-status")).to_contain_text(pin_a)
                        assert page.locator("#current").input_value() == before_wire
                        page.locator("#schematic-wire-cancel").click()
                        assert page.locator("#current").input_value() == before_wire
                        page.locator("#schematic-wire-start").click()
                        page.locator('#logical-schematic [data-schematic-pin="' + pin_a + '"]').click()
                        page.keyboard.press("Escape")
                        expect(page.locator("#schematic-wire-cancel")).to_be_disabled()
                        assert page.locator("#current").input_value() == before_wire
                        page.locator("#schematic-wire-start").click()
                        page.locator('#logical-schematic [data-schematic-pin="' + pin_a + '"]').click()
                        page.locator('#logical-schematic [data-schematic-pin="' + pin_b + '"]').press("Enter")
                        expect(page.locator("#status")).to_contain_text("端子を論理ネットに接続")
                        expect(page.locator("#schematic-wire-cancel")).to_be_disabled()
                        expect(page.locator("#pin-net")).to_have_value("GRAPH_TEST")
                        graph_doc = json.loads(page.locator("#current").input_value())
                        assert graph_doc["nets"] == [{"name":"GRAPH_TEST","pins":first}]
                        assert graph_doc["routes"] == []

                        # Version 2 display geometry: existing net only, independent of board JSON.
                        layout_original = page.locator("#current").input_value()
                        page.locator("#schematic-layout-json").fill(layout_saved)
                        page.locator("#schematic-layout-apply").click()
                        expect(layout_block).to_have_attribute("transform","translate(480 20)")
                        page.locator("#clear-pins").evaluate("(el) => { if (!el.disabled) el.click(); }")
                        for endpoint in first:
                            key_pin = endpoint["ref"] + ":" + endpoint["pin"]
                            page.locator('#logical-schematic [data-schematic-pin="'+key_pin+'"]').press("Enter")
                        page.locator("#schematic-path-waypoints").fill('[{"x":900,"y":150}]')
                        page.locator("#schematic-layout-click").check()
                        page.locator("#schematic-path-click").check()
                        expect(page.locator("#schematic-layout-click")).not_to_be_checked()
                        surface.click(position={"x":950,"y":60})
                        expect(page.locator("#schematic-path-click")).not_to_be_checked()
                        expect(page.locator("#schematic-path-status")).to_contain_text("未確定")
                        assert json.loads(page.locator("#schematic-path-waypoints").input_value()) == [{"x":900,"y":150},{"x":950,"y":60}]
                        assert page.locator("#current").input_value() == layout_original
                        assert page.locator("#schematic-layout-json").input_value() == layout_saved
                        coverage = page.locator('[data-schematic-coverage-net="GRAPH_TEST"]')
                        expect(coverage).to_contain_text("2 グループ")
                        expect(page.locator("#schematic-coverage-status")).to_contain_text("0 / 1")
                        wire_path = page.locator("#logical-schematic [data-schematic-path]")
                        expect(wire_path).to_have_count(0)
                        page.locator("#schematic-path-save").click()
                        expect(page.locator("#schematic-path-status")).to_contain_text("表示配線を反映")
                        expect(wire_path).to_have_count(1)
                        expect(coverage).to_contain_text("1 グループ")
                        expect(page.locator("#schematic-coverage-status")).to_contain_text("1 / 1")
                        expect(page.locator("[data-schematic-shared-pin]")).to_have_count(0)
                        path_json = page.locator("#schematic-layout-json").input_value()
                        geometry = json.loads(path_json)
                        assert geometry["version"] == 2 and len(geometry["wires"]) == 1
                        assert geometry["wires"][0]["from"] == first[0] and geometry["wires"][0]["to"] == first[1]
                        expect(wire_path).to_have_attribute("data-from",first[0]["ref"]+":"+first[0]["pin"])
                        positions = {p["ref"]:p for p in geometry["positions"]}
                        def anchor_point(endpoint):
                            comp = next(c for c in doc["components"] if c["ref"] == endpoint["ref"])
                            idx = next(i for i,pad in enumerate(comp["reference"]["pads"]) if pad["pin"] == endpoint["pin"])
                            pos = positions[endpoint["ref"]]
                            return f'{pos["x"]+220},{pos["y"]+56+idx*30}'
                        expect(wire_path).to_have_attribute("points",anchor_point(first[0])+" 900,150 950,60 "+anchor_point(first[1]))
                        # Opt-in glyph geometry uses the same wire endpoint identities and saved waypoints.
                        page.locator("#catalog-pin-load").click()
                        expect(page.locator("#catalog-pin-status")).to_contain_text("出典未認証")
                        page.locator("#schematic-layout-symbols").check()
                        expect(block).to_have_attribute("data-layout-symbol","schmitt-buffer" if reference["lcsc"] == "C7836" else "dual-opamp")
                        expect(block.locator("[data-schematic-pin]")).to_have_count(len(names))
                        for endpoint, idx in [(first[0],0),(first[1],-1)]:
                            key_pin = endpoint["ref"] + ":" + endpoint["pin"]
                            circle = page.locator('#logical-schematic [data-schematic-pin="'+key_pin+'"] circle').first
                            actual = circle.evaluate("""el => { const p = new DOMPoint(+el.getAttribute('cx'),+el.getAttribute('cy')); const svg=el.ownerSVGElement; const q=p.matrixTransform(svg.getScreenCTM().inverse().multiply(el.getScreenCTM())); return [q.x,q.y]; }""")
                            expected = [float(v) for v in wire_path.get_attribute("points").split()[idx].split(",")]
                            assert all(abs(a-b)<.001 for a,b in zip(actual,expected))
                        symbol_json = page.locator("#schematic-layout-json").input_value()
                        assert json.loads(symbol_json) == {**geometry,"version":3,"presentation":"documented"}
                        assert page.locator("#current").input_value() == layout_original
                        page.locator("#schematic-layout-clear").click()
                        expect(page.locator("#schematic-layout-symbols")).not_to_be_checked()
                        page.locator("#schematic-layout-json").fill(symbol_json)
                        page.locator("#schematic-layout-apply").click()
                        expect(page.locator("#schematic-layout-symbols")).to_be_checked()
                        expect(block).to_have_attribute("data-layout-symbol","schmitt-buffer" if reference["lcsc"] == "C7836" else "dual-opamp")
                        expect(wire_path).to_have_count(1)
                        page.locator("#catalog-pin-clear").click()
                        expect(page.locator("#schematic-layout-symbols")).to_be_checked()
                        expect(wire_path).to_have_attribute("points",anchor_point(first[0])+" 900,150 950,60 "+anchor_point(first[1]))
                        assert page.locator("#schematic-layout-json").input_value() == symbol_json
                        page.locator("#catalog-pin-load").click()
                        expect(block).to_have_attribute("data-layout-symbol","schmitt-buffer" if reference["lcsc"] == "C7836" else "dual-opamp")
                        page.locator("#schematic-layout-symbols").uncheck()
                        expect(wire_path).to_have_attribute("points",anchor_point(first[0])+" 900,150 950,60 "+anchor_point(first[1]))
                        page.locator("#catalog-pin-clear").click()
                        page.locator("#schematic-path-waypoints").fill('[{"x":-1,"y":0}]')
                        page.locator("#schematic-path-save").click()
                        expect(page.locator("#schematic-layout-status")).to_contain_text("拒否")
                        assert page.locator("#schematic-layout-json").input_value() == path_json
                        page.locator("#schematic-layout-clear").click()
                        expect(wire_path).to_have_count(0)
                        page.locator("#schematic-layout-json").fill(path_json)
                        page.locator("#schematic-layout-apply").click()
                        expect(wire_path).to_have_count(1)
                        page.locator("#schematic-path-remove").click()
                        expect(wire_path).to_have_count(0)
                        assert json.loads(page.locator("#schematic-layout-json").input_value())["wires"] == []
                        expect(coverage).to_contain_text("2 グループ")
                        expect(page.locator("#schematic-coverage-status")).to_contain_text("0 / 1")
                        assert page.locator("#current").input_value() == layout_original
                        complete = page.locator('[data-schematic-complete-net="GRAPH_TEST"]')
                        expect(complete).to_be_enabled()
                        complete.click()
                        expect(coverage).to_contain_text("1 グループ")
                        expect(complete).to_have_count(0)
                        expect(wire_path).to_have_count(1)
                        completed = json.loads(page.locator("#schematic-layout-json").input_value())
                        assert completed["positions"] == geometry["positions"]
                        assert completed["wires"] == [{"from":first[0],"to":first[1],"waypoints":[]}]
                        assert page.locator("#current").input_value() == layout_original
                        page.locator("#schematic-path-remove").click()
                        expect(complete).to_be_enabled()
                        page.locator("#clear-pins").click()
                        page.locator("#schematic-layout-clear").click()

                        # Declared-only electrical advisory; incomplete coverage never implies ERC pass.
                        ref0 = next(c["reference"] for c in doc["components"] if c["ref"] == first[0]["ref"])
                        nc_mapping = {"manufacturerPart":ref0["manufacturerPart"],"package":ref0["package"],"lcsc":ref0.get("lcsc"),"source":"Synthetic regression only","pins":[{"pin":p["pin"],"name":"TEST_"+p["pin"],"type":"no_connect" if p["pin"] == first[0]["pin"] else "unknown"} for p in ref0["pads"]]}
                        page.locator("#symbol-map-json").fill(json.dumps({**collection,"maps":[nc_mapping]}))
                        page.locator("#symbol-map-apply").click()
                        expect(page.locator("#electrical-review-issues [data-electrical-issue='connected-nc']")).to_contain_text("GRAPH_TEST")
                        expect(page.locator("#electrical-review-summary")).to_contain_text("ERC未実施")
                        assert json.loads(page.locator("#current").input_value()) == graph_doc
                        page.locator("#symbol-map-clear").click()
                        expect(page.locator("#electrical-review-issues li")).to_have_count(0)
                        expect(page.locator("#electrical-review-summary")).to_contain_text("申告属性あり 0 /")
                        expect(page.locator("#block-preview [data-ratline]")).to_have_count(1)
                        for pin in first:
                            expect(page.locator('#logical-pins [data-logical-pin="' + pin["ref"] + ":" + pin["pin"] + '"]')).to_contain_text("GRAPH_TEST")
                        key_pin = first[1]["ref"] + ":" + first[1]["pin"]
                        expect(page.locator('#logical-schematic [data-schematic-pin="' + key_pin + '"]')).to_contain_text("GRAPH_TEST")
                        page.locator('#logical-schematic [data-schematic-pin="' + key_pin + '"]').press("Enter")
                        expect(page.locator('#block-preview [data-pad="' + key_pin + '"]')).to_have_attribute("aria-pressed", "true")
                        page.once("dialog", lambda dialog: dialog.accept())
                        page.locator("#disconnect-pin").click()
                        assert json.loads(page.locator("#current").input_value())["nets"] == [{"name":"GRAPH_TEST","pins":first[:1]}]
                        expect(page.locator('#logical-pins [data-logical-pin="' + key_pin + '"]')).to_contain_text("未接続")
                        expect(page.locator('#logical-schematic [data-schematic-pin="' + key_pin + '"]')).to_contain_text("未接続")
                        for pin in first:
                            page.locator('#logical-schematic [data-schematic-pin="' + pin["ref"] + ":" + pin["pin"] + '"]').press("Space")
                        page.locator("#connect-pins").click()
                        assert json.loads(page.locator("#current").input_value()) == graph_doc
                        for pin in first:
                            page.locator('#block-preview [data-pad="' + pin["ref"] + ":" + pin["pin"] + '"]').press("Enter")
                        page.locator("#pin-net").fill("OTHER")
                        page.locator("#connect-pins").click()
                        expect(page.locator("#status")).to_contain_text("変更を拒否")
                        assert json.loads(page.locator("#current").input_value()) == graph_doc
                        none = {"components": [], "nets": [], "routes": []}
                        page.locator("#block").fill(json.dumps({"remove": {**none, "nets": ["GRAPH_TEST"]}, "add": none}))
                        page.once("dialog", lambda dialog: dialog.accept())
                        page.locator("#replace-block").click()
                        expect(page.locator("#block-preview [data-ratline]")).to_have_count(0)
                        expect(page.locator("#connect-pins")).to_be_disabled()
                assert json.loads(page.locator("#current").input_value()) == doc
                expect(page.locator("#summary")).to_contain_text("未配線リンク 0")
                expect(page.locator("#review-handoff")).to_be_enabled()
                page.locator("#placement-ref").select_option(doc["components"][0]["ref"])
                page.locator("#placement-x").fill("8")
                page.locator("#move-component").click()
                expect(page.locator("#status")).to_contain_text("変更を拒否")
                assert json.loads(page.locator("#current").input_value()) == doc
                empty = {"components": [], "nets": [], "routes": []}
                last = doc["routes"][-1]
                cut = {"remove": {**empty, "routes": [last["id"]]}, "add": empty}
                page.locator("#edit-route-id").select_option(last["id"])
                page.locator("#edit-route-width").fill("0")
                page.locator("#update-route").click()
                expect(page.locator("#status")).to_contain_text("変更を拒否")
                assert json.loads(page.locator("#current").input_value()) == doc
                page.locator("#edit-route-width").fill("0.23")
                page.locator("#update-route").click()
                expect(page.locator("#status")).to_contain_text("配線を編集")
                assert json.loads(page.locator("#current").input_value())["routes"] == [*doc["routes"][:-1], {**last, "width": .23}]
                changed_doc = json.loads(page.locator("#current").input_value())
                old_net = changed_doc["nets"][0]
                page.locator("#inspect-net").select_option(old_net["name"])
                expect(page.locator("#net-members button")).to_have_count(len(old_net["pins"]))
                first_pin = old_net["pins"][0]
                key_pin = first_pin["ref"] + ":" + first_pin["pin"]
                page.locator('#net-members [data-logical-pin="' + key_pin + '"]').click()
                expect(page.locator('#block-preview [data-pad="' + key_pin + '"]')).to_have_attribute("aria-pressed", "true")
                page.locator("#rename-net-value").fill(changed_doc["nets"][1]["name"])
                page.locator("#rename-net").click()
                expect(page.locator("#status")).to_contain_text("変更を拒否")
                assert json.loads(page.locator("#current").input_value()) == changed_doc
                page.locator("#rename-net-value").fill("NET_RENAME_TEST")
                page.locator("#rename-net").click()
                expect(page.locator("#status")).to_contain_text("ネット名を更新")
                renamed_doc = json.loads(page.locator("#current").input_value())
                assert renamed_doc["nets"][0] == {**old_net, "name": "NET_RENAME_TEST"}
                assert renamed_doc["routes"] == [{**route, "net": "NET_RENAME_TEST"} if route["net"] == old_net["name"] else route for route in changed_doc["routes"]]
                expect(page.locator("#net-members button")).to_have_count(len(old_net["pins"]))
                page.locator("#undo-design").click()
                assert json.loads(page.locator("#current").input_value()) == changed_doc
                page.locator("#undo-design").click()
                assert json.loads(page.locator("#current").input_value()) == doc
                expect(page.locator("#redo-design")).to_be_enabled()
                page.locator("#redo-design").click()
                assert json.loads(page.locator("#current").input_value()) == changed_doc
                page.locator("#undo-design").click()
                assert json.loads(page.locator("#current").input_value()) == doc
                # A new accepted edit after undo drops the redo branch.
                page.locator("#edit-route-id").select_option(last["id"])
                page.locator("#edit-route-width").fill("0.24")
                page.locator("#update-route").click()
                expect(page.locator("#status")).to_contain_text("配線を編集")
                expect(page.locator("#redo-design")).to_be_disabled()
                page.locator("#undo-design").click()
                assert json.loads(page.locator("#current").input_value()) == doc
                page.locator("#edit-route-id").select_option(last["id"])
                page.once("dialog", lambda dialog: dialog.dismiss())
                page.locator("#remove-route").click()
                assert json.loads(page.locator("#current").input_value()) == doc
                page.once("dialog", lambda dialog: dialog.accept())
                page.locator("#remove-route").click()
                expect(page.locator("#status")).to_contain_text("配線を削除")
                assert json.loads(page.locator("#current").input_value())["nets"] == doc["nets"]
                assert json.loads(page.locator("#current").input_value())["routes"] == doc["routes"][:-1]
                restore = {"remove": empty, "add": {**empty, "routes": [last]}}
                page.locator("#block").fill(json.dumps(restore))
                page.once("dialog", lambda dialog: dialog.accept())
                page.locator("#replace-block").click()
                assert json.loads(page.locator("#current").input_value()) == doc
                page.locator("#placement-ref").select_option(doc["components"][0]["ref"])
                page.locator("#remove-component").click()
                expect(page.locator("#status")).to_contain_text("変更を拒否")
                assert json.loads(page.locator("#current").input_value()) == doc
                page.locator("#block").fill(json.dumps({**empty, "routes": doc["routes"]}))
                with page.expect_popup() as opened:
                    page.locator("#review-handoff").click()
                review = opened.value
                try:
                    expect(review.locator("#fresh-source-note")).to_contain_text("スナップショットを受信")
                    expect(review.locator("#fresh-source-note")).to_contain_text("未送信")
                    expect(review.locator("#status")).to_contain_text("スナップショット受信済み")
                    assert review.evaluate("window.opener === null")
                    assert review.evaluate("localStorage.length") == 0
                    review.once("dialog", lambda dialog: dialog.dismiss())
                    review.locator("#fresh-open").click()
                    expect(review.locator("#status")).to_contain_text("スナップショット受信済み")
                finally:
                    review.close()
                assert json.loads(page.locator("#current").input_value()) == doc
                page.locator("#apply").click()
                expect(page.locator("#status")).to_contain_text("変更を拒否")
                assert json.loads(page.locator("#current").input_value()) == doc
                with page.expect_download() as saved:
                    page.locator("#save").click()
                assert json.loads(Path(saved.value.path()).read_text(encoding="utf8")) == doc
                # A canceled replacement or invalid imported file must not lose the current board.
                page.once("dialog", lambda dialog: dialog.dismiss())
                page.locator("#new").click()
                assert json.loads(page.locator("#current").input_value()) == doc
                page.locator("#load").set_input_files({"name":"bad.json","mimeType":"application/json","buffer":b"{}"})
                expect(page.locator("#status")).to_contain_text("読込を拒否")
                assert json.loads(page.locator("#current").input_value()) == doc
                page.once("dialog", lambda dialog: dialog.accept())
                page.locator("#load").set_input_files({"name":"saved.json","mimeType":"application/json","buffer":json.dumps(doc).encode()})
                expect(page.locator("#status")).to_contain_text("検証して読み込み")
                assert json.loads(page.locator("#current").input_value()) == doc
                expect(page.locator("#undo-design")).to_be_disabled()
                expect(page.locator("#redo-design")).to_be_disabled()
            assert page.evaluate("localStorage.length") == 0
            assert not errors, errors
            browser.close()
            print("Chromium detached THT/SMD preview, layer filter, rejection, import and download passed")
    finally:
        server.shutdown()
        server.server_close()
        thread.join()

if __name__ == "__main__":
    run()
