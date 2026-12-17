import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
"""Ceiling-brightness trace in Tokyo, bed view, lights off. usage: beam.py TAG DIST [fps] [secs] [biome]"""
import sys, json, io
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright
tag, dist = sys.argv[1], sys.argv[2]
fps = float(sys.argv[3]) if len(sys.argv) > 3 else 30
secs = float(sys.argv[4]) if len(sys.argv) > 4 else 12
biome = sys.argv[5] if len(sys.argv) > 5 else 'tokyo4500'
shoot.DIST = dist
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    port = shoot.serve()
    pg = b.new_page(viewport={'width': 640, 'height': 360})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&biome={biome}&light=off', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    pg.wait_for_timeout(2000)
    pg.evaluate('() => { __NS.setClock("night"); __NS.setStops(false); __NS.setLighting("off"); __NS.setMode("bed"); __NS.step(240, 1/60); }')
    lum, logs = [], []
    n = int(fps * secs)
    for i in range(n):
        pg.evaluate(f'() => __NS.step(1, {1/fps})')
        pg.evaluate('() => __NS.render()')
        img = Image.open(io.BytesIO(pg.screenshot(type='png'))).convert('L')
        a = np.asarray(img, dtype=float)
        lum.append(a[10:330, 360:630].mean())   # interior right of the window
        if i % int(fps) == 0: img.save(f'{NS_ROOT}/verify/out/qa/vid/{tag}-{i:04d}.png')
        try: logs.append(pg.evaluate('() => __NS.beamDebug ? __NS.beamDebug() : null'))
        except Exception: logs.append(None)
    b.close()
lum = np.array(lum); d = np.diff(lum)
rel = np.abs(d) / (lum[:-1] + 1.0)
print(tag, 'mean', lum.mean().round(2), 'max', lum.max().round(2), 'pops(|Δ|/L>0.25 & |Δ|>1.5)', int(((rel > 0.25) & (np.abs(d) > 1.5)).sum()),
      'max|Δ|', np.abs(d).max().round(2))
json.dump({'lum': lum.tolist(), 'logs': logs}, open(f'{NS_ROOT}/verify/out/qa/vid/{tag}.json', 'w'))
