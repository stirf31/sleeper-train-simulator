import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
import sys, time
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
shoot.DIST = sys.argv[1]
port = shoot.serve()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    pg = b.new_page(viewport={'width': 640, 'height': 400})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&biome=hokkaido&light=dim', wait_until='load')
    pg.wait_for_function('() => window.__NS', timeout=120000)
    pg.evaluate('() => { __NS.setClock("night"); __NS.setStops(false); __NS.jumpTo("open", 60); }')
    for v in ['window', 'tracking', 'wide']:
        pg.evaluate(f'() => {{ __NS.setMode("{v}"); __NS.step(30,1/60); __NS.render(); __NS.render(); }}')
        ms = pg.evaluate('() => { const gl = document.querySelector("canvas").getContext("webgl2"); const px = new Uint8Array(4); const t0 = performance.now(); for (let i = 0; i < 8; i++) { __NS.render(); gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px); } return (performance.now() - t0) / 8; }')
        print(sys.argv[2], v, round(ms, 1), 'ms/frame (swiftshader)', flush=True)
    b.close()
