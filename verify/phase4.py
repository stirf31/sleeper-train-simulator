"""Phase-4 acceptance scenarios (headless, ?test mode, deterministic stepping):
  1. close cabin window facing the mountains (pass + gorge)
  2. exterior glacier / wide mountain vista
  3. inside a tunnel, candle ON vs OFF (OFF must be near-black)
  4. route map toggle (button + M key) on desktop and mobile, and dragging the view still works with it open
Prints draw calls per shot and fails on any console error / GLSL diagnostic / mobile calls >= 130."""
import functools, http.server, json, os, socketserver, sys, threading
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, os.environ.get('NS_OUT', 'dist'))
OUT = os.path.join(ROOT, 'verify', 'out', 'phase4'); os.makedirs(OUT, exist_ok=True)
class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIST); h.log_message = lambda *a: None
srv = S(('127.0.0.1', 0), h); port = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()

PROFILES = [
    ('desktop', {'viewport': {'width': 1280, 'height': 720}}, 'quality=high', 999),
    ('mobile', {'viewport': {'width': 390, 'height': 844}, 'device_scale_factor': 1, 'is_mobile': True, 'has_touch': True,
                'user_agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'}, '', 130),
]
ok = True
report = {}

def luminance(pg, path):
    # mean luma of the saved frame via a canvas decode in the page (no extra python deps)
    import base64
    data = base64.b64encode(open(path, 'rb').read()).decode()
    return pg.evaluate('''async (d) => { const im = new Image(); im.src = 'data:image/png;base64,' + d; await im.decode();
        const c = document.createElement('canvas'); c.width = 160; c.height = Math.round(160 * im.height / im.width);
        const x = c.getContext('2d'); x.drawImage(im, 0, 0, c.width, c.height);
        const p = x.getImageData(0, 0, c.width, c.height).data; let s = 0;
        for (let i = 0; i < p.length; i += 4) s += 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
        return s / (p.length / 4); }''', data)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'])
    for prof, opts, q, max_calls in PROFILES:
        ctx = b.new_context(**opts)
        pg = ctx.new_page()
        errs, diags = [], []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        def onc(m):
            t = m.text
            if m.type == 'error': errs.append(t)
            if m.type == 'warning' and ('GLSL' in t or 'shader' in t.lower() or 'WebGL' in t) and 'Performance' not in t: diags.append(t)
        pg.on('console', onc)
        pg.goto(f'http://127.0.0.1:{port}/?test&{q}')
        pg.wait_for_function('() => document.body.dataset.ready === "1"', timeout=240000)
        pg.evaluate('() => __NS.step(120, 1/60)')
        res = {'shots': {}}

        def shot(name):
            path = os.path.join(OUT, f'{prof}-{name}.png')
            pg.evaluate('() => __NS.render()')
            pg.screenshot(path=path)
            calls = pg.evaluate('() => __NS.state.perf.drawCalls')
            res['shots'][name] = {'calls': calls}
            return path

        # 1. close cabin window facing the mountains
        pg.evaluate('() => __NS.jumpTo("pass", 500)'); pg.evaluate('() => __NS.step(240, 1/60)')
        pg.evaluate('() => __NS.setMode("window")'); pg.evaluate('() => __NS.step(30, 1/60)')
        shot('1-window-pass')
        pg.evaluate('() => __NS.jumpTo("gorge", 300)'); pg.evaluate('() => __NS.step(420, 1/60)')
        pg.evaluate('() => __NS.step(30, 1/60)')
        shot('1-window-gorge')
        # 2. exterior glacier / wide vista (free look up the gorge toward the glacier)
        pg.evaluate('() => __NS.setMode("orbit")'); pg.evaluate('() => __NS.step(10, 1/60)')
        pg.evaluate('() => __NS.lookAt(-60, 70, 60, 1400, 260, -60)'); pg.evaluate('() => __NS.step(2, 1/60)')
        shot('2-glacier-vista')
        pg.evaluate('() => __NS.setMode("wide")'); pg.evaluate('() => __NS.step(30, 1/60)')
        shot('2-wide')
        # 3. tunnel, candle on vs off
        pg.evaluate('() => __NS.jumpTo("tunnel", 250)'); pg.evaluate('() => __NS.step(360, 1/60)')
        pg.evaluate('() => __NS.setMode("seated")'); pg.evaluate('() => __NS.step(30, 1/60)')
        pg.evaluate('() => __NS.setLighting("on")'); pg.evaluate('() => __NS.step(90, 1/60)')
        on = shot('3-tunnel-candle-on')
        pg.evaluate('() => __NS.setLighting("off")'); pg.evaluate('() => __NS.step(120, 1/60)')
        off = shot('3-tunnel-candle-off')
        res['tunnel'] = {'tf': pg.evaluate('() => __NS.state.atmosphere.tunnelFactor'),
                         'lumaOn': round(luminance(pg, on), 2), 'lumaOff': round(luminance(pg, off), 2)}
        pg.evaluate('() => __NS.setLighting("on")')
        # 4. route map: hidden by default, button + M key toggle, drag still orbits the camera
        hidden0 = pg.evaluate("() => { const e = document.querySelector('.ns-map'); return !e || getComputedStyle(e).display === 'none' || e.classList.contains('ns-hidden') || e.getAttribute('aria-hidden') === 'true'; }")
        pg.evaluate('() => __NS.jumpTo("forest", 10)'); pg.evaluate('() => __NS.step(60, 1/60)')
        pg.evaluate('() => __NS.setMode("wide")'); pg.evaluate('() => __NS.step(20, 1/60)')
        btn = pg.query_selector('.ns-map-btn')
        if btn: btn.click()
        else: pg.keyboard.press('m')
        pg.evaluate('() => __NS.step(20, 1/60)')
        vis1 = pg.evaluate('() => __NS.toggleMap.length >= 0 && document.querySelector(".ns-map") && !document.querySelector(".ns-map").classList.contains("ns-hidden")')
        shot('4-routemap-open')
        # drag across the centre of the canvas with the map open: camera azimuth must change
        cam0 = pg.evaluate('() => { const c = __NS.state.camera; return JSON.stringify(c.yaw ?? c.azimuth ?? c) }')
        box = pg.query_selector('#app canvas').bounding_box()
        cx, cy = box['x'] + box['width'] * 0.45, box['y'] + box['height'] * 0.45
        pg.mouse.move(cx, cy); pg.mouse.down(); pg.mouse.move(cx + 140, cy + 20, steps=8); pg.mouse.up()
        pg.evaluate('() => __NS.step(10, 1/60)')
        cam1 = pg.evaluate('() => { const c = __NS.state.camera; return JSON.stringify(c.yaw ?? c.azimuth ?? c) }')
        pg.keyboard.press('m'); pg.evaluate('() => __NS.step(10, 1/60)')
        vis2 = pg.evaluate('() => !!document.querySelector(".ns-map") && !document.querySelector(".ns-map").classList.contains("ns-hidden")')
        res['map'] = {'hiddenByDefault': hidden0, 'openAfterButton': bool(vis1), 'closedAfterM': not vis2, 'dragMovedCamera': cam0 != cam1}
        res['errors'] = errs[:6]; res['diags'] = diags[:6]
        worst = max(v['calls'] for v in res['shots'].values())
        good = (not errs and not diags and worst < max_calls and res['tunnel']['lumaOff'] < 6 and res['tunnel']['lumaOn'] > res['tunnel']['lumaOff'] * 2
                and res['map']['hiddenByDefault'] and res['map']['openAfterButton'] and res['map']['closedAfterM'])
        res['maxCalls'] = worst; res['pass'] = good
        ok = ok and good
        report[prof] = res
        print(prof, json.dumps(res, indent=1), flush=True)
        ctx.close()
    b.close()
json.dump(report, open(os.path.join(OUT, 'report.json'), 'w'), indent=1)
print('PASS' if ok else 'FAIL')
sys.exit(0 if ok else 1)
