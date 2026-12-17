"""Sign z-fighting / temporal-instability diagnostic (Agent 1).

Frames narrow vertical blade signs (H/W > 2, types bladeTube/bladeBox) at 15, 60 and 150 m and measures, inside
each sign face (projected quad, eroded 2 px):
  inst   — mean fraction of face pixels whose luma changes > 20 levels frame-to-frame
           (a) 'static': camera + train frozen, only uTime advances
           (b) 'moving': camera dollies slowly toward the sign (2 cm / frame)
  wrong  — fraction of face pixels that differ > 20 levels from a reference render with the backing pieces
           (cases / brackets / rails) hidden: pixels where something behind the face wins the depth test
  black  — fraction of near-black (luma < 14) face pixels on lit light-box faces (type bladeBox) vs reference
Usage: NS_OUT=dist-a1 python3 verify/signs/diag.py [quality=high|low] [frames=12]
Writes verify/out/signs/<NS_OUT>-<quality>/ (PNG crops + result.json)."""
import math, base64, functools, http.server, io, json, os, socketserver, sys, threading
from PIL import Image, ImageChops, ImageDraw, ImageFilter
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DIST = os.environ.get('NS_OUT', 'dist')
args = dict(a.split('=', 1) for a in sys.argv[1:] if '=' in a)
QUALITY = args.get('quality', 'high')
N = int(args.get('frames', '12'))
W, H = 960, 540
out = os.path.join(ROOT, 'verify', 'out', 'signs', f'{os.path.basename(DIST)}-{QUALITY}')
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
  const NS = window.__NS;
  const signs = NS.scene.getObjectByName('tk-neon-signs');
  const pieces = NS.scene.getObjectByName('tk-neon-pieces');
  const S0 = -110, S1 = 490, NSMP = 64, DS = (S1 - S0) / (NSMP - 1);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  function bendAt(z) {           // CPU twin of ns_bendAt (uniform array by reference)
    const B = NS.uniforms.uBend.value, s = -z, f = (s - S0) / DS;
    if (f <= 0) { const b = B[0], ds = s - S0; return [b.x + clamp(b.z, -0.6, 0.6) * ds, b.y + clamp(b.w, -0.08, 0.08) * ds]; }
    if (f >= NSMP - 1) { const b = B[NSMP - 1], ds = s - S1; return [b.x + clamp(b.z, -0.6, 0.6) * ds, b.y + clamp(b.w, -0.08, 0.08) * ds]; }
    const i = Math.floor(f), t = f - i, a = B[i], b = B[i + 1];
    return [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t];
  }
  function mul(m, x, y, z) {     // column-major 4x4 * (x, y, z, 1)
    const e = m.elements;
    return [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13],
            e[2] * x + e[6] * y + e[10] * z + e[14], e[3] * x + e[7] * y + e[11] * z + e[15]];
  }
  window.__diag = {
    list() {
      signs.updateMatrixWorld(true);
      const mw = signs.matrixWorld.elements, im = signs.instanceMatrix.array, meta = signs.geometry.getAttribute('aNbMeta').array;
      const res = [];
      for (let i = 0; i < signs.count; i++) {
        const o = i * 16, type = Math.round(meta[i * 4]);
        if (type > 1) continue;
        const sw = Math.hypot(im[o], im[o + 1], im[o + 2]), sh = Math.hypot(im[o + 4], im[o + 5], im[o + 6]);
        if (sh / sw < 2) continue;
        const nl = [im[o + 8], im[o + 9], im[o + 10]];
        const c = mul(signs.matrixWorld, im[o + 12], im[o + 13], im[o + 14]);
        const n = [mw[0] * nl[0] + mw[4] * nl[1] + mw[8] * nl[2], mw[1] * nl[0] + mw[5] * nl[1] + mw[9] * nl[2], mw[2] * nl[0] + mw[6] * nl[1] + mw[10] * nl[2]];
        const L = Math.hypot(...n);
        res.push({ i, type, w: sw, h: sh, c: c.slice(0, 3), n: n.map((v) => v / L) });
      }
      return res;
    },
    corners(i) {                 // screen-space corners of instance i (with the track bend)
      const im = signs.instanceMatrix.array, o = i * 16, cam = NS.camera;
      cam.updateMatrixWorld(true);
      const out = [];
      for (const [u, v] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
        const lx = im[o] * u + im[o + 4] * v + im[o + 12], ly = im[o + 1] * u + im[o + 5] * v + im[o + 13], lz = im[o + 2] * u + im[o + 6] * v + im[o + 14];
        const w = mul(signs.matrixWorld, lx, ly, lz);
        const b = bendAt(w[2]);
        const vv = mul(cam.matrixWorldInverse, w[0] + b[0], w[1] + b[1], w[2]);
        const cl = mul(cam.projectionMatrix, vv[0], vv[1], vv[2]);
        if (cl[3] <= 0) return null;
        out.push([(cl[0] / cl[3] * 0.5 + 0.5) * innerWidth, (0.5 - cl[1] / cl[3] * 0.5) * innerHeight]);
      }
      return out;
    },
    frozen() { NS.uniforms.uTime.value += 1 / 60; NS.render(); return NS.renderer.domElement.toDataURL('image/png'); },
    shot(pieceVis) {
      pieces.visible = pieceVis && pieces.count > 0; NS.render();
      const d = NS.renderer.domElement.toDataURL('image/png'); pieces.visible = pieces.count > 0; return d;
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
    tot = sum(1 for v in m.get_flattened_data() if v)
    if not tot:
        return 0.0, 0
    hit = sum(1 for x, y in zip(d.get_flattened_data(), m.get_flattened_data()) if x and y)
    return hit / tot, tot


def frac_black(a, m, thr=14):
    tot = hit = 0
    for x, y in zip(a.get_flattened_data(), m.get_flattened_data()):
        if y:
            tot += 1
            hit += x < thr
    return hit / tot if tot else 0.0


results = {'dist': DIST, 'quality': QUALITY, 'frames': N, 'cases': []}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox', '--disable-background-networking'])
    pg = b.new_page(viewport={'width': W, 'height': H})
    errors = []
    # (the diagnostic's own canvas read-backs cause 'GPU stall due to ReadPixels' driver notes: not app errors)
    pg.on('console', lambda m: errors.append(m.text) if m.type in ('error', 'warning') and 'ReadPixels' not in m.text else None)
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(f'http://127.0.0.1:{srv.server_address[1]}/?test&biome=tokyo4500&quality={QUALITY}&mode=orbit')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    pg.evaluate(JS_HELPERS)
    pg.evaluate('() => { __diag.freeze(); __NS.step(30); }')
    cands = pg.evaluate('() => __diag.list()')
    results['blade_planes'] = len(cands)
    used = set()
    for D in (15, 60, 150):
        got = 0
        # signs nearest the train first; camera on the sign's normal, 12° off-axis, slightly below
        for c in sorted(cands, key=lambda c: abs(c['c'][2]) + abs(c['c'][0]) * 0.5):
            if got >= 3 or c['i'] in used:
                continue
            n, ctr = c['n'], c['c']
            a = math.radians(12)
            dx, dz = n[0] * math.cos(a) - n[2] * math.sin(a), n[0] * math.sin(a) + n[2] * math.cos(a)
            cam = [ctr[0] + dx * D, ctr[1] - 0.05 * D, ctr[2] + dz * D]
            pg.evaluate('([p, t]) => __diag.look(p, t)', [cam, ctr])
            cs = pg.evaluate('(i) => __diag.corners(i)', c['i'])
            if not cs or any(not (0 <= x < W and 0 <= y < H) for x, y in cs):
                continue
            m = mask_of(cs)
            area = sum(1 for v in m.get_flattened_data() if v)
            if area < 40:
                continue
            ref = img(pg.evaluate('() => __diag.shot(false)'))
            full = img(pg.evaluate('() => __diag.shot(true)'))
            # visible? the face must be lit somewhere (tubes) in the reference
            vals = [x for x, y in zip(ref.get_flattened_data(), m.get_flattened_data()) if y]
            if max(vals) < 90:
                continue
            used.add(c['i'])
            got += 1
            tag = f'd{D}-i{c["i"]}'
            # (a) static camera, only shader time advancing
            frames = [img(pg.evaluate('() => __diag.frozen()')) for _ in range(N)]
            st = [frac_diff(frames[k], frames[k - 1], m)[0] for k in range(1, N)]
            wrong_static = [frac_diff(f, ref, m)[0] for f in frames[:3]]
            # (b) slowly moving camera: dolly 2 cm / frame toward the sign; compare each frame to its own reference
            mv, wr = [], []
            prev = None
            for k in range(N):
                f = 1 - 0.02 * k / D
                pk = [ctr[0] + (cam[0] - ctr[0]) * f, ctr[1] + (cam[1] - ctr[1]) * f, ctr[2] + (cam[2] - ctr[2]) * f]
                pg.evaluate('([p, t]) => __diag.look(p, t)', [pk, ctr])
                a_ = img(pg.evaluate('() => __diag.shot(true)'))
                r_ = img(pg.evaluate('() => __diag.shot(false)'))
                wr.append(frac_diff(a_, r_, m)[0])
                if prev is not None:
                    mv.append(frac_diff(a_, prev, m)[0])
                prev = a_
            rec = {'D': D, 'inst': c['i'], 'type': ['bladeTube', 'bladeBox'][c['type']], 'size_m': [round(c['w'], 2), round(c['h'], 2)],
                   'face_px': area,
                   'static_inst': round(sum(st) / len(st), 4), 'static_wrong': round(max(wrong_static), 4),
                   'moving_inst': round(sum(mv) / len(mv), 4), 'moving_wrong_mean': round(sum(wr) / len(wr), 4), 'moving_wrong_max': round(max(wr), 4)}
            if c['type'] == 1:
                rec['black'] = round(frac_black(full, m), 4)
                rec['black_ref'] = round(frac_black(ref, m), 4)
            results['cases'].append(rec)
            # crops for the report
            xs, ys = [x for x, _ in cs], [y for _, y in cs]
            box = (max(0, int(min(xs)) - 30), max(0, int(min(ys)) - 30), min(W, int(max(xs)) + 30), min(H, int(max(ys)) + 30))
            full.crop(box).resize(((box[2] - box[0]) * 3, (box[3] - box[1]) * 3), Image.NEAREST).save(os.path.join(out, f'{tag}.png'))
            print(json.dumps(rec), flush=True)
    pg.evaluate('() => { __diag.look([0, 30, 40], [0, 20, -200]); }')
    Image.open(io.BytesIO(pg.screenshot())).save(os.path.join(out, 'overview.png'))
    results['console'] = errors[:20]
    b.close()
srv.shutdown()
cs = results['cases']
if cs:
    results['summary'] = {k: round(sum(c[k] for c in cs) / len(cs), 4) for k in ('static_inst', 'static_wrong', 'moving_inst', 'moving_wrong_mean', 'moving_wrong_max')}
json.dump(results, open(os.path.join(out, 'result.json'), 'w'), indent=1)
print(json.dumps({'summary': results.get('summary'), 'cases': len(cs), 'console': results['console']}, indent=1))
