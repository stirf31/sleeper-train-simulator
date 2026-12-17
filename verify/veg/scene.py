"""In-scene species portraits: frames live instances of each pool. usage: python3 verify/veg/scene.py OUT"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'glass'))
from shoot import serve, ARGS
from playwright.sync_api import sync_playwright
out = sys.argv[1]; os.makedirs(out, exist_ok=True); port = serve()
shots = [('oak', 0, 26, 7), ('oak', 1, 26, 7), ('spruce00', 3, 22, 7), ('birch10', 0, 16, 5), ('birch00', 2, 16, 5), ('larch00', 0, 18, 6), ('shrub00', 0, 7, 1.2), ('grass', 5, 3.5, 0.4)]
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=ARGS)
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.goto(f'http://127.0.0.1:{port}/?test&auto=0&mode=tracking&quality=high', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    seen = 0
    for step in range(12):
        pg.evaluate('() => __NS.step(600, 1/60)')
        for key, k, dist, h in shots:
            name = f'{out}/{key}-{k}.png'
            if os.path.exists(name): continue
            f = pg.evaluate(f'() => __NS.vegFind("{key}", {k})')
            if not f or f['n'] <= k: continue
            # stand off on the track side of the plant, looking at its mid height
            sx = -1 if f['x'] > 0 else 1
            js = f"() => {{ __NS.lookAt({f['x']} + {sx} * {dist}, {f['y']} + {h} * 0.6 + 1.5, {f['z']} + {dist} * 0.35, {f['x']}, {f['y']} + {h} * {f['s']}, {f['z']}); __NS.step(1, 1/6000); __NS.render(); }}"
            pg.evaluate(js); pg.screenshot(path=name); print(key, k, f, flush=True)
    b.close()
