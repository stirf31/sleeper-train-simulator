"""Route map HUD check on the real app (no ?test): desktop + phone, button + M toggles, screenshots ON/OFF,
and camera drag/swipe over the canvas while the map is ON still reaches the camera.
usage: NS_OUT=dist-gr python3 verify/agent-gr/routemap.py [out]"""
import os, sys, socket, time
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from verify import serve, CHROME  # noqa
from playwright.sync_api import sync_playwright

ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox']
out = sys.argv[1] if len(sys.argv) > 1 else 'verify/out/agent-gr/routemap'
os.makedirs(out, exist_ok=True)
s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
httpd = serve(port)
ok = True
CAM = '() => { const q = __NS.state.camera; return JSON.stringify({auto: q.autoCinematic, mode: q.mode}) }'
QUAT = '() => { let c = null; __NS.scene.traverse(o => { if (o.isCamera && !c) c = o; }); return c ? c.quaternion.toArray().map(v => +v.toFixed(4)) : null }'

def check(cond, msg):
    global ok
    print(('PASS ' if cond else 'FAIL ') + msg, flush=True)
    ok = ok and cond

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=ARGS)
    for name, opts in [('desktop', dict(viewport={'width': 1280, 'height': 720})),
                       ('phone', dict(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2))]:
        ctx = b.new_context(**opts)
        page = ctx.new_page()
        errs = []
        page.on('console', lambda m: errs.append(m.text[:200]) if m.type == 'error' else None)
        page.on('pageerror', lambda e: errs.append(str(e)[:200]))
        page.goto(f'http://127.0.0.1:{port}/?auto=1')
        page.wait_for_function('() => window.__NS && document.querySelector(".ns-map-btn")', timeout=180000)
        page.wait_for_timeout(4000)
        hidden = page.evaluate('() => document.querySelector(".ns-map").classList.contains("ns-hidden")')
        check(hidden, f'{name}: map hidden by default')
        page.screenshot(path=f'{out}/{name}-off.png')
        page.click('.ns-map-btn') if name == 'desktop' else page.tap('.ns-map-btn')
        page.wait_for_timeout(1200)
        on = page.evaluate('() => !document.querySelector(".ns-map").classList.contains("ns-hidden") && document.querySelector(".ns-map-btn").getAttribute("aria-pressed") === "true"')
        check(on, f'{name}: button turns map ON (aria-pressed)')
        page.screenshot(path=f'{out}/{name}-on.png')
        # drag / swipe across the screen centre and over the panel while ON
        before = page.evaluate(CAM); qb = page.evaluate(QUAT)
        box = page.evaluate('() => { const r = document.querySelector(".ns-map").getBoundingClientRect(); return [r.x + r.width/2, r.y + r.height/2] }')
        if name == 'desktop':
            page.mouse.move(box[0], box[1]); page.mouse.down()
            for i in range(12): page.mouse.move(box[0] - 30 * i, box[1] + 4 * i); page.wait_for_timeout(30)
            page.mouse.up()
        else:
            cdp = ctx.new_cdp_session(page)
            pts = [(box[0] - 20 * i, box[1] + 3 * i) for i in range(12)]
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': pts[0][0], 'y': pts[0][1]}]})
            for x, y in pts[1:]:
                cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x, 'y': y}]}); page.wait_for_timeout(30)
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        page.wait_for_timeout(800)
        after = page.evaluate(CAM); qa = page.evaluate(QUAT)
        print(f'  camera before {before} {qb}\n  camera after  {after} {qa}')
        check('"auto":false' in after or qa != qb, f'{name}: drag over the map panel still drives the camera')
        page.keyboard.press('m'); page.wait_for_timeout(700)
        check(page.evaluate('() => document.querySelector(".ns-map").classList.contains("ns-hidden")'), f'{name}: M hides')
        page.screenshot(path=f'{out}/{name}-off-after-m.png')
        page.keyboard.press('M'); page.wait_for_timeout(1500)
        check(page.evaluate('() => !document.querySelector(".ns-map").classList.contains("ns-hidden")'), f'{name}: M shows')
        page.evaluate('() => __NS.jumpTo("pass", -1500)'); page.wait_for_timeout(1500)
        page.screenshot(path=f'{out}/{name}-on-mountains.png')
        check(not errs, f'{name}: no console errors {errs[:3]}')
        ctx.close()
    b.close()
httpd.shutdown()
print('OK' if ok else 'FAILED')
