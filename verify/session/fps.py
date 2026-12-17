import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
import sys, json
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
shoot.DIST=f'{NS_ROOT}/dist'
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    port = shoot.serve()
    pg = b.new_page(viewport={'width': 320, 'height': 180})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=low&auto=0&biome=tokyo4500&light=off', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    pg.evaluate('() => { __NS.setClock("night"); __NS.setStops(false); __NS.setMode("bed"); __NS.step(120, 1/60); }')
    d0 = pg.evaluate('() => __NS.state.train.trackDistance')
    for hz in (30, 60, 120):
        pg.evaluate(f'() => {{ __NS.state.train.trackDistance = {d0}; __NS.state.train.velocity = 22; __NS.step({hz*3}, {1/hz}); }}')
        r = pg.evaluate('() => __NS.beamDebug().filter(e => e.slot >= 0).map(e => [e.id, e.w]).sort()')
        print(hz, 'Hz', round(pg.evaluate('() => __NS.state.train.trackDistance') - d0, 1), 'm', r)
    b.close()
