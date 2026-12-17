import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
"""Close looks at billboards: one LED (two moments) and one printed poster."""
import sys, json
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
FIND = '''(want) => { let mesh = null; __NS.scene.traverse(o => { if (o.name === 'tk-mega-screens') mesh = o; });
  const a = mesh.geometry.getAttribute('aMg'); const m = new mesh.matrix.constructor(); const out = [];
  for (let i = 0; i < mesh.count; i++) { const t = Math.floor(a.getX(i) / 16); if (t !== want) continue;
    mesh.getMatrixAt(i, m); const e = m.elements; const W = a.getZ(i), H = a.getW(i);
    const ox = e[12], oy = e[13], oz = e[14], ax = e[0] / W, az = e[2] / W, nx = e[8], nz = e[10]; const nl = Math.hypot(nx, nz);
    const v = new m.elements.constructor(3); const P = mesh.localToWorld({ x: ox + ax * W / 2, y: oy + H / 2, z: oz + az * W / 2, isVector3: true, applyMatrix4(mm) { const x = this.x, y = this.y, z = this.z, e = mm.elements; const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]); this.x = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w; this.y = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w; this.z = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w; return this; } });
    out.push({ i, W, H, c: [P.x, P.y, P.z], n: [nx / nl, nz / nl] }); }
  out.sort((p, q) => Math.hypot(p.c[0], p.c[2]) - Math.hypot(q.c[0], q.c[2])); return out.slice(0, 3); }'''
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    port = shoot.serve()
    pg = b.new_page(viewport={'width': 1100, 'height': 650})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&biome=tokyo4500&light=dim', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    pg.wait_for_timeout(2500)
    pg.evaluate('() => { __NS.setClock("night"); __NS.setStops(false); __NS.step(120, 1/60); __NS.setMode("orbit"); __NS.step(5, 1/60); __NS.setAuto && __NS.setAuto(false); }')
    for want in (1, 2, 3):
        res = pg.evaluate(FIND, want)
        print(want, json.dumps(res)[:400])
        if not res: continue
        r = res[0]; c = r['c']; n = r['n']; d = max(r['W'], r['H']) * 0.9 + 4
        cam = [c[0] + n[0] * d, c[1] + 1.5, c[2] + n[1] * d]
        for k, t in enumerate((0, 150)):
            pg.evaluate(f'() => {{ __NS.step({t}, 1/60); __NS.lookAt({cam[0]},{cam[1]},{cam[2]},{c[0]},{c[1]},{c[2]}); __NS.render(); }}')
            pg.screenshot(path=f'{NS_ROOT}/verify/out/qa/tk/board{want}-{k}.png')
    b.close()
