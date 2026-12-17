"""Run after npm run build. Pass a served build URL and optionally a quality tier."""
import os
import sys
from playwright.sync_api import sync_playwright

def check(browser, url, tier):
    page = browser.new_page(viewport={"width": 480, "height": 300})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
    page.goto(f"{url}?test&seed=1729&biome=tokyo4500&quality={tier}&mode=seated")
    page.wait_for_selector("body[data-ready]", state="attached", timeout=120000)
    stats = page.evaluate("""() => {
      const sim = window.__NS;
      let drops = 0, peak = 0, lit = 0, first = null;
      let previous = [];
      for (let frame = 1; frame <= 1800; frame++) {
        sim.step(1, 1/60);
        const beams = sim.beamDebug();
        const active = beams.filter(b => b.slot >= 0);
        peak = Math.max(peak, active.length);
        if (active.some(b => b.w > 0.5)) lit++;
        for (const b of beams) {
          if (b.slot < 0 && b.w > 0.05 && previous.some(p => p.id === b.id)) {
            drops++;
            first ??= { frame, id: b.id, weight: b.w };
          }
        }
        previous = active;
      }
      return { drops, first, peak, lit, calls: sim.render().calls };
    }""")
    print(tier, stats, errors[:2], flush=True)
    page.close()
    return not errors and stats["lit"] > 0 and stats["peak"] == (3 if tier == "low" else 4) and stats["drops"] == 0

if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROME"),
            args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"])
        results = [check(browser, sys.argv[1], tier) for tier in (sys.argv[2:] or ["low", "high"])]
        browser.close()
        sys.exit(0 if all(results) else 1)
