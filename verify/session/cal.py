import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
"""Caldera shots. usage: cal.py TAG DIST [spots-json] [clocks] [views]"""
import sys, json
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
tag, dist = sys.argv[1], sys.argv[2]
shoot.DIST = dist
spots = json.loads(sys.argv[3]) if len(sys.argv) > 3 else [['caldera', 300], ['caldera', 700]]
clocks = (sys.argv[4] if len(sys.argv) > 4 else 'night,dawn').split(',')
views = (sys.argv[5] if len(sys.argv) > 5 else 'window,seated,tracking,wide').split(',')
STEP = 200
q = sys.argv[6] if len(sys.argv) > 6 else 'high'
msgs = []
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    port = shoot.serve()
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.on('console', lambda m: msgs.append(f'{m.type}: {m.text[:300]}') if m.type in ('error',) else None)
    pg.on('pageerror', lambda e: msgs.append(f'pageerror: {e}'))
    pg.goto(f'http://127.0.0.1:{port}/?test&quality={q}&auto=0&light=dim', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    pg.evaluate('() => { __NS.setStops(false); __NS.setWeather("clear"); }')
    base = None
    for i, (kind, off) in enumerate(spots):
        for clk in clocks:
            pg.evaluate(f'() => __NS.setClock("{clk}")')
            if base is None:
                base = pg.evaluate(f'() => __NS.jumpTo("{kind}", 0)')
            for v in views:
                pg.evaluate(f'() => {{ __NS.state.train.trackDistance = {base} + {off} - 40; __NS.setMode("{v}"); __NS.step({STEP}, 1/60); }}')
                r = pg.evaluate('() => __NS.render()')
                pg.screenshot(path=f'{NS_ROOT}/verify/out/qa/mtn/{tag}-{i}{kind}{off}-{clk}-{v}.png')
                print(i, kind, off, clk, v, r['calls'], r['triangles'], flush=True)
    diag = pg.evaluate('''() => (__NS.renderer.info.programs || []).map(p => ({ok: p.diagnostics ? p.diagnostics.runnable : true,
            log: p.diagnostics ? [p.diagnostics.programLog, p.diagnostics.fragmentShader.log, p.diagnostics.vertexShader.log].join(' ').trim() : ''})).filter(p => !p.ok || p.log)''')
    print('diag', json.dumps(diag)[:3000])
    b.close()
print('console:', msgs[:8])
