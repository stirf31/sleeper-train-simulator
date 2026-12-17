import os as _os; NS_ROOT = _os.environ.get('NS_ROOT') or _os.path.abspath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..'))  # repo root (portable)
"""Same views from two builds → before/after sheet. usage: compare.py BEFORE_DIST AFTER_DIST OUT.png"""
import sys
sys.path.insert(0, f'{NS_ROOT}/verify/glass')
import shoot
from playwright.sync_api import sync_playwright
from PIL import Image, ImageDraw, ImageFont
VIEWS = [  # label, biome, js setup, mode, lookAt or None
    ('Tokyo · at the glass', 'tokyo4500', '', 'window', None),
    ('Tokyo · street front from the line', 'tokyo4500', '', 'orbit', (-6, 3, 0, -30, 18, 8)),
    ('Tokyo · looking along the line', 'tokyo4500', '', 'orbit', (-3, 6, 30, -30, 14, -30)),
    ('Tokyo · alongside', 'tokyo4500', '', 'tracking', None),
    ('Hokkaido · station, alongside', 'hokkaido', '__NS.setStops(true); __NS.jumpTo("station", 20);', 'tracking', None),
    ('Hokkaido · gorge bridge, alongside', 'hokkaido', '__NS.jumpTo("gorge", 300);', 'tracking', None),
]
def shoot_all(dist, tag):
    shoot.DIST = dist
    out = []
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=shoot.ARGS)
        port = shoot.serve()
        for i, (lab, bio, js, mode, look) in enumerate(VIEWS):
            pg = b.new_page(viewport={'width': 1100, 'height': 620})
            pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&biome={bio}&light=dim', wait_until='load')
            pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
            pg.wait_for_timeout(2500)
            steps = 300 if 'station' in js else 120
            pg.evaluate(f'() => {{ __NS.setClock("night"); __NS.setWeather("light"); {js} __NS.setMode("{mode}"); __NS.step({steps}, 1/60); }}')
            if look: pg.evaluate(f'() => {{ __NS.lookAt({",".join(map(str, look))}); __NS.step(2, 1/60); }}')
            pg.evaluate('() => { __NS.render(); __NS.render(); }')
            p = f'{NS_ROOT}/verify/out/qa/tk/cmp-{tag}-{i}.png'; pg.screenshot(path=p); out.append(p)
            pg.close()
        b.close()
    return out
a = shoot_all(sys.argv[1], 'a'); bb = shoot_all(sys.argv[2], 'b')
W, H = 640, 361
fnt = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 17)
sheet = Image.new('RGB', (W * 2 + 30, (H + 32) * len(VIEWS) + 40), (16, 18, 24)); d = ImageDraw.Draw(sheet)
d.text((20, 10), 'Before', fill='white', font=fnt); d.text((W + 40, 10), 'After', fill='white', font=fnt)
for i, (lab, *_r) in enumerate(VIEWS):
    y = 40 + i * (H + 32)
    d.text((20, y), lab, fill=(230, 210, 180), font=fnt)
    sheet.paste(Image.open(a[i]).resize((W, H)), (10, y + 24)); sheet.paste(Image.open(bb[i]).resize((W, H)), (W + 20, y + 24))
sheet.save(sys.argv[3])
