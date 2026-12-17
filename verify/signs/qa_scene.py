"""QA scene audit for the Phase-8 signs (geometry + timing), one page load per quality tier.
  NS_OUT=dist-qa python3 verify/signs/qa_scene.py [quality=high]
 - geometry: every 'sg-signs' instance box (+ 'tk-mega-screens' boxes) as an OBB in train-local space;
     overlaps      — pairs of boxes from DIFFERENT signs that interpenetrate (SAT, > 1 cm)
     coplanar      — pairs of faces with the same outward normal, < 2 cm apart, overlapping > 1 cm² (z-fight risk),
                     any two boxes (a sign's own hardware included)
 - kinetic: distance from every kinetic-installation socket to the nearest sign box (and overlaps)
 - timing: NeonSystem.rebuild (layoutSigns + renderer upload + kinetic mount) ms, and how many rebuilds happen per
   km of travel (TokyoRegistry.version bumps from the mega ads also trigger one)
Writes verify/out/qa/scene-<quality>.json"""
import functools, http.server, json, os, socketserver, sys, threading
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DIST = os.environ.get('NS_OUT', 'dist')
args = dict(a.split('=', 1) for a in sys.argv[1:] if '=' in a)
QUALITY = args.get('quality', 'high')
os.makedirs(os.path.join(ROOT, 'verify/out/qa'), exist_ok=True)


class S(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


hd = functools.partial(http.server.SimpleHTTPRequestHandler, directory=os.path.join(ROOT, DIST))
hd.log_message = lambda *a: None
srv = S(('127.0.0.1', 0), hd)
threading.Thread(target=srv.serve_forever, daemon=True).start()

AUDIT = r"""() => {
  const NS = __NS, NB = __NB, mesh = NB.signs.mesh;
  const boxes = [];
  const A = mesh.geometry.getAttribute('aSg').array, im = mesh.instanceMatrix.array;
  let grp = -1;
  const scrollZ = mesh.parent.parent.position.z;   // tk-signs root under the scroll group
  for (let i = 0; i < mesh.count; i++) {
    const o = i * 16, flags = Math.round(A[i * 4 + 3]);
    if (!(flags & 2)) grp = i;
    const ax = [[im[o], im[o + 1], im[o + 2]], [im[o + 4], im[o + 5], im[o + 6]], [im[o + 8], im[o + 9], im[o + 10]]];
    const half = ax.map((v) => Math.hypot(...v) / 2), dir = ax.map((v, k) => v.map((c) => c / (2 * half[k] || 1)));
    boxes.push({ c: [im[o + 12], im[o + 13], im[o + 14] + scrollZ], dir, half, grp: 's' + grp, kind: flags & 2 ? 'hw' : 'sign', design: Math.round(A[i * 4]) });
  }
  const ms = NS.scene.getObjectByName('tk-mega-screens');
  if (ms && ms.visible) {
    const e = ms.instanceMatrix.array, z0 = ms.parent.position.z;
    for (let i = 0; i < ms.count; i++) {
      const o = i * 16;
      const ax = [[e[o], e[o + 1], e[o + 2]], [e[o + 4], e[o + 5], e[o + 6]], [e[o + 8], e[o + 9], e[o + 10]]];
      const half = ax.map((v) => Math.hypot(...v) / 2), dir = ax.map((v, k) => v.map((c) => c / (2 * half[k] || 1)));
      const c = [e[o + 12] + (ax[0][0] + ax[1][0] + ax[2][0]) / 2, e[o + 13] + (ax[0][1] + ax[1][1] + ax[2][1]) / 2, e[o + 14] + z0 + (ax[0][2] + ax[1][2] + ax[2][2]) / 2];
      boxes.push({ c, dir, half, grp: 'm' + i, kind: 'mega' });
    }
  }
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const rad = (b) => Math.hypot(...b.half);
  function sepDepth(a, b) {          // min penetration over SAT axes (< 0: separated)
    const T = sub(b.c, a.c);
    const axes = [...a.dir, ...b.dir];
    for (const u of a.dir) for (const v of b.dir) { const c = cross(u, v); const l = Math.hypot(...c); if (l > 1e-4) axes.push(c.map((x) => x / l)); }
    let m = Infinity;
    for (const L of axes) {
      const ra = a.half.reduce((s, h, k) => s + h * Math.abs(dot(a.dir[k], L)), 0);
      const rb = b.half.reduce((s, h, k) => s + h * Math.abs(dot(b.dir[k], L)), 0);
      m = Math.min(m, ra + rb - Math.abs(dot(T, L)));
    }
    return m;
  }
  function faces(b) {
    const out = [];
    for (let k = 0; k < 3; k++) for (const s of [1, -1]) {
      const n = b.dir[k].map((x) => x * s), p = b.c.map((x, j) => x + n[j] * b.half[k]);
      const u = (k + 1) % 3, v = (k + 2) % 3;
      out.push({ n, p, U: b.dir[u], V: b.dir[v], hu: b.half[u], hv: b.half[v] });
    }
    return out;
  }
  function overlap2D(f, g) {          // conservative: project g's rectangle on f's axes
    const d = sub(g.p, f.p);
    const cu = dot(d, f.U), cv = dot(d, f.V);
    const gu = g.hu * Math.abs(dot(g.U, f.U)) + g.hv * Math.abs(dot(g.V, f.U));
    const gv = g.hu * Math.abs(dot(g.U, f.V)) + g.hv * Math.abs(dot(g.V, f.V));
    const ou = Math.min(f.hu, cu + gu) - Math.max(-f.hu, cu - gu), ov = Math.min(f.hv, cv + gv) - Math.max(-f.hv, cv - gv);
    return ou > 0 && ov > 0 ? ou * ov : 0;
  }
  // spatial hash on z (the line axis)
  const cell = 20, grid = new Map();
  boxes.forEach((b, i) => { const k = Math.floor(b.c[2] / cell); for (const kk of [k - 1, k, k + 1]) { (grid.get(kk) ?? grid.set(kk, []).get(kk)).push(i); } });
  const overlaps = [], coplanar = [];
  let pairs = 0;
  boxes.forEach((a, i) => {
    for (const j of grid.get(Math.floor(a.c[2] / cell)) ?? []) {
      if (j <= i) continue;
      const b = boxes[j];
      if (Math.hypot(...sub(a.c, b.c)) > rad(a) + rad(b) + 0.05) continue;
      pairs++;
      const pen = sepDepth(a, b);
      if (a.grp !== b.grp && pen > 0.01) overlaps.push({ a: [a.kind, a.grp, a.design], b: [b.kind, b.grp, b.design], pen: +pen.toFixed(3), at: a.c.map((x) => +x.toFixed(1)) });
      if (pen < -0.02) continue;
      for (const f of faces(a)) for (const g of faces(b)) {
        if (dot(f.n, g.n) < 0.999) continue;
        const dist = Math.abs(dot(sub(g.p, f.p), f.n));
        if (dist > 0.02) continue;
        const ar = overlap2D(f, g);
        if (ar > 1e-4) coplanar.push({ a: [a.kind, a.grp], b: [b.kind, b.grp], dist: +dist.toFixed(4), area: +ar.toFixed(4), n: f.n.map((x) => +x.toFixed(2)), at: f.p.map((x) => +x.toFixed(1)) });
      }
    }
  });
  return { boxes: boxes.length, signs: boxes.filter((b) => b.kind === 'sign').length, hw: boxes.filter((b) => b.kind === 'hw').length, mega: boxes.filter((b) => b.kind === 'mega').length,
           pairsTested: pairs, overlaps: overlaps.length, overlapSamples: overlaps.slice(0, 12), coplanar: coplanar.length, coplanarSamples: coplanar.slice(0, 12),
           overlapKinds: overlaps.reduce((m, o) => { const k = o.a[0] + '-' + o.b[0]; m[k] = (m[k] ?? 0) + 1; return m; }, {}),
           coplanarKinds: coplanar.reduce((m, o) => { const k = o.a[0] + '-' + o.b[0] + (o.a[1] === o.b[1] ? '(same sign)' : ''); m[k] = (m[k] ?? 0) + 1; return m; }, {}) };
}"""

KINETIC = r"""() => {
  const NB = __NB, NS = __NS, d = NS.state.train.trackDistance, P = NB.neon.placements, used = new Set(P.map((p) => p.socket));
  const res = [];
  for (const c of NB.registry.chunks()) for (const s of c.sockets) {
    if ((s.kind !== 'plaza' && s.kind !== 'arch') || used.has(s) || s.u < d - 260 || s.u > d + 1400) continue;
    let best = Infinity, bid = null;
    for (const p of P) { const dd = Math.hypot(p.x - s.x, p.y - s.y, p.u - s.u) - Math.max(p.width, p.height) / 2; if (dd < best) { best = dd; bid = p.designId + '/' + p.mount; } }
    res.push({ kind: s.kind, u: +(s.u - d).toFixed(1), nearestSignEdge: +best.toFixed(2), sign: bid });
  }
  res.sort((a, b) => a.nearestSignEdge - b.nearestSignEdge);
  return { sockets: res.length, closest: res.slice(0, 6), kineticCount: NS.scene.getObjectByName('tk-neon-kinetic').count, piecesCount: NS.scene.getObjectByName('tk-neon-pieces').count, legacySigns: NS.scene.getObjectByName('tk-neon-signs').count };
}"""

TIMING = r"""() => {
  const NB = __NB, NS = __NS, neon = NB.neon, d = NS.state.train.trackDistance;
  const T = [];
  for (let k = 0; k < 8; k++) { const dd = d + k * 120; const t0 = performance.now(); neon.rebuild(dd, Math.floor(dd / 100) * 100); T.push(performance.now() - t0); }
  neon.rebuild(d, neon.anchor);
  T.sort((a, b) => a - b);
  return { n: T.length, medianMs: +T[4].toFixed(1), maxMs: +T[7].toFixed(1), minMs: +T[0].toFixed(1), placements: neon.placements.length, instances: NB.signs.count() };
}"""

RIDE = r"""() => {
  const NB = __NB, NS = __NS, neon = NB.neon;
  let n = 0, ms = 0; const orig = neon.rebuild.bind(neon);
  neon.rebuild = (a, b) => { const t0 = performance.now(); orig(a, b); ms += performance.now() - t0; n++; };
  const d0 = NS.state.train.trackDistance;
  for (let k = 0; k < 100; k++) { NS.state.train.trackDistance = d0 + k * 10; NS.step(1, 1 / 60); }
  neon.rebuild = orig;
  return { metres: 1000, rebuilds: n, totalMs: +ms.toFixed(0), msPerRebuild: +(ms / Math.max(1, n)).toFixed(1) };
}"""

res = {'quality': QUALITY}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'])
    pg = b.new_page(viewport={'width': 640, 'height': 360})
    errs = []
    pg.on('console', lambda m: errs.append(m.text[:300]) if m.type in ('error', 'warning') and 'ReadPixels' not in m.text else None)
    pg.on('pageerror', lambda e: errs.append(str(e)[:300]))
    pg.goto(f'http://127.0.0.1:{srv.server_address[1]}/?test&biome=tokyo4500&quality={QUALITY}')
    pg.wait_for_function('() => document.body.dataset.ready === "1"', timeout=240000)
    pg.evaluate('() => __NS.step(30, 1/60)')
    for D in (0, 1600, 3200):
        if D:
            pg.evaluate(f'() => {{ __NS.state.train.trackDistance += {D - (0 if D == 1600 else 1600)}; __NS.step(3, 1/60); }}')
        res[f'geom@{D}'] = pg.evaluate(AUDIT)
        res[f'kinetic@{D}'] = pg.evaluate(KINETIC)
    res['timing'] = pg.evaluate(TIMING)
    res['ride'] = pg.evaluate(RIDE)
    res['console'] = errs[:20]
    b.close()
srv.shutdown()
json.dump(res, open(os.path.join(ROOT, f'verify/out/qa/scene-{QUALITY}.json'), 'w'), indent=1)
print(json.dumps(res, indent=1))
