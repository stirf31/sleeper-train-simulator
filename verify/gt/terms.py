import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
"""Capture linear live renders per approximate light term (for calibration against Cycles). usage: terms.py OUTDIR"""
import sys, json, os
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
port = shoot.serve()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    pg = b.new_context(viewport={'width': 1280, 'height': 720}).new_page()
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&nostop', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=240000)
    pg.evaluate('() => { __NS.setClock("night"); __NS.setWeather("clear"); __NS.step(200, 1/30); }')
    for mode in ['dim', 'bright', 'candle', 'off']:
        for cam in ['seated', 'bed']:
            pg.evaluate(f'() => {{ __NS.setLighting("{mode}"); __NS.setMode("{cam}"); __NS.step(90, 1/30); __NS.render(); }}')
            res = {}
            for t in range(-1, 6):
                k = [0] * 6
                if t >= 0: k[t] = 1
                pg.evaluate(f'() => __NS.setTermK({k})')
                res['base' if t < 0 else f't{t}'] = pg.evaluate('() => __NS.linearShot(320, 180)')['rgb']
            pg.evaluate('() => __NS.setTermK([1,1,1,1,1,1])')
            res['full'] = pg.evaluate('() => __NS.linearShot(320, 180)')['rgb']
            json.dump(res, open(f'{out}/terms-{mode}-{cam}.json', 'w'))
            print(mode, cam, flush=True)
    b.close()
