"""QA contact sheet: 8 views (street, wide, close-ups per family, a mega LED screen) → verify/out/qa/contact.png
  NS_OUT=dist-qa python3 verify/signs/qa_contact.py [quality=high]"""
import functools, http.server, io, json, os, socketserver, sys, threading
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DIST = os.path.join(ROOT, os.environ.get('NS_OUT', 'dist'))
args = dict(a.split('=', 1) for a in sys.argv[1:] if '=' in a)
Q = args.get('quality', 'high')
OUT = os.path.join(ROOT, 'verify/out/qa'); os.makedirs(OUT, exist_ok=True)
W, H = 800, 450
class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIST); h.log_message = lambda *a: None
srv = S(('127.0.0.1', 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start()
PICK = r"""() => {
  const NS = __NS, NB = __NB, d = NS.state.train.trackDistance, P = NB.neon.placements;
  const S0 = -110, S1 = 490, NSMP = 64, DS = (S1 - S0) / (NSMP - 1), cl = (v, a, b) => Math.min(b, Math.max(a, v));
  const bend = (z) => { const B = NS.uniforms.uBend.value, s = -z, f = (s - S0) / DS;
    if (f <= 0) { const b = B[0], ds = s - S0; return [b.x + cl(b.z, -0.6, 0.6) * ds, b.y + cl(b.w, -0.08, 0.08) * ds]; }
    if (f >= NSMP - 1) { const b = B[NSMP - 1], ds = s - S1; return [b.x + cl(b.z, -0.6, 0.6) * ds, b.y + cl(b.w, -0.08, 0.08) * ds]; }
    const i = Math.floor(f), t = f - i, a = B[i], b = B[i + 1]; return [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t]; };
  const fam = (p) => NB.lib.byId(p.designId).family;
  const pick = (f, m, lo, hi) => P.filter((p) => fam(p) === f && (!m || p.mount === m) && p.u > d + lo && p.u < d + hi && Math.abs(p.x) < 45)
    .sort((a, b) => Math.abs(a.u - d - 60) - Math.abs(b.u - d - 60))[0];
  const sel = [['kanji column', pick('kanji-column', 'blade', 20, 300)], ['light-box blade', pick('lightbox-blade', 'blade', 20, 300)],
               ['marquee', pick('marquee', 'flush', 20, 300)], ['synthwave', pick('synthwave', null, 20, 400)], ['emblem', pick('emblem', null, 20, 400)]];
  const out = sel.filter((s) => s[1]).map(([name, p]) => { const z = d - p.u, b = bend(z);
    return { name: name + ' · ' + p.designId + ' (' + p.mount + ')', x: p.x + b[0], y: p.y + b[1], z, nx: p.nx, nz: -p.nz, w: p.width, h: p.height, blade: p.mount === 'blade' }; });
  const ms = NS.scene.getObjectByName('tk-mega-screens');
  if (ms && ms.count) {
    let best = null;
    const e = ms.instanceMatrix.array, z0 = ms.parent.position.z;
    for (let i = 0; i < ms.count; i++) { const o = i * 16;
      const c = [e[o + 12] + (e[o] + e[o + 4] + e[o + 8]) / 2, e[o + 13] + (e[o + 1] + e[o + 5] + e[o + 9]) / 2, e[o + 14] + z0 + (e[o + 2] + e[o + 6] + e[o + 10]) / 2];
      const n = [e[o + 8], 0, e[o + 10]], L = Math.hypot(...n), W = Math.hypot(e[o], e[o + 2]), Hh = e[o + 5];
      if (c[2] > 0 || (best && Math.abs(c[2] + 150) > Math.abs(best.z + 150))) continue;
      const b = bend(c[2]);
      best = { name: 'mega LED screen', x: c[0] + n[0] / 2 + b[0], y: c[1] + b[1], z: c[2] + n[2] / 2, nx: n[0] / L, nz: n[2] / L, w: W, h: Hh, blade: false };
    }
    if (best) out.push(best);
  }
  return out;
}"""
views = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'])
    pg = b.new_page(viewport={'width': W, 'height': H})
    errs = []; pg.on('console', lambda m: errs.append(m.text[:200]) if m.type == 'error' or 'GLSL' in m.text else None); pg.on('pageerror', lambda e: errs.append(str(e)[:200]))
    pg.goto(f'http://127.0.0.1:{srv.server_address[1]}/?test&biome=tokyo4500&quality={Q}')
    pg.wait_for_function('() => document.body.dataset.ready === "1"', timeout=240000)
    pg.evaluate('() => { __NS.setMode("orbit"); __NS.step(40, 1/60); }')
    def shot(name, look):
        pg.evaluate(f'() => {{ __NS.lookAt({",".join(map(str, look))}); __NS.step(1, 1/60); __NS.render(); }}')
        r = pg.evaluate('() => __NS.render()')
        im = Image.open(io.BytesIO(pg.screenshot())).convert('RGB')
        views.append((f'{name}  [{r["calls"]} calls]', im)); print(name, r, flush=True)
    shot('street level', [6, -12.6, 30, -4, -10, -120])
    shot('wide', [-60, 40, 60, 60, 10, -200])
    for s in pg.evaluate(PICK):
        D = max(s['w'], s['h']) * 1.5 + 3
        nx, nz = s['nx'], s['nz']
        if s['blade']:   # blades face along the street: stand out over the street (toward the track), 35° off the face normal
            off = max(D, abs(s['x']) * 0.8)
            shot(s['name'], [s['x'] * 0.35, s['y'] - 0.5, s['z'] + nz * off, s['x'], s['y'], s['z']])
            continue
        shot(s['name'], [s['x'] + nx * D, s['y'] + 0.3, s['z'] + nz * D, s['x'], s['y'], s['z']])
    b.close()
cols = 2; rows = (len(views) + 1) // 2
sheet = Image.new('RGB', (cols * W, rows * (H + 22)), (12, 12, 16))
dr = ImageDraw.Draw(sheet)
for i, (name, im) in enumerate(views):
    x, y = (i % cols) * W, (i // cols) * (H + 22)
    sheet.paste(im, (x, y + 22)); dr.text((x + 6, y + 5), name, fill=(230, 230, 235))
sheet.save(os.path.join(OUT, 'contact.png'))
print('errors', errs[:5], 'views', len(views))
