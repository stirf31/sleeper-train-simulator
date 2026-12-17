import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
"""Baseline per camera view: draw calls, triangles, texture memory, near-window objects. usage: baseline.py TAG [DIST]"""
import sys, json
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
tag = sys.argv[1]
if len(sys.argv) > 2: shoot.DIST = sys.argv[2]
OUT = f'{NS_ROOT}/verify/out/qa/tk'
VIEWS = ['seated', 'window', 'bed', 'tracking', 'wide', 'orbit']
TEXMEM = '''() => { const seen = new Set(); let bytes = 0, n = 0;
  __NS.scene.traverse(o => { const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of ms) for (const k in m) { const t = m[k]; if (t && t.isTexture && !seen.has(t)) { seen.add(t); n++;
      const im = t.image; const w = im && (im.width || (im.data && im.data.width)) || 0, h = im && (im.height || (im.data && im.data.height)) || 0;
      bytes += w * h * 4 * (t.generateMipmaps === false ? 1 : 1.33); }
    if (m && m.uniforms) for (const k in m.uniforms) { const t = m.uniforms[k] && m.uniforms[k].value; if (t && t.isTexture && !seen.has(t)) { seen.add(t); n++;
      const im = t.image; const w = im && (im.width || (im.data && im.data.width)) || 0, h = im && (im.height || (im.data && im.data.height)) || 0;
      bytes += w * h * 4 * 1.33; } } } });
  return { textures: n, mb: +(bytes / 1048576).toFixed(1) }; }'''
NEAR = '''() => { const cam = __NS.camera.camera ?? __NS.camera; const p = new THREE_V(); return null; }'''
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    port = shoot.serve()
    res = {}
    for q in ['quality=high', 'quality=low']:
        pg = b.new_page(viewport={'width': 1280, 'height': 720})
        pg.goto(f'http://127.0.0.1:{port}/?test&{q}&auto=0&biome=tokyo4500&light=dim', wait_until='load')
        pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
        pg.evaluate('() => { __NS.setClock("night"); __NS.setStops(false); __NS.step(120, 1/60); }')
        tier = q.split('=')[1]
        res[tier] = {'tex': pg.evaluate(TEXMEM)}
        for v in VIEWS:
            pg.evaluate(f'() => {{ __NS.setMode("{v}"); __NS.step(30, 1/60); }}')
            r = pg.evaluate('() => __NS.render()')
            res[tier][v] = {'calls': r['calls'], 'tris': r['triangles']}
            if tier == 'high': pg.screenshot(path=f'{OUT}/{tag}-{v}.png')
        pg.close()
    b.close()
json.dump(res, open(f'{OUT}/{tag}.json', 'w'), indent=1)
print(json.dumps(res, indent=1))
