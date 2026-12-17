import functools, http.server, socketserver, threading, os, sys, json
from playwright.sync_api import sync_playwright
# usage: nb_prev.py OUT "view1,view2" [extra query]
OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
views = sys.argv[2].split(','); Q = sys.argv[3] if len(sys.argv) > 3 else ''
DIST = os.path.join(os.path.dirname(__file__), '../../dist-b-prev')
class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
h = functools.partial(H, directory=DIST)
srv = S(('127.0.0.1', 0), h); port = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'])
    for v in views:
        pg = b.new_page(viewport={'width': 1280, 'height': 1280 if 'atlas' in Q else 720})
        errs = []
        pg.on('console', lambda m: errs.append(m.type + ': ' + m.text) if m.type in ('error', 'warning') else None)
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(f'http://127.0.0.1:{port}/?test&view={v}&{Q}')
        pg.wait_for_function('() => document.title === "ready"', timeout=240000)
        info = pg.evaluate('() => ({ms: __nb.ms, neonMs: __nb.neonMs, calls: __nb.calls, programs: __nb.programs})')
        pg.screenshot(path=f'{OUT}/{v}.png')
        print(v, 'neonMs', info.get('neonMs'), 'ms', info['ms'], 'calls', info['calls'], 'bad programs', len(info['programs']), json.dumps(info['programs'])[:1200]); [print('  ', e[:1200]) for e in errs[:4]]
        pg.close()
