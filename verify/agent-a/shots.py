# Agent A preview: python3 verify/agent-a/shots.py dist-a OUTDIR quality=high '[["name","mode",[look]|null, "jumpKind"|null, offset]]'
import functools, http.server, socketserver, threading, os, sys, json
from playwright.sync_api import sync_playwright
DIST, OUT = sys.argv[1], sys.argv[2]; os.makedirs(OUT, exist_ok=True)
Q = sys.argv[3] if len(sys.argv) > 3 else 'quality=high'
class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIST); h.log_message = lambda *a: None
srv = S(('127.0.0.1', 0), h); port = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
shots = json.loads(sys.argv[4]) if len(sys.argv) > 4 else [
  ['window', 'window', None, None, 0],
  ['street-low', 'orbit', [6, -12.7, 30, -4, -8, -120], None, 0],
  ['street-low2', 'orbit', [-14, -12.8, 10, 10, -4, -150], None, 0],
  ['wide-high', 'orbit', [-60, 40, 60, 60, 10, -200], None, 0],
  ['horizon', 'orbit', [0, 8, 30, 400, 300, -1500], None, 0],
  ['canyon', 'orbit', [-10, 20, 40, 30, 20, -160], 'canyon', 200],
  ['shuto', 'orbit', [-50, 30, 60, 30, 0, -200], 'shuto', 200],
  ['arcology', 'orbit', [-20, 10, 60, 40, 80, -300], 'arcology', 0],
  ['bay', 'orbit', [-40, 30, 40, 200, 40, -500], 'bay', 200],
]
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'])
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    errs = []; pg.on('console', lambda m: errs.append(m.type + ': ' + m.text[:600]) if m.type in ('error', 'warning') or 'GLSL' in m.text else None); pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(f'http://127.0.0.1:{port}/?test&biome=tokyo4500&{Q}')
    pg.wait_for_function('() => document.body.dataset.ready === "1"', timeout=240000)
    pg.evaluate('() => __NS.step(240, 1/60)')
    for name, mode, look, jump, off in shots:
        if jump: pg.evaluate(f'() => __NS.jumpTo("{jump}", {off})'); pg.evaluate('() => __NS.step(60, 1/60)')
        pg.evaluate(f'() => __NS.setMode("{mode}")'); pg.evaluate('() => __NS.step(20, 1/60)')
        if look: pg.evaluate(f'() => __NS.lookAt({",".join(map(str, look))})'); pg.evaluate('() => __NS.step(1, 1/60)')
        pg.evaluate('() => __NS.render()'); pg.evaluate('() => __NS.render()')
        r = pg.evaluate('() => __NS.render()')
        pg.screenshot(path=f'{OUT}/{name}.png')
        print(name, r)
    st = pg.evaluate('''() => { const o = []; let tot = 0; const root = __NS.scene.getObjectByName('tokyo4500');
      root.traverse((m) => { if (!m.isMesh || !m.visible) return; const g = m.geometry; const t = (g.index ? g.index.count : g.attributes.position.count) / 3;
        const n = m.isInstancedMesh ? m.count : 1; tot += t * n; o.push(m.name + ':' + n + 'x' + t + '=' + Math.round(t * n / 1000) + 'k'); });
      return o.join(' | ') + ' || TOTAL ' + Math.round(tot / 1000) + 'k'; }''')
    print(st)
    print('errors', len(errs)); [print(' ', e) for e in errs[:8]]
