import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
"""Hokkaido mountain section shots. usage: mtn.py TAG DIST"""
import sys, json
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
tag, dist = sys.argv[1], sys.argv[2]
shoot.DIST = dist
spots = json.loads(sys.argv[3]) if len(sys.argv) > 3 else [['pass', 650], ['gorge', -150], ['gorge', 330]]
clocks = (sys.argv[4] if len(sys.argv) > 4 else 'night,dawn').split(',')
views = (sys.argv[5] if len(sys.argv) > 5 else 'window,seated,tracking,wide').split(',')
msgs = []
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    port = shoot.serve()
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.on('console', lambda m: msgs.append(f'{m.type}: {m.text[:300]}') if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: msgs.append(f'pageerror: {e}'))
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&light=dim', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    pg.evaluate('() => { __NS.setStops(false); __NS.setWeather("clear"); }')
    for i, (kind, off) in enumerate(spots):
        for clk in clocks:
            pg.evaluate(f'() => {{ __NS.setClock("{clk}"); }}')
            d = pg.evaluate(f'() => __NS.jumpTo("{kind}", {off})')
            if d < 0:
                # already inside: jump to the event after the current one of that kind is not possible; try previous
                print('no', kind, off); continue
            for v in views:
                pg.evaluate(f'() => {{ __NS.setMode("{v}"); __NS.step(150, 1/60); }}')
                r = pg.evaluate('() => __NS.render()')
                pg.screenshot(path=f'{NS_ROOT}/verify/out/qa/mtn/{tag}-{i}{kind}-{clk}-{v}.png')
                print(i, kind, off, clk, v, round(d), r['calls'], r['triangles'], flush=True)
            # rewind so the next clock finds the same event again
            pg.evaluate(f'() => {{ __NS.state.train.trackDistance = {d} - {off} - 400; __NS.step(10, 1/60); }}')
    b.close()
print('console:', msgs[:8])
