"""Atmosphere QA: fixed shots across biomes, clock and weather for the two-layer fog (shaders/aerial.ts).
usage: python3 verify/session/atmo.py OUT_DIR [extra query, e.g. "atmo=off" or "mist=1.5&tone=1.1"]
Same seed / position / clock / weather per shot, so two runs (e.g. atmo=off vs default) compare pixel for pixel.
Also reports console errors, shader diagnostics and draw calls."""
import os, sys, json, functools, http.server, socketserver, threading
from playwright.sync_api import sync_playwright
ROOT = os.environ.get('NS_ROOT') or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DIST = os.path.join(ROOT, 'dist')
OUT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, 'verify', 'out', 'atmo')
EXTRA = sys.argv[2] if len(sys.argv) > 2 else ''
ONLY = set(os.environ.get('ONLY', '').split(',')) - {''}
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl',
        '--disable-gpu-sandbox', '--no-sandbox', '--no-first-run']
os.makedirs(OUT, exist_ok=True)

# (name, biome, clock, weather, lighting, mode, jump kind, jump offset)
SHOTS = [
    ('hk-wide-night-clear', 'hokkaido', 'night', 'clear', 'candle', 'wide', None, 0),
    ('hk-wide-predawn-clear', 'hokkaido', 'predawn', 'clear', 'candle', 'wide', None, 0),
    ('hk-window-predawn-clear', 'hokkaido', 'predawn', 'clear', 'dim', 'window', None, 0),
    ('hk-tracking-predawn-clear', 'hokkaido', 'predawn', 'clear', 'candle', 'tracking', None, 0),
    ('hk-wide-predawn-heavy', 'hokkaido', 'predawn', 'heavy', 'candle', 'wide', None, 0),
    ('hk-tracking-dusk-light', 'hokkaido', 'dusk', 'light', 'candle', 'tracking', None, 0),
    ('hk-mtn-window-predawn-clear', 'hokkaido', 'predawn', 'clear', 'dim', 'window', 'foothills', 400),
    ('hk-caldera-window-predawn-clear', 'hokkaido', 'predawn', 'clear', 'dim', 'window', 'caldera', 900),
    ('hk-caldera-wide-dawn-clear', 'hokkaido', 'dawn', 'clear', 'candle', 'wide', 'caldera', 900),
    ('hk-ahead-predawn-clear', 'hokkaido', 'predawn', 'clear', 'candle', 'front34', 'foothills', 200),
    ('hk-mtn-rear-dawn-clear', 'hokkaido', 'dawn', 'clear', 'candle', 'rear', 'foothills', 900),
    ('hk-mtn-wide-dawn-clear', 'hokkaido', 'dawn', 'clear', 'candle', 'wide', 'foothills', 900),
    ('ds-ahead-night', 'desert', 'night', 'clear', 'candle', 'front34', None, 0),
    ('ds-rear-night', 'desert', 'night', 'clear', 'candle', 'rear', None, 0),
    ('ds-wide-night', 'desert', 'night', 'clear', 'candle', 'wide', None, 0),
    ('ds-window-night', 'desert', 'night', 'clear', 'dim', 'window', None, 0),
    ('tk-tracking-night', 'tokyo4500', 'night', 'steady', 'candle', 'tracking', None, 0),
    ('tk-window-night', 'tokyo4500', 'night', 'steady', 'dim', 'window', None, 0),
    ('tk-wide-night', 'tokyo4500', 'night', 'steady', 'candle', 'wide', None, 0),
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
        pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&seed=1729&biome={biome}&{EXTRA}',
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
