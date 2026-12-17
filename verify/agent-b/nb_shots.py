import functools, http.server, socketserver, threading, os, sys, json, time
from playwright.sync_api import sync_playwright
# usage: nb_shots.py DIST OUT QUERY SHOTS_JSON
DIST, OUT = sys.argv[1], sys.argv[2]; os.makedirs(OUT, exist_ok=True)
Q = sys.argv[3] if len(sys.argv) > 3 else 'quality=high'
class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIST); h.log_message = lambda *a: None
srv = S(('127.0.0.1', 0), h); port = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
shots = json.loads(sys.argv[4])
pre = sys.argv[5] if len(sys.argv) > 5 else ''
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'])
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    errs = []
    pg.on('console', lambda m: errs.append(m.type + ': ' + m.text) if m.type in ('error', 'warning') or 'GLSL' in m.text or '[neon]' in m.text else None)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    t0 = time.time()
    pg.goto(f'http://127.0.0.1:{port}/?test&{Q}')
    pg.wait_for_function('() => document.body.dataset.ready === "1"', timeout=240000)
    print('boot s', round(time.time() - t0, 1))
    pg.evaluate('() => __NS.journey.startBiome("tokyo4500")'); pg.evaluate('() => __NS.step(240, 1/60)')
    if pre: print('pre', pg.evaluate(pre))
    for sh in shots:
        name, mode, look = sh[0], sh[1], sh[2]
        if len(sh) > 3 and sh[3]: pg.evaluate(sh[3])
        pg.evaluate(f'() => __NS.setMode("{mode}")'); pg.evaluate('() => __NS.step(20, 1/60)')
        if isinstance(look, str): look = pg.evaluate(look); print('  look', [round(v, 1) for v in look])
        if look: pg.evaluate(f'() => __NS.lookAt({",".join(map(str, look))})'); pg.evaluate('() => __NS.step(1, 1/60)')
        pg.evaluate('() => __NS.render()'); pg.evaluate('() => __NS.render()')
        r = pg.evaluate('() => __NS.render()')
        pg.screenshot(path=f'{OUT}/{name}.png')
        print(name, r['calls'], r['triangles'])
    print('errors', len(errs)); [print('  ', e[:300]) for e in errs[:12]]
