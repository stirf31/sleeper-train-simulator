import functools, http.server, socketserver, threading, os, sys, json
from playwright.sync_api import sync_playwright
DIST, OUT = sys.argv[1], sys.argv[2]; os.makedirs(OUT, exist_ok=True)
Q = sys.argv[3] if len(sys.argv) > 3 else 'quality=high'
class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIST); h.log_message = lambda *a: None
srv = S(('127.0.0.1', 0), h); port = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
shots = json.loads(sys.argv[4]) if len(sys.argv) > 4 else [
  ['street-low', 'orbit', [6, -12.6, 30, -4, -10, -120]],
  ['street-low2', 'orbit', [-14, -12.8, 10, 10, -6, -150]],
  ['wide-high', 'orbit', [-60, 40, 60, 60, 10, -200]],
  ['horizon', 'orbit', [0, 8, 30, 400, 300, -1500]],
  ['window', 'window', None], ['seated', 'seated', None], ['tracking', 'tracking', None]]
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'])
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    errs = []; pg.on('console', lambda m: errs.append(m.text) if m.type in ('error',) or 'GLSL' in m.text else None); pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(f'http://127.0.0.1:{port}/?test&{Q}')
    pg.wait_for_function('() => document.body.dataset.ready === "1"', timeout=180000)
    pg.evaluate('() => __NS.journey.startBiome("tokyo4500")'); pg.evaluate('() => __NS.step(300, 1/60)')
    for name, mode, look in shots:
        pg.evaluate(f'() => __NS.setMode("{mode}")'); pg.evaluate('() => __NS.step(20, 1/60)')
        if look: pg.evaluate(f'() => __NS.lookAt({",".join(map(str, look))})'); pg.evaluate('() => __NS.step(1, 1/60)')
        pg.evaluate('() => __NS.render()'); pg.evaluate('() => __NS.render()')
        r = pg.evaluate('() => __NS.render()')
        pg.screenshot(path=f'{OUT}/{name}.png')
        print(name, r['calls'], r['triangles'])
    print('errors', errs[:5])
