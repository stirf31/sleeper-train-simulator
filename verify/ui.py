"""End-to-end UI test on the REAL animation loop (no ?test): click every camera chip, toggle Candle and Auto,
press keys, drag to look, and record frame-interval statistics (SwiftShader is a CPU rasteriser, so absolute
FPS here is not representative of a phone GPU; the check is that the loop runs, never stalls, and that every
control changes state without errors)."""
import functools, http.server, json, os, socketserver, sys, threading, time
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, os.environ.get('NS_OUT', 'dist'))
class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIST); h.log_message = lambda *a: None
srv = S(('127.0.0.1', 0), h); port = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
out = os.path.join(ROOT, 'verify', 'out', 'ui'); os.makedirs(out, exist_ok=True)
ok = True
report = {}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox', '--disable-background-networking'])
    for prof, opts, q in [
        ('desktop', {'viewport': {'width': 1100, 'height': 640}}, 'quality=medium'),
        ('mobile', {'viewport': {'width': 390, 'height': 844}, 'device_scale_factor': 1, 'is_mobile': True, 'has_touch': True,
                    'user_agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'}, 'quality=low'),
    ]:
        ctx = b.new_context(**opts)
        pg = ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        pg.goto(f'http://127.0.0.1:{port}/?{q}&stats')
        pg.wait_for_function('() => window.__NS && __NS.state.time > 0.5', timeout=180000)
        # frame pacing sampler
        pg.evaluate('''() => { window.__ft = []; let last = performance.now();
            const f = (t) => { window.__ft.push(t - last); last = t; if (window.__ft.length < 400) requestAnimationFrame(f); };
            requestAnimationFrame(f); }''')
        res = {'auto_initial': pg.evaluate('() => __NS.state.camera.autoCinematic')}
        chips = pg.query_selector_all('.ns-chip')
        labels = [c.inner_text() for c in chips]
        res['chips'] = labels
        seen = []
        for c in chips:
            lab = c.inner_text()
            if lab in ('Candle', 'Auto', 'Tilt'):
                continue
            c.click()
            pg.wait_for_timeout(1400)
            seen.append((lab, pg.evaluate('() => __NS.state.camera.mode'), pg.evaluate('() => __NS.state.camera.autoCinematic')))
        res['modes'] = seen
        pg.screenshot(path=os.path.join(out, f'{prof}-after-chips.png'))
        # candle toggle via chip and key
        cand = [c for c in pg.query_selector_all('.ns-chip') if c.inner_text() == 'Candle'][0]
        pg.query_selector_all('.ns-chip')[0].click(); pg.wait_for_timeout(1200)  # back inside (window seat)
        before = pg.evaluate('() => __NS.state.cabin.lighting')
        cand.click(); pg.wait_for_timeout(600)
        after = pg.evaluate('() => __NS.state.cabin.lighting')
        pg.keyboard.press('l'); pg.wait_for_timeout(600)
        after_key = pg.evaluate('() => __NS.state.cabin.lighting')
        res['candle'] = [before, after, after_key]
        # auto toggle via chip, then a drag must switch it off again
        auto = [c for c in pg.query_selector_all('.ns-chip') if c.inner_text() == 'Auto'][0]
        auto.click(); pg.wait_for_timeout(400)
        a_on = pg.evaluate('() => __NS.state.camera.autoCinematic')
        box = pg.query_selector('#app canvas').bounding_box()
        pg.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
        pg.mouse.down(); pg.mouse.move(box['x'] + box['width'] / 2 + 120, box['y'] + box['height'] / 2 + 30, steps=6); pg.mouse.up()
        pg.wait_for_timeout(400)
        a_after_drag = pg.evaluate('() => __NS.state.camera.autoCinematic')
        res['auto'] = [a_on, a_after_drag]
        pg.keyboard.press('h'); pg.wait_for_timeout(300)
        res['hud_hidden'] = pg.evaluate("() => document.querySelector('.ns-hud').classList.contains('ns-hidden')")
        pg.wait_for_function('() => window.__ft.length >= 400', timeout=240000)
        ft = pg.evaluate('() => window.__ft.slice(20)')
        ft.sort()
        res['frame_ms'] = {'median': round(ft[len(ft) // 2], 1), 'p95': round(ft[int(len(ft) * 0.95)], 1), 'max': round(ft[-1], 1)}
        res['perf'] = pg.evaluate('() => ({tier: __NS.state.perf.tier, dpr: __NS.state.perf.dpr, calls: __NS.state.perf.drawCalls})')
        res['errors'] = errs[:5]
        good = (not errs and all(m for _, m, _ in seen) and res['candle'][0] != res['candle'][1] and res['candle'][1] != res['candle'][2]
                and res['auto'] == [True, False] and res['hud_hidden'] and res['perf']['calls'] < 120)
        res['pass'] = good
        ok = ok and good
        report[prof] = res
        print(prof, json.dumps(res, indent=1), flush=True)
        ctx.close()
    b.close()
srv.shutdown()
json.dump(report, open(os.path.join(out, 'report.json'), 'w'), indent=1)
print('UI PASS' if ok else 'UI FAIL')
sys.exit(0 if ok else 1)
