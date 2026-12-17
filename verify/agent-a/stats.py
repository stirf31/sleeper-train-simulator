# python3 verify/agent-a/stats.py dist-a quality=low
import functools, http.server, socketserver, threading, sys, json
from playwright.sync_api import sync_playwright
DIST, Q = sys.argv[1], sys.argv[2]
class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIST); h.log_message = lambda *a: None
srv = S(('127.0.0.1', 0), h); port = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
JS = '''() => { const root = __NS.scene.getObjectByName('tokyo4500'); let calls = 0, tris = 0, mine = 0, mineT = 0; const parts = [];
  root.traverse((m) => { if (!m.isMesh) return; let vis = true; for (let o = m; o; o = o.parent) if (!o.visible) vis = false; if (!vis) return;
    const n = m.isInstancedMesh ? m.count : 1; if (n === 0) return; const g = m.geometry; const t = (g.index ? g.index.count : g.attributes.position.count) / 3 * n;
    calls++; tris += t; if (!m.name.startsWith('tk-neon')) { mine++; mineT += t; } parts.push(m.name + '=' + Math.round(t/1000) + 'k'); });
  const reg = root.userData.registry; const ch = [...reg.chunks()]; const per = {};
  for (const c of ch) { const p = c.id.split(':')[0]; per[p] = per[p] || [0, 0, 0]; per[p][0]++; per[p][1] += c.sockets.length; per[p][2] += c.zones.length; }
  const kinds = {}; for (const s of reg.sockets()) kinds[s.kind] = (kinds[s.kind] || 0) + 1;
  const arch = {}; for (const s of reg.sockets()) arch[s.archetype] = (arch[s.archetype] || 0) + 1;
  return { tokyoCalls: calls, tokyoTris: Math.round(tris/1000) + 'k', myCalls: mine, myTris: Math.round(mineT/1000) + 'k', chunks: per, kinds, arch, parts: parts.join(' ') }; }'''
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'])
    pg = b.new_page(viewport={'width': 960, 'height': 540})
    errs = []; pg.on('console', lambda m: errs.append(m.type + ': ' + m.text[:400]) if m.type == 'error' or 'GLSL' in m.text else None); pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(f'http://127.0.0.1:{port}/?test&biome=tokyo4500&{Q}')
    pg.wait_for_function('() => document.body.dataset.ready === "1"', timeout=240000)
    pg.evaluate('() => __NS.step(240, 1/60)')
    for kind in [None, 'canyon', 'arcology', 'bay']:
        if kind: pg.evaluate(f'() => __NS.jumpTo("{kind}", 100)'); pg.evaluate('() => __NS.step(60, 1/60)')
        for mode in ['window', 'wide']:
            pg.evaluate(f'() => __NS.setMode("{mode}")'); pg.evaluate('() => __NS.step(10, 1/60)')
            r = pg.evaluate('() => __NS.render()')
            print(kind, mode, 'frame', r)
        print(json.dumps(pg.evaluate(JS)))
    print('errors', len(errs)); [print(' ', e) for e in errs[:5]]
