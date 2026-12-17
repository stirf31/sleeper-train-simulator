"""Golden images (visual baseline) for docs/screenshots and future diffs.
usage: python3 verify/golden.py [DIST] [OUT]   (defaults: dist, docs/screenshots). Needs Playwright + Chrome ($CHROME)."""
import os, sys, functools, http.server, socketserver, threading
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, 'dist')
OUT = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else os.path.join(ROOT, 'docs', 'screenshots')
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl',
        '--disable-gpu-sandbox', '--no-sandbox', '--no-first-run']
os.makedirs(OUT, exist_ok=True)

def serve():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIST)
    h.log_message = lambda *a: None
    class S(socketserver.ThreadingTCPServer):
        allow_reuse_address = True; daemon_threads = True
    s = S(('127.0.0.1', 0), h); threading.Thread(target=s.serve_forever, daemon=True).start()
    return s.server_address[1]

# (file, biome, clock, lighting, mode, jump kind, jump offset)
SHOTS = [
    ('hokkaido-seated-night', 'hokkaido', 'night', 'candle', 'seated', None, 0),
    ('hokkaido-window-night', 'hokkaido', 'night', 'dim', 'window', None, 0),
    ('hokkaido-bed-off-night', 'hokkaido', 'night', 'off', 'bed', None, 0),
    ('hokkaido-tracking-dusk', 'hokkaido', 'dusk', 'candle', 'tracking', None, 0),
    ('hokkaido-wide-night', 'hokkaido', 'night', 'candle', 'wide', None, 0),
    ('hokkaido-station-seated', 'hokkaido', 'night', 'candle', 'seated', 'station', 120),
    ('hokkaido-caldera-window-dawn', 'hokkaido', 'dawn', 'dim', 'window', 'caldera', 600),
    ('hokkaido-caldera-window-night', 'hokkaido', 'night', 'dim', 'window', 'caldera', 900),
    ('hokkaido-tunnel-seated', 'hokkaido', 'night', 'off', 'seated', 'tunnel', 120),
    ('desert-window-night', 'desert', 'night', 'dim', 'window', None, 0),
    ('desert-tracking-night', 'desert', 'night', 'candle', 'tracking', None, 0),
    ('desert-seated-night', 'desert', 'night', 'candle', 'seated', None, 0),
    ('tokyo-seated-night', 'tokyo4500', 'night', 'candle', 'seated', None, 0),
    ('tokyo-window-night', 'tokyo4500', 'night', 'dim', 'window', None, 0),
    ('tokyo-bed-off-night', 'tokyo4500', 'night', 'off', 'bed', None, 0),
    ('tokyo-tracking-night', 'tokyo4500', 'night', 'candle', 'tracking', None, 0),
    ('tokyo-wide-night', 'tokyo4500', 'night', 'candle', 'wide', None, 0),
]

port = serve()
errs = []
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=CHROME, args=ARGS)
    cur = None; pg = None
    for name, biome, clock, light, mode, kind, off in SHOTS:
        if biome != cur:
            if pg: pg.close()
            pg = b.new_page(viewport={'width': 1280, 'height': 720})
            pg.on('console', lambda m: errs.append(f'{m.type}: {m.text[:200]}') if m.type == 'error' else None)
            pg.on('pageerror', lambda e: errs.append(f'pageerror: {e}'))
            pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&biome={biome}', wait_until='load')
            pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=240000)
            pg.evaluate('() => { __NS.setStops(false); __NS.setWeather("light"); }')
            cur = biome
        pg.evaluate(f'() => {{ __NS.setClock("{clock}"); __NS.setLighting("{light}"); }}')
        if kind:
            pg.evaluate(f'() => __NS.jumpTo("{kind}", {off})')
        pg.evaluate(f'() => {{ __NS.setMode("{mode}"); __NS.step(180, 1/60); }}')
        r = pg.evaluate('() => __NS.render()')
        pg.screenshot(path=os.path.join(OUT, name + '.jpg'), type='jpeg', quality=86)
        print(name, 'calls', r['calls'], 'tris', r['triangles'], flush=True)
    b.close()
print('console errors:', len(errs)); [print(' ', e) for e in errs[:10]]
