import sys, json
sys.path.insert(0, '/home/claude/northern-sleeper/northern-sleeper/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
if sys.argv[1] != '-': shoot.DIST = sys.argv[1]
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=shoot.ARGS)
    port = shoot.serve()
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=low&auto=0&biome=tokyo4500&light=dim', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    pg.wait_for_timeout(2500)
    pg.evaluate('() => { __NS.setClock("night"); __NS.setStops(false); __NS.step(120, 1/60); __NS.setMode("tracking"); __NS.step(30, 1/60); __NS.render(); }')
    names = pg.evaluate('''() => { const out = []; __NS.scene.traverseVisible(o => { if ((o.isMesh || o.isPoints || o.isLine) && !(o.isInstancedMesh && o.count === 0)) out.push(o.name || o.type); }); return out.sort(); }''')
    print(json.dumps(names))
    b.close()
