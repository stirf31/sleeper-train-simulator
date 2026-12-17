"""Dev-only: render sign preview pages with headless Chrome (swiftshader). usage: shoot.py out.png 'query' [w h]"""
import sys, json, http.server, threading, functools, os
from playwright.sync_api import sync_playwright
here = os.path.dirname(os.path.abspath(__file__))
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=os.path.join(here, 'dist'))
class Q(H.func):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=os.path.join(here, 'dist')))
threading.Thread(target=srv.serve_forever, daemon=True).start()
port = srv.server_address[1]
jobs = [a.split('|') for a in sys.argv[1:]]
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--ignore-gpu-blocklist'])
    for job in jobs:
        out, q = job[0], job[1]
        w, h = (int(job[2]), int(job[3])) if len(job) > 3 else (1800, 1300)
        pg = b.new_page(viewport={'width': w, 'height': h})
        logs = []
        pg.on('console', lambda m: logs.append(m.text))
        pg.on('pageerror', lambda e: logs.append('ERR ' + str(e)))
        pg.goto(f'http://127.0.0.1:{port}/index.html?{q}&w={w}&h={h}')
        pg.wait_for_function('document.title === "ready"', timeout=240000)
        info = pg.evaluate('JSON.stringify(Object.fromEntries(Object.entries(window.__sg).filter(([k]) => k !== "frame")))')
        if len(job) > 4:
            from PIL import Image
            ts = [float(v) for v in job[4].split(',')]
            ims = []
            for t in ts:
                pg.evaluate(f'window.__sg.frame({t})')
                pg.screenshot(path='/tmp/_f.png'); ims.append(Image.open('/tmp/_f.png').convert('RGB'))
            cw = int(job[5]) if len(job) > 5 else w
            sheet = Image.new('RGB', (cw * len(ims), h))
            for i, im in enumerate(ims): sheet.paste(im.crop((0, 0, cw, h)), (i * cw, 0))
            sheet.save(out)
        else:
            pg.screenshot(path=out)
        print(out, info, [l for l in logs if 'GPU stall' not in l][:8])
        pg.close()
    b.close()
