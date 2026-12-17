"""Auto-Cinematic check: approach set pieces with Auto on, log the director's shot choices once per
simulated second, and capture a frame whenever a new shot starts."""
import functools, http.server, json, os, socketserver, sys, threading
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, os.environ.get('NS_OUT', 'dist'))
class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIST); h.log_message = lambda *a: None
srv = S(('127.0.0.1', 0), h); port = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
out = os.path.join(ROOT, 'verify', 'out', 'director'); os.makedirs(out, exist_ok=True)
plan = json.loads(sys.argv[1]) if len(sys.argv) > 1 else [["station", -380, 60], ["gorge", -520, 75], ["tunnel", 20, 20]]
errors = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox', '--disable-background-networking'])
    pg = b.new_page(viewport={'width': 960, 'height': 540})
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=120000)
    pg.evaluate('() => __NS.setAuto(true)')
    for kind, off, secs in plan:
        pg.evaluate(f'() => __NS.jumpTo("{kind}", {off})')
        last = None
        for t in range(secs):
            pg.evaluate('() => __NS.step(60, 1/60)')
            sh = pg.evaluate('() => __NS.shot()')
            key = (sh['mode'], sh['anchor'])
            if key != last:
                pg.evaluate('() => __NS.step(70, 1/60)')  # let fades/transitions settle
                pg.evaluate('() => __NS.render()')
                name = f"{kind}-{t:03d}-{sh['anchor'] or sh['mode']}.png"
                pg.screenshot(path=os.path.join(out, name))
                print(f'{kind:8s} t={t:3d}s  mode={sh["mode"]:9s} anchor={sh["anchor"]}  auto={sh["auto"]}  -> {name}', flush=True)
                last = key
    b.close()
srv.shutdown()
print('page errors:', errors)
