import sys
sys.path.insert(0, '/home/claude/northern-sleeper/northern-sleeper/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
import numpy as np, io
from PIL import Image
port = shoot.serve()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=shoot.ARGS)
    pg = b.new_page(viewport={'width': 800, 'height': 480})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&biome=hokkaido', wait_until='load')
    pg.wait_for_function('() => window.__NS', timeout=120000)
    pg.evaluate('() => { __NS.setClock("night"); __NS.setWeather("clear"); __NS.setStops(false); __NS.jumpTo("open", 60); __NS.setMode("window"); __NS.step(60, 1/60); }')
    for light in ['off', 'candle', 'dim', 'bright']:
        for blind in [0, 1]:
            pg.evaluate(f'() => {{ __NS.setLighting("{light}"); __NS.setBlind({blind}, true); __NS.step(90, 1/60); __NS.render(); __NS.render(); }}')
            im = np.asarray(Image.open(io.BytesIO(pg.screenshot())).convert('RGB')).astype(float)
            # snow just below our carriage, in front of our compartment window (screen region)
            reg = im[390:470, 200:600]
            print(light, 'blind', blind, 'snow mean RGB', reg.mean((0, 1)).round(1), flush=True)
    pg.screenshot(path='/home/claude/qa/spill/ctl.png')
    b.close()
