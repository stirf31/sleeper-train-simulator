"""Macro QA: frame the biggest sliding drops on the pane. usage: python3 verify/glass/macro.py OUT [hk|tk] [secs]"""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from shoot import serve, ARGS
from playwright.sync_api import sync_playwright
out = sys.argv[1]; biome = sys.argv[2] if len(sys.argv) > 2 else 'hk'; secs = float(sys.argv[3]) if len(sys.argv) > 3 else 40
os.makedirs(out, exist_ok=True); port = serve()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=ARGS)
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&mode=window{os.environ.get("Q", "")}', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    if biome == 'tk':
        pg.evaluate('() => __NS.journey.startBiome("tokyo4500")'); pg.evaluate('() => __NS.step(120, 1/60)')
    pg.evaluate('() => __NS.setLighting("candle")')
    pg.evaluate(f'() => __NS.step({int(secs*60)}, 1/60)')
    fov = float(os.environ.get('FOV', '16'))
    for k in range(int(os.environ.get('N', '4'))):
        t = pg.evaluate(f'() => {{ const t = __NS.windowFocus({k}, 0.25, {fov}); __NS.render(); return t; }}')
        print(k, t, flush=True)
        pg.screenshot(path=os.path.join(out, f'{biome}-drop{k}.png'))
    for name, xy in (('bottom', (850, 40)), ('edge', (60, 600))):
        pg.evaluate(f'() => {{ __NS.windowFocus(0, 0.35, 30, {xy[0]}, {xy[1]}); __NS.render(); }}')
        pg.screenshot(path=os.path.join(out, f'{biome}-{name}.png'))
    b.close()
