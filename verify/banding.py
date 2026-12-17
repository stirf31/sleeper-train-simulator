"""Banding check: render pure sky gradients (blue hour + full night) and measure 8-bit plateaus.
For each column in the crop, walk down the rows and record the longest run of identical luminance
values while the column's overall gradient is still changing. Dithered HDR output keeps runs short;
a banded 8-bit gradient produces runs of tens of pixels."""
import functools, http.server, io, json, os, socketserver, sys, threading
from PIL import Image
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=os.path.join(ROOT, 'dist')); h.log_message = lambda *a: None
srv = S(('127.0.0.1', 0), h); port = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
out = os.path.join(ROOT, 'verify', 'out', 'banding'); os.makedirs(out, exist_ok=True)
res = {}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox', '--disable-background-networking'])
    for tw in (0.0, 1.0):
        pg = b.new_page(viewport={'width': 960, 'height': 540})
        pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&mode=tracking&twilight={tw}')
        pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=120000)
        pg.evaluate('() => { __NS.state.atmosphere.twilightRate = 0; __NS.state.atmosphere.snowfall = 0; }')
        pg.evaluate('() => { __NS.step(10); __NS.lookAt(0, 20, 0, -60, 70, 400); __NS.step(1); __NS.render(); }')
        im = Image.open(io.BytesIO(pg.screenshot())).convert('L')
        im.save(os.path.join(out, f'sky-tw{tw}.png'))
        w, hgt = im.size
        px = im.load()
        worst = 0; runs = []
        for x in range(40, w - 40, 23):
            col = [px[x, y] for y in range(20, hgt - 20)]
            if max(col) - min(col) < 3: continue
            run = best = 1
            for i in range(1, len(col)):
                run = run + 1 if col[i] == col[i - 1] else 1
                best = max(best, run)
            runs.append(best); worst = max(worst, best)
        res[f'twilight={tw}'] = {'longest_plateau_px': worst, 'median_plateau_px': sorted(runs)[len(runs) // 2] if runs else None,
                                 'luma_range': [min(im.getdata()), max(im.getdata())]}
        pg.close()
    b.close()
srv.shutdown()
print(json.dumps(res, indent=1))
ok = all(v['longest_plateau_px'] <= 24 for v in res.values())
print('BANDING PASS' if ok else 'BANDING FAIL')
sys.exit(0 if ok else 1)
