"""Desert QA: fixed shots across erg / flats stretches (inselbergs, gravel plains, dunes, horizon).
usage: python3 verify/session/desert.py OUT_DIR [extra query]
Same seed / position / clock / weather per shot, so two runs (e.g. atmo=off vs default) compare pixel for pixel.
Also reports console errors, shader diagnostics and draw calls."""
import os, sys, json, functools, http.server, socketserver, threading
from playwright.sync_api import sync_playwright
ROOT = os.environ.get('NS_ROOT') or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DIST = os.path.join(ROOT, 'dist')
OUT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, 'verify', 'out', 'desert')
EXTRA = sys.argv[2] if len(sys.argv) > 2 else ''
QUALITY = os.environ.get('Q', 'high')
ONLY = set(os.environ.get('ONLY', '').split(',')) - {''}
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl',
        '--disable-gpu-sandbox', '--no-sandbox', '--no-first-run']
os.makedirs(OUT, exist_ok=True)

# (name, biome, clock, weather, lighting, mode, jump kind, jump offset)
SHOTS = [
    ('window-flats', 'desert', 'night', 'clear', 'dim', 'window', 'flats', 300),
    ('window-erg', 'desert', 'night', 'clear', 'dim', 'window', 'erg', 400),
    ('front-flats', 'desert', 'night', 'clear', 'candle', 'front34', 'flats', 600),
    ('rear-flats', 'desert', 'night', 'clear', 'candle', 'rear', 'flats', 900),
    ('wide-flats', 'desert', 'night', 'clear', 'candle', 'wide', 'flats', 500),
    ('orbit-erg', 'desert', 'night', 'clear', 'candle', 'orbit', 'erg', 700),
    ('tracking-pylons', 'desert', 'dusk', 'clear', 'candle', 'tracking', 'pylons', 300),
    ('window-berg-dome', 'desert', 'night', 'clear', 'dim', 'window', 'at', 10335),
    ('window-berg-butte', 'desert', 'night', 'clear', 'dim', 'window', 'at', 1700),
    ('rear-berg', 'desert', 'night', 'clear', 'candle', 'rear', 'at', 11200),
    ('wide-erg-high', 'desert', 'night', 'clear', 'candle', 'wide', 'erg', 900),
    ('wide-erg-high-lightsoff', 'desert', 'night', 'clear', 'off', 'wide', 'erg', 900),
    ('wide-erg-high-far', 'desert', 'night', 'clear', 'candle', 'wide', 'erg', 900),
    ('wide-flats-high-far', 'desert', 'night', 'clear', 'candle', 'wide', 'flats', 500),
    ('wide-flats-high', 'desert', 'night', 'clear', 'candle', 'wide', 'flats', 500),
    ('wide-flats-high-lightsoff', 'desert', 'night', 'clear', 'off', 'wide', 'flats', 500),
    ('seated-flats', 'desert', 'night', 'clear', 'candle', 'seated', 'flats', 400),
]

def serve():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIST)
    h.log_message = lambda *a: None
    class S(socketserver.ThreadingTCPServer):
        allow_reuse_address = True; daemon_threads = True
    s = S(('127.0.0.1', 0), h); threading.Thread(target=s.serve_forever, daemon=True).start()
    return s.server_address[1]

port = serve(); errs = []; stats = {}
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=CHROME, args=ARGS)
    for name, biome, clock, weather, light, mode, kind, off in SHOTS:
        if ONLY and name not in ONLY: continue
        pg = b.new_page(viewport={'width': 960, 'height': 540})
        pg.on('console', lambda m: errs.append(f'{m.type}: {m.text[:240]}') if m.type in ('error', 'warning') and 'GPU stall' not in m.text else None)
        pg.on('pageerror', lambda e: errs.append(f'pageerror: {e}'))
        pg.goto(f'http://127.0.0.1:{port}/?test&quality={QUALITY}&auto=0&seed=1729&biome={biome}&{EXTRA}',
                wait_until='load', timeout=180000)
        pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=240000)
        pg.evaluate(f'() => {{ __NS.setStops(false); __NS.setWeather("{weather}"); __NS.setClock("{clock}"); __NS.setLighting("{light}"); }}')
        if kind == 'at': pg.evaluate(f'() => {{ __NS.step(30, 1/60); __NS.desertGo({off}); }}')
        elif kind: pg.evaluate(f'() => __NS.jumpTo("{kind}", {off})')
        pg.evaluate(f'() => {{ __NS.setMode("{mode}"); __NS.step(150, 1/60); }}')
        if '-high' in name: pg.evaluate('() => { __NS.camDolly(120, %s); __NS.step(60, 1/60); }' % ('1.15' if name.endswith('-far') else '0.75'))
        r = pg.evaluate('() => __NS.render()')
        pg.screenshot(path=os.path.join(OUT, name + '.png'))
        stats[name] = {'calls': r['calls'], 'tris': r['triangles']}
        print(name, stats[name], flush=True)
        pg.close()
    b.close()
json.dump({'stats': stats, 'errors': errs}, open(os.path.join(OUT, 'stats.json'), 'w'), indent=1)
print('console errors/warnings:', len(errs)); [print(' ', e) for e in errs[:10]]
