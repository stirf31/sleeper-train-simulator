import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
"""Near-track kit shots across worlds. usage: near2.py TAG [DIST]"""
import sys
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
tag = sys.argv[1]
if len(sys.argv) > 2 and sys.argv[2] != '-': shoot.DIST = sys.argv[2]
SH = [('hokkaido', 'station', 20, 'window', 300), ('hokkaido', 'station', 20, 'tracking', 300), ('hokkaido', 'gorge', 300, 'window', 30),
      ('hokkaido', 'gorge', 300, 'tracking', 30), ('desert', None, 0, 'window', 60), ('desert', None, 0, 'tracking', 60)]
msgs = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    port = shoot.serve()
    for i, (bio, kind, off, mode, steps) in enumerate(SH):
        pg = b.new_page(viewport={'width': 1100, 'height': 650})
        pg.on('pageerror', lambda e: msgs.append(str(e)))
        pg.on('console', lambda m: msgs.append(m.text[:160]) if m.type == 'error' else None)
        pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&biome={bio}&light=dim', wait_until='load')
        pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
        pg.wait_for_timeout(2500)
        j = f'__NS.setStops(true); __NS.jumpTo("{kind}", {off});' if kind else ''
        pg.evaluate(f'() => {{ __NS.setClock("night"); __NS.setWeather("light"); {j} __NS.setMode("{mode}"); __NS.step({steps}, 1/60); __NS.render(); __NS.render(); }}')
        pg.screenshot(path=f'{NS_ROOT}/verify/out/qa/near/{tag}-{i}-{bio}-{kind}-{mode}.png'); print(i, flush=True)
        pg.close()
    b.close()
print('errors', msgs[:5])
