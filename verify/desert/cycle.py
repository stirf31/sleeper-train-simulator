"""Desert Sand Sea QA: the full cycle Hokkaido → Desert → Tokyo → Hokkaido through three portals.
For each portal: approach at 2x, then measure frame luma (seated view, every frame) across the biome swap; shots at the
exit. PASS: flips in order hokkaido→desert→tokyo4500→hokkaido, each at tunnelFactor > 0.98, max luma jump ≤ 4,
blends settle (desertBlend 1 in the desert, 0 elsewhere), no console errors / GLSL diagnostics.
usage: NS_OUT=dist python3 verify/desert/cycle.py  → verify/out/desert/cycle.json + PNGs"""
import functools, http.server, json, os, socketserver, sys, threading, time
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DIST = os.path.join(ROOT, os.environ.get('NS_OUT', 'dist'))
OUT = os.path.join(ROOT, 'verify', 'out', 'desert'); os.makedirs(OUT, exist_ok=True)
ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox']
class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIST); h.log_message = lambda *a: None
srv = S(('127.0.0.1', 0), h); port = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
QA = r'''() => { window.__QA = {
  luma() { const src = __NS.renderer.domElement, c = this.c || (this.c = document.createElement('canvas'));
    c.width = 64; c.height = 36; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, 64, 36);
    const p = x.getImageData(0, 0, 64, 36).data; let s = 0;
    for (let i = 0; i < p.length; i += 4) s += 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2]; return s / (p.length / 4); },
  flips: [], inPortal: false,
  run(n, until, render) { const st = __NS.state, j = st.journey, o = { frames: 0, luma: [], hit: false }; let b = j.biome;
    for (let i = 0; i < n; i++) {
      __NS.step(1, 1 / 60); o.frames++;
      if (j.portalProgress > 0) this.inPortal = true;
      if (j.biome !== b) { this.flips.push({ from: b, to: j.biome, tf: +st.atmosphere.tunnelFactor.toFixed(3) }); b = j.biome; }
      if (render) { __NS.render(); o.luma.push(+this.luma().toFixed(2)); }
      const tf = st.atmosphere.tunnelFactor;
      const hit = until === 'portal' ? j.portalProgress > 0 : until === 'pp' ? j.portalProgress >= (this.ppAt || 0.45)
        : until === 'flip' ? this.flips.length > this.f0 : until === 'exit' ? (this.inPortal && j.portalProgress === 0 && tf < 0.3) : false;
      if (hit) { o.hit = true; break; }
    }
    return o; },
}; }'''
res, errs, diags = {'portals': []}, [], []
T0 = time.time()
def log(*a): print(f'[{time.time() - T0:6.1f}s]', *a, flush=True)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=ARGS)
    pg = b.new_context(viewport={'width': 960, 'height': 540}).new_page()
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: (errs if m.type == 'error' else diags).append(m.text[:300]) if (m.type == 'error' or 'GLSL' in m.text or 'WebGL' in m.text) and 'ReadPixels' not in m.text else None)
    pg.goto(f'http://127.0.0.1:{port}/?test&quality=high&auto=0&nostop&dur=300,300,300', wait_until='load')
    pg.wait_for_selector('body[data-ready="1"]', state='attached', timeout=240000)
    E = pg.evaluate
    E(QA); E('() => __NS.setClock("night")'); E('() => __NS.setMode("seated")')
    E('() => __NS.bus.emit("journey:mode", { mode: "continuous" })')
    for k in range(3):
        rec = {'from': E('() => __NS.state.journey.biome')}
        E('() => { const j = __NS.state.journey; __NS.bus.emit("journey:advance", { seconds: Math.max(0, j.biomeDurationsSec[j.biome] - j.biomeElapsedSec - 5) }); }')
        E('() => __NS.bus.emit("journey:speed", { trainSpeed: 2.0 })')
        rec['toPortal'] = E('() => __QA.run(40000, "portal", false)')['frames']
        E('() => __NS.bus.emit("journey:speed", { trainSpeed: 1.0 })')
        # step (no render) to just before the swap at the core (pp 0.5), then render every frame across it
        E('() => { __QA.f0 = __QA.flips.length; __QA.ppAt = 0.488; }')
        rec['toCore'] = E('() => __QA.run(30000, "pp", false)')['frames']
        t = time.time(); lum = E('() => __QA.run(80, "", true)')['luma']; rec['renderSec'] = round(time.time() - t, 1)
        rec['flipSeen'] = E('() => __QA.flips.length > __QA.f0')
        jumps = [abs(lum[i] - lum[i - 1]) for i in range(1, len(lum))]
        rec['lumaMaxJump'] = round(max(jumps), 2) if jumps else None
        rec['toExit'] = E('() => __QA.run(40000, "exit", false)')['frames']
        E('() => __QA.run(240, "", false)')
        rec['to'] = E('() => __NS.state.journey.biome')
        rec['blends'] = E('() => [+__NS.state.journey.biomeBlend.toFixed(3), +__NS.state.journey.desertBlend.toFixed(3)]')
        for mode in ['seated', 'tracking']:
            E(f'() => __NS.setMode("{mode}")'); E('() => __NS.step(30, 1/60)')
            rec[f'calls_{mode}'] = E('() => __NS.render()')['calls']
            pg.screenshot(path=os.path.join(OUT, f'cycle-{k}-{rec["to"]}-{mode}.png'))
        # look back at the portal mouth we just left (the hill over the bore on this side)
        E('''() => { const c = __NS.camera; c.position.set(-14, 9, -60); c.lookAt(0, 3, 250); c.updateMatrixWorld(); }''')
        E('() => __NS.render()'); pg.screenshot(path=os.path.join(OUT, f'cycle-{k}-{rec["to"]}-mouth.png'))
        E('() => __NS.setMode("seated")')
        log(json.dumps(rec)); res['portals'].append(rec)
    res['flips'] = E('() => __QA.flips')
    res['errors'], res['diags'] = errs[:8], diags[:8]
    b.close()
order = [(f['from'], f['to']) for f in res['flips']]
want = [('hokkaido', 'desert'), ('desert', 'tokyo4500'), ('tokyo4500', 'hokkaido')]
bl_ok = all((r['blends'][1] > 0.97) == (r['to'] == 'desert') and (r['blends'][0] > 0.97) == (r['to'] == 'tokyo4500') for r in res['portals'])
ok = order == want and all(f['tf'] > 0.98 for f in res['flips']) and all((r['lumaMaxJump'] or 0) <= 4 for r in res['portals']) and bl_ok and not res['errors'] and not res['diags']
res['ok'] = ok
json.dump(res, open(os.path.join(OUT, 'cycle.json'), 'w'), indent=1)
print('PASS' if ok else 'FAIL', json.dumps({'order': order, 'blendsOk': bl_ok, 'errors': res['errors'][:3], 'diags': res['diags'][:3]}))
