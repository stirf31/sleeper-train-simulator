import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
"""Same-position stills: Tokyo bed view looking up + window view, stopped next to a lamp, and a moving pass."""
import sys
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
tag, dist = sys.argv[1], sys.argv[2]
shoot.DIST = dist
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    port = shoot.serve()
    pg = b.new_page(viewport={'width': 960, 'height': 540})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&biome=tokyo4500&light=off&lightdebug', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    pg.wait_for_timeout(1500)
    pg.evaluate('() => { __NS.setClock("night"); __NS.setStops(false); __NS.setLighting("off"); __NS.setMode("bed"); __NS.step(240, 1/60); }')
    for i in range(6):
        pg.evaluate('() => __NS.step(18, 1/60)'); pg.evaluate('() => __NS.render()')
        pg.screenshot(path=f'{NS_ROOT}/verify/out/qa/vid/{tag}-s{i}.png')
    b.close()
