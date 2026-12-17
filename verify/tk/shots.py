import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
"""Tokyo near-field shots. usage: shots.py TAG [DIST] [views...]"""
import sys
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
tag = sys.argv[1]
if len(sys.argv) > 2 and sys.argv[2] != '-': shoot.DIST = sys.argv[2]
views = sys.argv[3:] or ['window', 'seated', 'tracking', 'wide', 'orbit']
msgs = []
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    port = shoot.serve()
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.on('console', lambda m: msgs.append(f'{m.type}: {m.text[:200]}') if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: msgs.append(f'pageerror: {e}'))
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&biome=tokyo4500&light=dim', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    pg.wait_for_timeout(3000)
    pg.evaluate('() => { __NS.setClock("night"); __NS.setStops(false); __NS.step(120, 1/60); }')
    for v in views:
        pg.evaluate(f'() => {{ __NS.setMode("{v}"); __NS.step(30, 1/60); }}')
        r = pg.evaluate('() => __NS.render()')
        pg.screenshot(path=f'{NS_ROOT}/verify/out/qa/tk/{tag}-{v}.png')
        print(v, r['calls'], r['triangles'], flush=True)
    b.close()
print('console:', msgs[:6])
