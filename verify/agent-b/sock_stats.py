import functools, http.server, socketserver, threading, sys, json
from playwright.sync_api import sync_playwright
DIST = sys.argv[1]
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
srv = S(('127.0.0.1', 0), functools.partial(H, directory=DIST)); port = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
JS = sys.argv[2]
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'])
    pg = b.new_page(viewport={'width': 640, 'height': 360})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high')
    pg.wait_for_function('() => document.body.dataset.ready === "1"', timeout=240000)
    pg.evaluate('() => __NS.journey.startBiome("tokyo4500")'); pg.evaluate('() => __NS.step(240, 1/60)')
    print(json.dumps(pg.evaluate(JS), indent=1)[:6000])
