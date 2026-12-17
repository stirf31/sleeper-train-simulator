import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
import sys, json
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
q = sys.argv[1] if len(sys.argv) > 1 else 'low'
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    port = shoot.serve()
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality={q}&auto=0&biome=tokyo4500&light=dim', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    pg.wait_for_timeout(2500)
    pg.evaluate('() => { __NS.setClock("night"); __NS.setStops(false); __NS.step(120, 1/60); __NS.setMode("tracking"); __NS.step(30, 1/60); __NS.render(); }')
    out = pg.evaluate('''() => { const r = []; __NS.scene.traverseVisible(o => { if (!o.isMesh) return; const g = o.geometry; let t = g.index ? g.index.count / 3 : g.getAttribute('position').count / 3;
      if (g.drawRange && g.drawRange.count < Infinity) t = Math.min(t, g.drawRange.count / 3); const n = o.isInstancedMesh ? o.count : (g.isInstancedBufferGeometry ? g.instanceCount : 1); r.push([o.name, Math.round(t * n)]); }); r.sort((a, b) => b[1] - a[1]); return r.slice(0, 18); }''')
    print(json.dumps(out))
    b.close()
