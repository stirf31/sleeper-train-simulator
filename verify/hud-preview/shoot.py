import functools, http.server, json, os, socketserver, threading
from playwright.sync_api import sync_playwright
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out')
class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=D); h.log_message = lambda *a: None
srv = S(('127.0.0.1', 0), h); port = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
    for prof, opts, q in [('desktop', {'viewport': {'width': 1280, 'height': 720}}, ''), ('desktop-stats', {'viewport': {'width': 1280, 'height': 720}}, 'stats&biome=tokyo4500&dur=450,600'),
                          ('mobile', {'viewport': {'width': 390, 'height': 844}, 'is_mobile': True, 'has_touch': True, 'device_scale_factor': 2}, '')]:
        ctx = b.new_context(**opts); pg = ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        pg.goto(f'http://127.0.0.1:{port}/index.html?{q}'); pg.wait_for_timeout(500)
        pg.screenshot(path=f'{D}/../{prof}-closed.png')
        pg.keyboard.press('j'); pg.wait_for_timeout(500)
        r = {'openJ': pg.evaluate('() => __P.jh.open')}
        pg.click('[data-speed="0.25"]'); pg.wait_for_timeout(300)
        r['speed025'] = pg.evaluate('() => __P.state.journey.trainSpeed')
        pg.click('[data-mode="loop"]'); pg.select_option('select[data-dur="tokyo4500"]', '900'); pg.wait_for_timeout(300)
        r['ls'] = pg.evaluate("() => localStorage.getItem('ns.journey.v1')")
        pg.keyboard.press(']'); pg.keyboard.press(']'); pg.wait_for_timeout(200); r['afterBr'] = pg.evaluate('() => __P.state.journey.trainSpeed')
        pg.keyboard.press('p'); pg.wait_for_timeout(200); r['paused'] = pg.evaluate('() => __P.state.journey.trainSpeed')
        pg.keyboard.press(' '); pg.wait_for_timeout(200); r['resumed'] = pg.evaluate('() => __P.state.journey.trainSpeed')
        pg.click('[data-mode="continuous"]'); pg.wait_for_timeout(1500)
        pg.screenshot(path=f'{D}/../{prof}-open.png')
        pg.keyboard.press('n'); pg.wait_for_timeout(300); r['elapsed'] = pg.evaluate('() => __P.state.journey.biomeElapsedSec')
        pg.keyboard.press('m'); pg.wait_for_timeout(1200)
        pg.screenshot(path=f'{D}/../{prof}-open-map.png')
        bb = pg.evaluate("() => { const r = (s) => { const e = document.querySelector(s).getBoundingClientRect(); return [e.left, e.top, e.right, e.bottom].map(Math.round) }; return {jr: r('.ns-jr'), btn: r('.ns-jr-btn'), map: r('.ns-map'), mapbtn: r('.ns-map-btn'), stats: document.querySelector('.ns-stats') ? r('.ns-stats') : null} }")
        r['boxes'] = bb
        small = pg.evaluate("() => [...document.querySelectorAll('.ns-jr button, .ns-jr select, .ns-jr input')].map(e => e.getBoundingClientRect()).filter(r => r.height < 35.5).length")
        r['smallTargets'] = small
        r['errs'] = errs
        print(prof, json.dumps(r)); ctx.close()
    b.close()
