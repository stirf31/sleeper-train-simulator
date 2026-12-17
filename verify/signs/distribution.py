# Sign distribution metrics (Agent 3).
#   NS_OUT=dist-a3 node scripts/build.mjs
#   python3 verify/signs/distribution.py dist-a3 [--before dist-a3-before] [--d0 0 --d1 8000] [--quality high]
# Streams the real Tokyo 4500 city over [d0, d1] (setting the train distance and stepping), collects every
# BuildingSocket from __NB.registry and the live mega-ad instances ('tk-mega-screens' / 'tk-mega-holos' /
# 'tk-mega-cats'), then runs layoutSigns() over the collected sockets as the ride would (window every 120 m) with
# verify/signs/harness.ts (bundled by esbuild, run by node) and prints the metrics as JSON.
import argparse, functools, http.server, json, os, socketserver, subprocess, sys, threading
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
ESBUILD = '/opt/npm-tools/node_modules/.bin/esbuild'
ap = argparse.ArgumentParser()
ap.add_argument('dist')
ap.add_argument('--before', default=None, help='a dist built before the change (mega-ad mix comparison)')
ap.add_argument('--d0', type=int, default=0)
ap.add_argument('--d1', type=int, default=8000)
ap.add_argument('--quality', default='high')
ap.add_argument('--out', default=os.path.join(ROOT, 'verify/signs/out'))
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)

COLLECT = '''(D) => {
  __NS.state.train.trackDistance = D; __NS.step(3, 1/60);
  const socks = []; for (const c of __NB.registry.chunks()) c.sockets.forEach((s, i) => socks.push([c.id + '#' + i, s]));
  const root = __NS.scene.getObjectByName('tk-mega-ads'); const mega = { screens: [], holos: [], cats: [] };
  if (root) for (const [name, key] of [['tk-mega-screens', 'screens'], ['tk-mega-holos', 'holos'], ['tk-mega-cats', 'cats']]) {
    const m = root.getObjectByName(name); if (!m) continue;
    const anchor = D - m.parent.position.z; const e = m.instanceMatrix.array; const at = m.geometry.getAttribute('aMg');
    for (let i = 0; i < m.count; i++) {
      const o = i * 16; let x = e[o + 12], z = e[o + 14];
      if (key === 'screens') { x += e[o] / 2 + e[o + 8] / 2; z += e[o + 2] / 2 + e[o + 10] / 2; }
      mega[key].push({ u: anchor - z, x, c: key === 'screens' ? Math.round(at.getX(i)) : -1 });
    }
  }
  return { socks, mega };
}'''


def collect(dist, want_sockets):
    class S(socketserver.ThreadingTCPServer):
        allow_reuse_address = True; daemon_threads = True
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=dist); h.log_message = lambda *x: None
    srv = S(('127.0.0.1', 0), h); port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    socks, mega, errs = {}, {'screens': {}, 'holos': {}, 'cats': {}}, []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'])
        pg = b.new_page(viewport={'width': 480, 'height': 270})
        pg.on('console', lambda m: errs.append(m.text[:300]) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: errs.append(str(e)[:300]))
        pg.goto(f'http://127.0.0.1:{port}/?test&biome=tokyo4500&quality={a.quality}')
        pg.wait_for_function('() => document.body.dataset.ready === "1"', timeout=240000)
        for D in range(a.d0 - 400, a.d1 + 401, 400):
            r = pg.evaluate(COLLECT, D)
            if want_sockets:
                for k, s in r['socks']: socks[k] = s
            for key, lst in r['mega'].items():
                for e in lst: mega[key][(round(e['u']), round(e['x']))] = e
        pg.evaluate('() => __NS.render()')
        b.close()
    srv.shutdown()
    return list(socks.values()), {k: list(v.values()) for k, v in mega.items()}, errs


harness = os.path.join(a.out, 'harness.mjs')
subprocess.run([ESBUILD, os.path.join(ROOT, 'verify/signs/harness.ts'), '--bundle', '--platform=node', '--format=esm',
                f'--outfile={harness}', '--log-level=warning'], check=True)
sockets, mega_after, errs = collect(a.dist, True)
data = {'sockets': sockets, 'mega': {'after': mega_after}, 'd0': a.d0, 'd1': a.d1}
errs_before = []
if a.before:
    _, mega_before, errs_before = collect(a.before, False)
    data['mega']['before'] = mega_before
path = os.path.join(a.out, 'data.json')
json.dump(data, open(path, 'w'))
rep = json.loads(subprocess.run(['node', harness, path], check=True, capture_output=True, text=True).stdout)
rep['sockets'] = len(sockets)
rep['consoleErrors'] = errs
if a.before: rep['consoleErrorsBefore'] = errs_before
json.dump(rep, open(os.path.join(a.out, 'report.json'), 'w'), indent=1)
print(json.dumps(rep, indent=1, ensure_ascii=False))
