import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
import sys, json
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
    port = shoot.serve()
    pg = b.new_page(viewport={'width': 640, 'height': 360})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=low&auto=0', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    base = pg.evaluate('() => __NS.jumpTo("caldera", 0)')
    print('base', base, pg.evaluate('() => __NS.schedule().filter(e=>["foothills","caldera","gorge","station","tunnel","forest"].includes(e.kind)).slice(0,14).map(e=>[e.kind,Math.round(e.start),Math.round(e.end)])'))
    for off in [-600, 0, 450, 900, 1300]:
        pg.evaluate(f'() => {{ __NS.state.train.trackDistance = {base}+{off}; __NS.step(2,1/60); }}')
        print(off, json.dumps(pg.evaluate('() => __NS.calderaInfo()')))
    b.close()
