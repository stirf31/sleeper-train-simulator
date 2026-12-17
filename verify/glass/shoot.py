"""Window-glass QA: steps the sim long enough for snow / drops / trails to develop, then captures the
window view in Hokkaido + Tokyo (full frame + 2x crops). usage: python3 verify/glass/shoot.py OUT [--query ...]"""
import functools, http.server, json, os, socketserver, sys, threading, time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DIST = os.path.join(ROOT, os.environ.get('NS_OUT', 'dist'))
ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl',
        '--disable-gpu-sandbox', '--no-sandbox', '--no-first-run']

def serve():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIST)
    h.log_message = lambda *a: None
    class S(socketserver.ThreadingTCPServer):
        allow_reuse_address = True; daemon_threads = True
    s = S(('127.0.0.1', 0), h)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s.server_address[1]

def main():
    out = sys.argv[1]; os.makedirs(out, exist_ok=True)
    query = os.environ.get('Q', '')
    vw, vh = (int(v) for v in os.environ.get('VP', '1280x720').split('x'))
    secs = float(os.environ.get('SECS', '40'))
    modes = os.environ.get('MODES', 'window,seated').split(',')
    biomes = os.environ.get('BIOMES', 'hk,tk').split(',')
    port = serve()
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=ARGS)
        ctx = b.new_context(viewport={'width': vw, 'height': vh})
        pg = ctx.new_page(); logs = []
        pg.on('console', lambda m: logs.append(f'{m.type}: {m.text[:400]}'))
        pg.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
        pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0{query}', wait_until='load')
        pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=180000)
        shots = [('hk', None), ('tk', 'tokyo4500')]
        for tag, biome in shots:
            if tag not in biomes: continue
            if biome:
                pg.evaluate(f'() => __NS.journey.startBiome("{biome}")'); pg.evaluate('() => __NS.step(120, 1/60)')
            pg.evaluate('() => __NS.setLighting("candle")')
            for mode in modes:
                pg.evaluate(f'() => __NS.setMode("{mode}")')
                pg.evaluate(f'() => __NS.step({int(secs * 60)}, 1/60)')   # snow / melt / sliding develop
                t = time.time(); r = pg.evaluate('() => __NS.render()')
                path = os.path.join(out, f'{tag}-{mode}.png'); pg.screenshot(path=path)
                print(tag, mode, r, pg.evaluate('() => __NS.windowStats()'), f'{time.time()-t:.1f}s', flush=True)
                if mode == 'seated':
                    from PIL import Image
                    k = vw / 1280; im = Image.open(path)
                    im.crop((int(560*k), int(60*k), int(1020*k), int(640*k))).save(os.path.join(out, f'{tag}-{mode}-glass.png'))
        diag = pg.evaluate('''() => (__NS.renderer.info.programs || []).map(p => ({ok: p.diagnostics ? p.diagnostics.runnable : true,
            log: p.diagnostics ? [p.diagnostics.programLog, p.diagnostics.fragmentShader.log].join(' ').trim() : ''})).filter(p => !p.ok || p.log)''')
        print('gl error', pg.evaluate('() => __NS.renderer.getContext().getError()'), 'diag', json.dumps(diag)[:2000])
        for l in logs:
            if 'ReadPixels' not in l and ('error' in l.lower() or 'warn' in l.lower()): print(l)
        b.close()

if __name__ == "__main__":
    main()
