import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
"""Window-spill QA: same scene from before / after builds. usage: spill.py DIST TAG [views...]"""
import sys, os
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
shoot.DIST = sys.argv[1]; tag = sys.argv[2]
VIEWS = sys.argv[3:] or ['window', 'seated', 'bed', 'tracking', 'wide', 'orbit']
OUT = f'{NS_ROOT}/verify/out/qa/spill'
port = shoot.serve()
extra = os.environ.get('Q', '')
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    pg = b.new_page(viewport={'width': 1280, 'height': 760})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&biome=hokkaido&light=dim{extra}', wait_until='load')
    pg.wait_for_function('() => window.__NS', timeout=120000)
    pg.evaluate('() => { __NS.setClock("night"); __NS.setWeather("light"); __NS.setStops(false); __NS.jumpTo("open", 60); __NS.step(90, 1/60); }')
    for v in VIEWS:
        pg.evaluate(f'() => {{ __NS.setMode("{v}"); __NS.step(20, 1/60); __NS.render(); __NS.render(); }}')
        pg.screenshot(path=f'{OUT}/{tag}-{v}.png')
        print(tag, v, flush=True)
    b.close()
