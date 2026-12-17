"""QA z-fighting / black-patch diagnostic for the Phase-8 instanced sign renderer ('sg-signs').

Frames narrow vertical sign faces (H/W > 2, sign boxes only — hardware excluded) at 15, 60 and 150 m, 12° off-axis,
and measures inside the projected face quad (eroded 2 px):
  static_inst  — fraction of face pixels whose luma changes > 20 between consecutive frames, camera frozen, only
                 uTime advancing (1/60 s): animation-driven change (powerup / buzz / scroll are legitimate)
  moving_inst  — same with uTime held fixed and the camera dollying 2 cm / frame toward the sign (geometry / depth)
  wrong        — fraction of face pixels that differ > 20 from a reference render where every other mesh in the
                 scene is hidden (= something else wins the depth test on the face)
  black        — near-black (luma < 14) fraction on lit light-box faces, uTime chosen mid-cycle (fully lit)
Usage: NS_OUT=dist-qa python3 verify/signs/qa_diag.py [quality=high|low] [frames=8] [per=3]
Writes verify/out/qa/diag-<quality>/ (crops + result.json)."""
import math, base64, functools, http.server, io, json, os, socketserver, sys, threading
from PIL import Image, ImageChops, ImageDraw, ImageFilter
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DIST = os.environ.get('NS_OUT', 'dist')
args = dict(a.split('=', 1) for a in sys.argv[1:] if '=' in a)
QUALITY = args.get('quality', 'high')
N = int(args.get('frames', '8'))
PER = int(args.get('per', '3'))
W, H = 960, 540
out = os.path.join(ROOT, 'verify', 'out', 'qa', f'diag-{QUALITY}')
os.makedirs(out, exist_ok=True)


class S(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


hd = functools.partial(http.server.SimpleHTTPRequestHandler, directory=os.path.join(ROOT, DIST))
hd.log_message = lambda *a: None
srv = S(('127.0.0.1', 0), hd)
threading.Thread(target=srv.serve_forever, daemon=True).start()

JS_HELPERS = r"""
(() => {
  const NS = window.__NS, NB = window.__NB;
  const mesh = NB.signs.mesh;
  const S0 = -110, S1 = 490, NSMP = 64, DS = (S1 - S0) / (NSMP - 1);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  function bendAt(z) {
    const B = NS.uniforms.uBend.value, s = -z, f = (s - S0) / DS;
    if (f <= 0) { const b = B[0], ds = s - S0; return [b.x + clamp(b.z, -0.6, 0.6) * ds, b.y + clamp(b.w, -0.08, 0.08) * ds]; }
    if (f >= NSMP - 1) { const b = B[NSMP - 1], ds = s - S1; return [b.x + clamp(b.z, -0.6, 0.6) * ds, b.y + clamp(b.w, -0.08, 0.08) * ds]; }
    const i = Math.floor(f), t = f - i, a = B[i], b = B[i + 1];
    return [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t];
  }
  function mul(m, x, y, z) {
    const e = m.elements;
    return [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13],
            e[2] * x + e[6] * y + e[10] * z + e[14], e[3] * x + e[7] * y + e[11] * z + e[15]];
  }
  const local = (i, u, v, w) => { const im = mesh.instanceMatrix.array, o = i * 16;
    return [im[o] * u + im[o + 4] * v + im[o + 8] * w + im[o + 12], im[o + 1] * u + im[o + 5] * v + im[o + 9] * w + im[o + 13],
            im[o + 2] * u + im[o + 6] * v + im[o + 10] * w + im[o + 14]]; };
  const world = (p) => { const w = mul(mesh.matrixWorld, p[0], p[1], p[2]); const b = bendAt(w[2]); return [w[0] + b[0], w[1] + b[1], w[2]]; };
  let hidden = [];
  window.__qa = {
    list() {
      mesh.updateMatrixWorld(true);
      const im = mesh.instanceMatrix.array, A = mesh.geometry.getAttribute('aSg').array, res = [];
      for (let i = 0; i < mesh.count; i++) {
        const o = i * 16, flags = Math.round(A[i * 4 + 3]);
        if (flags & 2) continue;
        const sw = Math.hypot(im[o], im[o + 1], im[o + 2]), sh = Math.hypot(im[o + 4], im[o + 5], im[o + 6]), sd = Math.hypot(im[o + 8], im[o + 9], im[o + 10]);
        if (sh / sw < 2) continue;
        const di = Math.round(A[i * 4]), def = NB.lib.defs[di];
        for (const side of (flags & 1) ? [1, -1] : [1]) {
          const c = world(local(i, 0, 0, 0.5 * side));
          const c2 = world(local(i, 0, 0, 0.5 * side + 0.5 * side));
          const n = [c2[0] - c[0], c2[1] - c[1], c2[2] - c[2]], L = Math.hypot(...n);
          res.push({ i, side, design: def.id, family: def.family, anims: def.anims, period: def.period ?? 16, phase: A[i * 4 + 1],
                     w: sw, h: sh, d: sd, c, n: n.map((v) => v / L) });
        }
      }
      return res;
    },
    corners(i, side) {
      const cam = NS.camera; cam.updateMatrixWorld(true);
      const out = [];
      for (const [u, v] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
        const w = world(local(i, u, v, 0.5 * side));
        const vv = mul(cam.matrixWorldInverse, w[0], w[1], w[2]);
        const cl = mul(cam.projectionMatrix, vv[0], vv[1], vv[2]);
        if (cl[3] <= 0) return null;
        out.push([(cl[0] / cl[3] * 0.5 + 0.5) * innerWidth, (0.5 - cl[1] / cl[3] * 0.5) * innerHeight]);
      }
      return out;
    },
    setT(t) { NS.uniforms.uTime.value = t; },
    shot(t) { if (t !== undefined) NS.uniforms.uTime.value = t; NS.render(); return NS.renderer.domElement.toDataURL('image/png'); },
    tick() { NS.uniforms.uTime.value += 1 / 60; NS.render(); return NS.renderer.domElement.toDataURL('image/png'); },
    isolate(on) {
      if (on) { hidden = []; NS.scene.traverse((o) => { if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.visible && o !== mesh) { o.visible = false; hidden.push(o); } }); }
      else { for (const o of hidden) o.visible = true; hidden = []; }
    },
    look(p, t) { NS.lookAt(p[0], p[1], p[2], t[0], t[1], t[2]); NS.step(1); },
    freeze() {
      const st = NS.state; NS.journey.speed(0);
      st.train.velocity = 0; st.train.cruiseVelocity = 0;
      st.atmosphere.snowfall = 0; st.atmosphere.twilightRate = 0;
    },
  };
})();
"""


def img(data_url):
    return Image.open(io.BytesIO(base64.b64decode(data_url.split(',', 1)[1]))).convert('L')


def mask_of(corners):
    m = Image.new('L', (W, H), 0)
    ImageDraw.Draw(m).polygon([tuple(c) for c in corners], fill=255)
    return m.filter(ImageFilter.MinFilter(5))


def frac_diff(a, b, m, thr=20):
    d = ImageChops.difference(a, b).point(lambda v: 255 if v > thr else 0)
    md = list(m.getdata())
    tot = sum(1 for v in md if v)
    if not tot:
        return 0.0
    return sum(1 for x, y in zip(d.getdata(), md) if x and y) / tot


def frac_black(a, m, thr=14):
    tot = hit = 0
    for x, y in zip(a.getdata(), m.getdata()):
        if y:
            tot += 1
            hit += x < thr
    return hit / tot if tot else 0.0


results = {'dist': DIST, 'quality': QUALITY, 'frames': N, 'cases': []}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox', '--disable-background-networking'])
    pg = b.new_page(viewport={'width': W, 'height': H})
    errors = []
    pg.on('console', lambda m: errors.append(m.text) if m.type in ('error', 'warning') and 'ReadPixels' not in m.text else None)
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(f'http://127.0.0.1:{srv.server_address[1]}/?test&biome=tokyo4500&quality={QUALITY}&mode=orbit')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=240000)
    pg.evaluate(JS_HELPERS)
    pg.evaluate('() => { __qa.freeze(); __NS.step(30); }')
    cands = pg.evaluate('() => __qa.list()')
    results['narrow_faces'] = len(cands)
    results['families'] = sorted({c['family'] for c in cands})
    used = set()
    occluded = []
    for D in (15, 60, 150):
        got = 0
        famc = {}
        for c in sorted(cands, key=lambda c: abs(c['c'][2]) + abs(c['c'][0]) * 0.5 + (0 if c['family'] == 'lightbox-blade' else 25)):
            if got >= PER or (c['i'], c['side']) in used or famc.get(c['family'], 0) >= (PER + 1) // 2:
                continue
            n, ctr = c['n'], c['c']
            P = max(1.0, c['period'])
            T = P * (40 + 0.5 - c['phase'])     # mid-cycle: fully powered up
            # 12° off-axis, turned toward the track side first (away from the façade row); the other way if occluded
            ok = False
            for sgn in sorted((1, -1), key=lambda g: abs(ctr[0] + (n[0] * math.cos(math.radians(12 * g)) - n[2] * math.sin(math.radians(12 * g))) * D)):
                a = math.radians(12 * sgn)
                dx, dz = n[0] * math.cos(a) - n[2] * math.sin(a), n[0] * math.sin(a) + n[2] * math.cos(a)
                cam = [ctr[0] + dx * D, ctr[1] - 0.05 * D, ctr[2] + dz * D]
                pg.evaluate('([p, t]) => __qa.look(p, t)', [cam, ctr])
                cs = pg.evaluate('([i, s]) => __qa.corners(i, s)', [c['i'], c['side']])
                if not cs or any(not (0 <= x < W and 0 <= y < H) for x, y in cs):
                    continue
                m = mask_of(cs)
                area = sum(1 for v in m.getdata() if v)
                if area < 40:
                    continue
                ref = img(pg.evaluate('(t) => { __qa.isolate(true); const d = __qa.shot(t); __qa.isolate(false); return d; }', T))
                full = img(pg.evaluate('(t) => __qa.shot(t)', T))
                vals = [x for x, y in zip(ref.getdata(), m.getdata()) if y]
                if max(vals) < 90:
                    continue
                if frac_diff(full, ref, m) > 0.3:      # face hidden behind a building / another sign: not a depth defect
                    occluded.append([D, c['design'], sgn])
                    continue
                ok = True
                break
            if not ok:
                continue
            used.add((c['i'], c['side']))
            got += 1
            famc[c['family']] = famc.get(c['family'], 0) + 1
            tag = f'd{D}-i{c["i"]}{"b" if c["side"] < 0 else "f"}-{c["design"]}'
            wrong0 = frac_diff(full, ref, m)
            frames = [full] + [img(pg.evaluate('() => __qa.tick()')) for _ in range(N - 1)]
            st = [frac_diff(frames[k], frames[k - 1], m) for k in range(1, N)]
            mv, wr, prev = [], [], None
            for k in range(N):
                f = 1 - 0.02 * k / D
                pk = [ctr[0] + (cam[0] - ctr[0]) * f, ctr[1] + (cam[1] - ctr[1]) * f, ctr[2] + (cam[2] - ctr[2]) * f]
                pg.evaluate('([p, t]) => __qa.look(p, t)', [pk, ctr])
                a_ = img(pg.evaluate('(t) => __qa.shot(t)', T))
                if k % 3 == 0:
                    r_ = img(pg.evaluate('(t) => { __qa.isolate(true); const d = __qa.shot(t); __qa.isolate(false); return d; }', T))
                    wr.append(frac_diff(a_, r_, m))
                if prev is not None:
                    mv.append(frac_diff(a_, prev, m))
                prev = a_
            rec = {'D': D, 'inst': c['i'], 'side': c['side'], 'design': c['design'], 'family': c['family'], 'anims': c['anims'],
                   'size_m': [round(c['w'], 2), round(c['h'], 2), round(c['d'], 2)], 'face_px': area,
                   'static_inst': round(sum(st) / len(st), 4), 'moving_inst': round(sum(mv) / len(mv), 4), 'moving_inst_max': round(max(mv), 4),
                   'wrong': round(max([wrong0] + wr), 4),
                   'black': round(frac_black(full, m), 4), 'black_ref': round(frac_black(ref, m), 4)}
            results['cases'].append(rec)
            xs, ys = [x for x, _ in cs], [y for _, y in cs]
            box = (max(0, int(min(xs)) - 30), max(0, int(min(ys)) - 30), min(W, int(max(xs)) + 30), min(H, int(max(ys)) + 30))
            sc = max(1, min(4, 400 // max(1, box[3] - box[1])))
            rgb = Image.open(io.BytesIO(base64.b64decode(pg.evaluate('(t) => __qa.shot(t)', T).split(',', 1)[1]))).convert('RGB')
            rgb.crop(box).resize(((box[2] - box[0]) * sc, (box[3] - box[1]) * sc), Image.NEAREST).save(os.path.join(out, f'{tag}.png'))
            print(json.dumps(rec), flush=True)
    results['console'] = errors[:20]
    results['occluded_views_skipped'] = occluded
    b.close()
srv.shutdown()
cs = results['cases']
if cs:
    results['summary'] = {k: round(max(c[k] for c in cs), 4) for k in ('static_inst', 'moving_inst', 'moving_inst_max', 'wrong', 'black')}
    lb = [c for c in cs if c['family'] == 'lightbox-blade']
    if lb:
        results['summary']['lightbox_black_max'] = max(c['black'] for c in lb)
json.dump(results, open(os.path.join(out, 'result.json'), 'w'), indent=1)
print(json.dumps({'summary': results.get('summary'), 'cases': len(cs), 'narrow_faces': results['narrow_faces'], 'console': results['console']}, indent=1))
