"""Tokyo facade QA: fixed shots along the city (weathering, variety, interiors, billboard light).
usage: python3 verify/session/tokyo.py OUT_DIR [extra query, e.g. "tkage=0"]
Same seed / position / clock / weather per shot, so two runs (e.g. atmo=off vs default) compare pixel for pixel.
Also reports console errors, shader diagnostics and draw calls."""
import os, sys, json, functools, http.server, socketserver, threading
from playwright.sync_api import sync_playwright
ROOT = os.environ.get('NS_ROOT') or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DIST = os.path.join(ROOT, 'dist')
OUT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, 'verify', 'out', 'tokyo')
EXTRA = sys.argv[2] if len(sys.argv) > 2 else ''
QUALITY = os.environ.get('Q', 'high')
ONLY = set(os.environ.get('ONLY', '').split(',')) - {''}
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl',
        '--disable-gpu-sandbox', '--no-sandbox', '--no-first-run']
os.makedirs(OUT, exist_ok=True)

# (name, biome, clock, weather, lighting, mode, jump kind, jump offset)
SHOTS = [
    ('window-avenue', 'tokyo4500', 'night', 'light', 'dim', 'window', 'avenue', 150),
    ('window-canyon', 'tokyo4500', 'night', 'light', 'dim', 'window', 'canyon', 150),
    ('window-canal', 'tokyo4500', 'night', 'light', 'dim', 'window', 'canal', 150),
    ('orbit-canyon', 'tokyo4500', 'night', 'light', 'candle', 'orbit', 'canyon', 400),
    ('tracking-avenue', 'tokyo4500', 'night', 'light', 'candle', 'tracking', 'avenue', 300),
    ('rear-canyon', 'tokyo4500', 'night', 'light', 'candle', 'rear', 'canyon', 250),
    ('front-shuto', 'tokyo4500', 'night', 'light', 'candle', 'front34', 'shuto', 200),
    ('wide-arcology', 'tokyo4500', 'night', 'light', 'candle', 'wide', 'arcology', 200),
    ('morning-window-avenue', 'tokyo4500', 'morning', 'clear', 'dim', 'window', 'avenue', 150),
    ('morning-rear-canyon', 'tokyo4500', 'morning', 'clear', 'candle', 'rear', 'canyon', 250),
    ('seated-avenue', 'tokyo4500', 'night', 'light', 'candle', 'seated', 'avenue', 500),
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
        if kind: pg.evaluate(f'() => __NS.jumpTo("{kind}", {off})')
        pg.evaluate(f'() => {{ __NS.setMode("{mode}"); __NS.step(150, 1/60); }}')
        r = pg.evaluate('() => __NS.render()')
        pg.screenshot(path=os.path.join(OUT, name + '.png'))
        stats[name] = {'calls': r['calls'], 'tris': r['triangles']}
        print(name, stats[name], flush=True)
        pg.close()
    b.close()
json.dump({'stats': stats, 'errors': errs}, open(os.path.join(OUT, 'stats.json'), 'w'), indent=1)
print('console errors/warnings:', len(errs)); [print(' ', e) for e in errs[:10]]
