"""A/B: same frame with and without the window glass. usage: python3 verify/glass/ab.py OUT biome mode [secs]"""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from shoot import serve, ARGS
from playwright.sync_api import sync_playwright
from PIL import Image
out, biome, mode = sys.argv[1], sys.argv[2], sys.argv[3]; secs = float(sys.argv[4]) if len(sys.argv) > 4 else 30
vw, vh = (int(v) for v in os.environ.get('VP', '2560x1440').split('x'))
os.makedirs(out, exist_ok=True); port = serve()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=ARGS)
    pg = b.new_page(viewport={'width': vw, 'height': vh})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&mode={mode}{os.environ.get("Q", "")}', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    if biome == 'tk':
        pg.evaluate('() => __NS.journey.startBiome("tokyo4500")'); pg.evaluate('() => __NS.step(120, 1/60)')
    pg.evaluate('() => __NS.setLighting("candle")')
    pg.evaluate(f'() => __NS.step({int(secs*60)}, 1/60)')
    for tag, mask in (('on', 32), ('off', 0)):   # by layer: renderReflection() re-shows the glass every frame
        pg.evaluate(f'() => {{ __NS.scene.getObjectByName("cabin-glass").layers.mask = {mask}; __NS.render(); }}')
        pg.screenshot(path=os.path.join(out, f'{biome}-{mode}-{tag}.png'))
    b.close()
k = vw / 1280
box = (int(560*k), int(60*k), int(1020*k), int(640*k)) if mode == 'seated' else (0, 0, vw, vh)
a = Image.open(os.path.join(out, f'{biome}-{mode}-on.png')).crop(box); c = Image.open(os.path.join(out, f'{biome}-{mode}-off.png')).crop(box)
s = Image.new('RGB', (a.width * 2 + 8, a.height)); s.paste(a, (0, 0)); s.paste(c, (a.width + 8, 0))
s.save(os.path.join(out, f'{biome}-{mode}-ab.png'))
