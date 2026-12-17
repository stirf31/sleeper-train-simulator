"""Ground-snow QA (Hokkaido): exterior presets + a low close look over open snow, and a 2-frame twinkle diff
(camera moved 4 cm). usage: python3 verify/snow/shoot.py OUT   env: VP=1280x720 Q=&quality=high"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'glass'))
from shoot import serve, ARGS
from playwright.sync_api import sync_playwright
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
vw, vh = (int(v) for v in os.environ.get('VP', '1280x720').split('x'))
port = serve()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=ARGS)
    pg = b.new_page(viewport={'width': vw, 'height': vh}); logs = []
    pg.on('console', lambda m: logs.append(f'{m.type}: {m.text[:300]}'))
    pg.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
    pg.goto(f'http://127.0.0.1:{port}/?test&auto=0&mode=tracking{os.environ.get("Q", "&quality=high")}', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    pg.evaluate('() => __NS.step(240, 1/60)')
    for mode in ('tracking', 'wide', 'rear', 'front34'):
        pg.evaluate(f'() => __NS.setMode("{mode}")'); pg.evaluate('() => __NS.step(90, 1/60)')
        r = pg.evaluate('() => __NS.render()'); pg.screenshot(path=f'{out}/{mode}.png'); print(mode, r, flush=True)
    # low look across open snow beside the line (train-local), then the same view nudged 4 cm sideways
    pg.evaluate('() => __NS.setMode("tracking")'); pg.evaluate('() => __NS.step(30, 1/60)')
    for tag, dx in (('close', 0.0), ('close-b', 0.04)):
        pg.evaluate(f'() => {{ __NS.lookAt(9 + {dx}, 1.6, 6, 16, 0.2, -6); __NS.step(1, 1/600); }}')
        pg.evaluate('() => __NS.render()'); pg.screenshot(path=f'{out}/{tag}.png')
    # high look over the open field beside the line (like the user's "Alongside" framing)
    pg.evaluate('() => { __NS.lookAt(6, 11, 10, 34, 0, -22); __NS.step(1, 1/600); }')
    pg.evaluate('() => __NS.render()'); pg.screenshot(path=f'{out}/field.png')
    diag = pg.evaluate('''() => (__NS.renderer.info.programs || []).map(p => ({ok: p.diagnostics ? p.diagnostics.runnable : true,
        log: p.diagnostics ? [p.diagnostics.programLog, p.diagnostics.fragmentShader.log].join(' ').trim() : ''})).filter(p => !p.ok || p.log)''')
    print('gl', pg.evaluate('() => __NS.renderer.getContext().getError()'), 'diag', str(diag)[:1500])
    for l in logs:
        if 'ReadPixels' not in l and ('error' in l.lower() or 'warn' in l.lower()): print('  ', l)
    b.close()
