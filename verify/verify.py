"""Headless verification for Northern Sleeper.

Serves dist/, opens it in Chrome (SwiftShader WebGL2) with ?test so the RAF loop is off, steps the
simulation deterministically, then for each camera preset: renders one frame, records draw calls /
triangles, collects console errors + shader program diagnostics, and saves a screenshot.

usage: python3 verify/verify.py [--out verify/out] [--modes seated,bed,tracking] [--mobile-only]
"""
import argparse, functools, http.server, json, os, socketserver, sys, threading, time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, os.environ.get('NS_OUT', 'dist'))
CHROME = __import__('os').environ.get('CHROME', '/usr/bin/google-chrome')   # override with $CHROME
ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
        '--enable-webgl', '--disable-gpu-sandbox', '--no-sandbox',
        '--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-component-update']


def serve(port):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIST)
    handler.log_message = lambda *a: None
    class Server(socketserver.ThreadingTCPServer):
        allow_reuse_address = True
        daemon_threads = True
    httpd = Server(('127.0.0.1', port), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def run_profile(browser, port, name, ctx_opts, query, scenarios, out, warm_steps, extra_steps):
    ctx = browser.new_context(**ctx_opts)
    page = ctx.new_page()
    logs = []
    page.on('console', lambda m: logs.append({'type': m.type, 'text': m.text[:600]}))
    page.on('pageerror', lambda e: logs.append({'type': 'pageerror', 'text': str(e)[:600]}))
    t0 = time.time()
    page.goto(f'http://127.0.0.1:{port}/?test&{query}', wait_until='load', timeout=180000)   # shared CI runners can take > 30 s
    page.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
    boot = time.time() - t0
    info = page.evaluate('() => ({tier: __NS.state.perf.tier, mobile: __NS.state.perf.isMobile, dpr: __NS.state.perf.dpr})')
    page.evaluate(f'() => __NS.step({warm_steps}, 1/60)')
    results = []
    for sc in scenarios:
        tag = ''
        if sc.get('biome'):
            page.evaluate(f'() => __NS.journey.startBiome("{sc["biome"]}")')
            page.evaluate(f'() => __NS.step({sc.get("steps", 120)}, 1/60)')
            tag = {'tokyo4500': 'tk-', 'desert': 'ds-'}.get(sc['biome'], 'hk-')
        if sc.get('jump'):
            kind, off = sc['jump']
            page.evaluate(f'() => __NS.jumpTo("{kind}", {off})')
            page.evaluate(f'() => __NS.step({sc.get("steps", 90)}, 1/60)')
            tag = tag + f'{kind}-'
        if sc.get('light'):
            page.evaluate(f'() => __NS.setLighting("{sc["light"]}")')
        for mode in sc['modes']:
            page.evaluate(f'() => __NS.setMode("{mode}")')
            page.evaluate(f'() => __NS.step({extra_steps}, 1/60)')
            t1 = time.time()
            r = page.evaluate('() => __NS.render()')
            r['render_s'] = round(time.time() - t1, 2)
            r['mode'] = tag + mode
            r['enclosure'] = page.evaluate('() => +__NS.state.atmosphere.enclosure.toFixed(2)')
            path = os.path.join(out, f'{name}-{tag}{mode}.png')
            page.screenshot(path=path, timeout=120000)   # slow shared CI runners
            r['screenshot'] = path
            results.append(r)
            print(f'  [{name}] {r["mode"]:20s} calls={r["calls"]:4d} tris={r["triangles"]:7d} encl={r["enclosure"]} render={r["render_s"]}s', flush=True)
    diag = page.evaluate('''() => (__NS.renderer.info.programs || []).map(p => ({
        name: p.name, ok: p.diagnostics ? p.diagnostics.runnable : true,
        log: p.diagnostics ? [p.diagnostics.programLog, p.diagnostics.vertexShader.log, p.diagnostics.fragmentShader.log].join(' ').trim() : ''
    })).filter(p => !p.ok || p.log)''')
    gl_err = page.evaluate('() => __NS.renderer.getContext().getError()')
    ctx.close()
    harness = ('GPU stall due to ReadPixels',)  # screenshot readback in the harness, not the app
    logs = [l for l in logs if not any(h in l['text'] for h in harness)]
    errors = [l for l in logs if l['type'] in ('error', 'pageerror') or 'THREE' in l['text'] or 'WebGL' in l['text']]
    warnings = [l for l in logs if l['type'] == 'warning']
    return {'profile': name, 'boot_s': round(boot, 1), 'info': info, 'results': results,
            'errors': errors, 'warnings': warnings, 'program_diagnostics': diag, 'gl_error': gl_err}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=os.path.join(ROOT, 'verify', 'out'))
    ap.add_argument('--modes', default='seated,bed,tracking')
    ap.add_argument('--mobile-modes', default=None)
    ap.add_argument('--port', type=int, default=0, help='0 = pick a free port')
    ap.add_argument('--skip-desktop', action='store_true')
    ap.add_argument('--skip-mobile', action='store_true')
    ap.add_argument('--query', default='')
    ap.add_argument('--scenarios', default=None, help='JSON list of {jump:[kind,offset], modes:[...]}')
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    httpd = serve(a.port)
    a.port = httpd.server_address[1]
    modes = a.modes.split(',')
    scen = json.loads(a.scenarios) if a.scenarios else [{'modes': modes}]
    report = []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, args=ARGS, headless=True)
        if not a.skip_desktop:
            report.append(run_profile(browser, a.port, 'desktop', {'viewport': {'width': 1280, 'height': 720}, 'device_scale_factor': 1},
                                      f'quality=high{a.query}', scen, a.out, 240, 30))
        if not a.skip_mobile:
            mscen = [{'modes': a.mobile_modes.split(',')}] if a.mobile_modes else scen
            ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
            report.append(run_profile(browser, a.port, 'mobile', {'viewport': {'width': 390, 'height': 844}, 'device_scale_factor': 2,
                                      'is_mobile': True, 'has_touch': True, 'user_agent': ua}, a.query.lstrip('&'), mscen, a.out, 240, 30))
        browser.close()
    httpd.shutdown()
    path = os.path.join(a.out, 'report.json')
    with open(path, 'w') as f:
        json.dump(report, f, indent=2)
    ok = True
    for r in report:
        print(f"{r['profile']}: tier={r['info']['tier']} dpr={r['info']['dpr']} boot={r['boot_s']}s "
              f"errors={len(r['errors'])} warnings={len(r['warnings'])} shaderDiag={len(r['program_diagnostics'])} glError={r['gl_error']}")
        for e in r['errors'][:8] + r['warnings'][:5]:
            print('   ', e['type'], e['text'][:300])
        for d in r['program_diagnostics'][:5]:
            print('    DIAG', d['name'], d['log'][:400])
        if r['errors'] or r['program_diagnostics'] or r['gl_error']:
            ok = False
        if r['profile'] == 'mobile' and any(x['calls'] >= 120 for x in r['results']):
            ok = False
    print('PASS' if ok else 'FAIL')
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
