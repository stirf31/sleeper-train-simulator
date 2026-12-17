"""Species line-up shots. usage: python3 verify/veg/shoot.py OUT [query...]"""
import functools, http.server, os, socketserver, sys, threading
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); DIST = os.path.join(HERE, 'dist')
ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox']
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIST); h.log_message = lambda *a: None
class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
srv = S(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=ARGS)
    for q in (sys.argv[2:] or ['']):
        pg = b.new_page(viewport={'width': 1600, 'height': 800}); logs = []
        pg.on('console', lambda m: logs.append(m.text[:400])); pg.on('pageerror', lambda e: logs.append(str(e)))
        pg.goto(f'http://127.0.0.1:{srv.server_address[1]}/?{q}'); pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=120000)
        name = q.replace('=', '').replace('&', '_') or 'lineup'
        pg.screenshot(path=f'{out}/{name}.png'); print(name, pg.evaluate('() => window.__info'))
        for l in logs:
            if 'error' in l.lower() or 'warn' in l.lower(): print('  ', l)
        pg.close()
    b.close()
