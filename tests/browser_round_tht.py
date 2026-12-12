"""Chromium regression against built static site; no user storage or external network."""
import functools
import http.server
import json
from pathlib import Path
import threading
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
            text = page.locator("#input").input_value()
            data = json.loads(text)
            data["routes"][0]["layer"] = "bottom"
            page.locator("#input").fill(json.dumps(data))
            expect(page.locator("#save")).to_be_disabled()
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
