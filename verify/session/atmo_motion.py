"""Popping check for the atmosphere: frame-to-frame mean-luminance steps while the train moves, through the caldera
approach and through a portal swap. usage: python3 verify/session/atmo_motion.py [extra query]"""
import os, sys, json, functools, http.server, socketserver, threading, io
from playwright.sync_api import sync_playwright
from PIL import Image, ImageStat
ROOT = os.environ.get('NS_ROOT') or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
EXTRA = sys.argv[1] if len(sys.argv) > 1 else ''
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl',
        '--disable-gpu-sandbox', '--no-sandbox', '--no-first-run']
# (name, biome, clock, weather, mode, jump, offset, frames, steps per frame)
RUNS = [('caldera-approach', 'hokkaido', 'predawn', 'clear', 'window', 'caldera', -1300, 90, 6),
        ('foothills', 'hokkaido', 'predawn', 'clear', 'window', 'foothills', 0, 90, 6),
        ('portal-hk', 'hokkaido', 'predawn', 'clear', 'seated', 'portal', -500, 110, 10),
        ('tokyo', 'tokyo4500', 'night', 'steady', 'window', None, 0, 90, 3),
        ('desert-berg-rear', 'desert', 'night', 'clear', 'rear', 'at', 10000, 120, 10),
        ('desert-berg-window', 'desert', 'night', 'clear', 'window', 'at', 9800, 120, 10),
        ('tokyo-rear-long', 'tokyo4500', 'night', 'light', 'rear', 'canyon', 0, 120, 8)]
ONLY = set(os.environ.get('ONLY', '').split(',')) - {''}
def serve():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=os.path.join(ROOT, 'dist'))
    h.log_message = lambda *a: None
    class S(socketserver.ThreadingTCPServer):
        allow_reuse_address = True; daemon_threads = True
    s = S(('127.0.0.1', 0), h); threading.Thread(target=s.serve_forever, daemon=True).start()
    return s.server_address[1]
port = serve(); out = {}
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=CHROME, args=ARGS)
    for name, biome, clock, weather, mode, kind, off, frames, k in RUNS:
        if ONLY and name not in ONLY: continue
        pg = b.new_page(viewport={'width': 320, 'height': 180})
        pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&seed=1729&biome={biome}&{EXTRA}', wait_until='load', timeout=180000)
        pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=240000)
        pg.evaluate(f'() => {{ __NS.setStops(false); __NS.setWeather("{weather}"); __NS.setClock("{clock}"); __NS.setLighting("dim"); }}')
        if kind == 'at':
            pg.evaluate(f'() => {{ __NS.step(30, 1/60); __NS.desertGo({off}); }}')
        elif kind:
            r = pg.evaluate(f'() => __NS.jumpTo("{kind}", {off})')
            if r == -1:   # the portal is planned only near the chapter deadline: spend the chapter, then jump
                pg.evaluate('() => { __NS.journey.advance(285); __NS.step(120, 1/60); }')
                r = pg.evaluate(f'() => __NS.jumpTo("{kind}", {off})')
            print(name, 'jump ->', r, flush=True)
        pg.evaluate(f'() => {{ __NS.setMode("{mode}"); __NS.step(120, 1/60); }}')
        lum = []
        for i in range(frames):
            pg.evaluate(f'() => {{ __NS.step({k}, 1/60); __NS.render(); }}')
            im = Image.open(io.BytesIO(pg.screenshot())).convert('L')
            lum.append(ImageStat.Stat(im).mean[0])
        steps = [abs(lum[i + 1] - lum[i]) for i in range(len(lum) - 1)]
        out[name] = {'max_step': round(max(steps), 2), 'p95_step': round(sorted(steps)[int(0.95 * len(steps))], 2),
                     'range': [round(min(lum), 1), round(max(lum), 1)]}
        print(name, out[name], flush=True)
        pg.close()
    b.close()
