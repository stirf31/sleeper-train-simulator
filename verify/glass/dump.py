"""Dump the window sim targets + stats after N seconds. usage: python3 verify/glass/dump.py OUT [seconds]"""
import base64, os, sys, time
sys.path.insert(0, os.path.dirname(__file__))
from shoot import serve, ARGS
from playwright.sync_api import sync_playwright
out = sys.argv[1]; secs = float(sys.argv[2]) if len(sys.argv) > 2 else 40
os.makedirs(out, exist_ok=True)
port = serve()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=ARGS)
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&mode=window', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    for k in range(int(secs / 10)):
        pg.evaluate('() => __NS.step(600, 1/60)')
        print(f'{(k+1)*10}s', pg.evaluate('() => __NS.windowStats()'), flush=True)
    pg.evaluate('() => __NS.render()')
    for w in ('drops', 'trail'):
        d = pg.evaluate(f'() => __NS.dumpWindow("{w}")')
        open(os.path.join(out, f'{w}.png'), 'wb').write(base64.b64decode(d.split(',')[1]))
    pg.screenshot(path=os.path.join(out, 'frame.png'))
    b.close()
