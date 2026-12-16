"""Close looks at the street-front buildings (orbit rig freed). usage: street.py TAG [DIST]"""
import sys, json
sys.path.insert(0, '/home/claude/northern-sleeper/northern-sleeper/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
tag = sys.argv[1]
if len(sys.argv) > 2 and sys.argv[2] != '-': shoot.DIST = sys.argv[2]
LOOKS = [(-3, 6, 30, -30, 14, -30), (3, 6, 30, 30, 14, -30), (-6, 3, 0, -30, 18, 8), (8, 2, -10, 30, 22, -4)]
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=shoot.ARGS)
    port = shoot.serve()
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&biome=tokyo4500&light=dim', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    pg.wait_for_timeout(2500)
    pg.evaluate('() => { __NS.setClock("night"); __NS.setStops(false); __NS.step(120, 1/60); __NS.setMode("orbit"); __NS.step(10, 1/60); }')
    info = pg.evaluate('''() => { const out = {}; __NS.scene.traverse(o => { if (o.isInstancedMesh && o.name.startsWith('tk-')) {
        const g = o.geometry; const m = g.getAttribute('aM'); const per = {};
        if (m && g.index) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const k = m.getX(ix[i]); per[k] = (per[k] || 0) + 1; } }
        out[o.name] = { inst: o.count, tris: g.index ? g.index.count / 3 : 0, perModule: per }; } }); return out; }''')
    print(json.dumps({k: v for k, v in info.items()}, indent=0)[:1500])
    for i, L in enumerate(LOOKS):
        for k, t in enumerate((2, 180)):
            pg.evaluate(f'() => {{ __NS.lookAt({",".join(map(str, L))}); __NS.setAuto && 0; }}')
            pg.evaluate(f'() => {{ for (let j = 0; j < {t}; j++) {{ __NS.state.train.velocity = 0; __NS.step(1, 1/60); }} __NS.lookAt({",".join(map(str, L))}); __NS.render(); }}')
            pg.screenshot(path=f'/home/claude/qa/tk/{tag}-street{i}{"ab"[k]}.png')
    b.close()
