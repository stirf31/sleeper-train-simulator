import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
import sys
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
shoot.DIST = sys.argv[1]; tag = sys.argv[2]
port = shoot.serve()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    pg = b.new_page(viewport={'width': 1000, 'height': 600})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&biome=hokkaido&light=dim', wait_until='load')
    pg.wait_for_function('() => window.__NS', timeout=120000)
    pg.evaluate('() => { __NS.setClock("night"); __NS.setStops(false); __NS.jumpTo("tunnel", 200); __NS.setMode("tracking"); __NS.step(120, 1/60); __NS.render(); __NS.render(); }')
    pg.screenshot(path=f'{NS_ROOT}/verify/out/qa/spill/{tag}-tunnel.png')
    pg.evaluate('() => { __NS.setMode("seated"); __NS.step(20, 1/60); __NS.render(); __NS.render(); }')
    pg.screenshot(path=f'{NS_ROOT}/verify/out/qa/spill/{tag}-tunnel-seated.png')
    b.close()
