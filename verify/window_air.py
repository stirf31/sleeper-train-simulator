"""Run after npm run build with Python Playwright, Pillow and Chromium."""
import os
from io import BytesIO
from pathlib import Path
from threading import Thread
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright


def compare(browser, url, tier):
    page = browser.new_page(viewport={"width": 540, "height": 320})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.goto(f"{url}/?test&biome=tokyo4500&seed=1729&mode=seated&candle=off&quality={tier}&air=1",
              wait_until="commit")
    page.wait_for_selector("body[data-ready]", state="attached", timeout=180000)
    page.evaluate("() => { __NS.step(95); __NS.render() }")
    for blind in ["open", "closed"]:
        if blind == "closed":
            page.evaluate("() => { __NS.setBlind(1,true); __NS.step(2); __NS.render() }")
        counts = []
        shots = []
        for mode in ["on", "off"]:
            if mode == "off":
                page.keyboard.press("v")
            counts.append(page.evaluate("() => __NS.render().calls"))
            data = page.screenshot(path=str(out / f"{tier}-{blind}-{mode}.png"))
            shots.append(Image.open(BytesIO(data)).convert("RGB"))
        page.keyboard.press("v")
        delta = ImageChops.difference(*shots)
        active = tier != "low" and blind == "open"
        print(tier, blind, counts, delta.getextrema(), errors[:2], flush=True)
        assert not errors and page.evaluate("() => __NS.renderer.getContext().getError()") == 0
        assert counts[0] - counts[1] == (2 if active else 0)
        if active:
            assert delta.getbbox(), "No visible scattering"
    page.close()


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    out = root / "verify/out/night"
    out.mkdir(parents=True, exist_ok=True)
    handler = partial(SimpleHTTPRequestHandler, directory=str(root / "dist"))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=os.getenv("CHROME"),
            args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"])
        for tier in ["high", "low"]:
            compare(browser, f"http://127.0.0.1:{server.server_port}", tier)
        browser.close()
        server.shutdown()
