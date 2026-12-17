"""Journey / pacing QA (Tokyo 4500 + portal tunnels + journey drawer). Desktop 1280x720 high + mobile 390x844 low.
  a. boot ?test&biome=tokyo4500 -> biome tokyo4500, biomeBlend ~1; seated / wide / low exterior shots
  b. speed 0.25x then 2.0x: velocity ~= 19 m/s x speed after 600 frames, eased (no jump > 3 m/s per frame)
  c. loop mode: advance 10000 s + 1200 frames -> no biome change, no portal ahead. continuous: advance -> step through
     the portal (shots at entry, peak dark, swap, exit): exactly one flip, at tunnelFactor > 0.98, no luma spike across it
  d. real loop (no ?test): drawer via J and click, presets, mode, durations -> state + localStorage; drag with drawer open
  e. draw calls in Tokyo < 140, zero console errors / GLSL warnings
Needs the journey director wired into main (window.__NS.bus). Usage: NS_OUT=dist-xyz python3 verify/journey.py [desktop|mobile]
Writes verify/out/journey/report.json and prints PASS / FAIL."""
import functools, http.server, json, os, socketserver, sys, threading, time, traceback
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, os.environ.get('NS_OUT', 'dist'))
OUT = os.path.join(ROOT, 'verify', 'out', 'journey'); os.makedirs(OUT, exist_ok=True)
class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIST); h.log_message = lambda *a: None
srv = S(('127.0.0.1', 0), h); port = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()

IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
PROFILES = [
    ('desktop', {'viewport': {'width': 1280, 'height': 720}}, 'quality=high'),
    ('mobile', {'viewport': {'width': 390, 'height': 844}, 'device_scale_factor': 1, 'is_mobile': True, 'has_touch': True, 'user_agent': IPHONE}, 'quality=low'),
]
ONLY = sys.argv[1:] or [p[0] for p in PROFILES]
BASE_CRUISE, MAX_CALLS, LUMA_JUMP = 19.0, 140, 4.0

# in-page helpers: frame-by-frame stepping with flip / velocity / luma bookkeeping (one round-trip per phase)
QA_JS = r'''() => { window.__QA = {
  luma() { const src = __NS.renderer.domElement, c = this.c || (this.c = document.createElement('canvas'));
    c.width = 64; c.height = 36; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, 64, 36);
    const p = x.getImageData(0, 0, 64, 36).data; let s = 0;
    for (let i = 0; i < p.length; i += 4) s += 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2]; return s / (p.length / 4); },
  flips: [], frame: 0, inPortal: false,
  run(n, until, render) { const st = __NS.state, j = st.journey, o = { frames: 0, vJump: 0, v: [], luma: [], hit: false };
    let b = j.biome, v = st.train.velocity;
    for (let i = 0; i < n; i++) {
      __NS.step(1, 1 / 60); this.frame++; o.frames++;
      const dv = Math.abs(st.train.velocity - v); if (dv > o.vJump) o.vJump = dv; v = st.train.velocity;
      if (i % 30 === 0) o.v.push(+v.toFixed(2));
      if (j.portalProgress > 0) this.inPortal = true;
      if (j.biome !== b) { this.flips.push({ frame: this.frame, from: b, to: j.biome, tf: st.atmosphere.tunnelFactor, pp: j.portalProgress }); b = j.biome; }
      if (render) { __NS.render(); o.luma.push([this.frame, +this.luma().toFixed(2), +st.atmosphere.tunnelFactor.toFixed(3), j.biome]); }
      const tf = st.atmosphere.tunnelFactor;
      const hit = until === 'portal' ? j.portalProgress > 0 : until === 'dark' ? tf > 0.98 : until === 'pp' ? j.portalProgress >= 0.47
        : until === 'flip' ? this.flips.length > 0 : until === 'exit' ? (this.inPortal && j.portalProgress === 0 && tf < 0.3) : false;
      if (hit) { o.hit = true; break; }
    }
    o.vEnd = st.train.velocity; return o; },
  portalsAhead() { const d = __NS.state.train.trackDistance, js = __NS.journey && __NS.journey.schedule;
    const sch = (typeof js === 'function' ? js() : js) || __NS.schedule || [];
    return [...__NS.state.events, ...sch].filter((e) => e.kind === 'portal' && e.end > d).length + (Number.isFinite(__NS.state.journey.portalStart) ? 1 : 0); },
}; }'''

report, ok = {}, True
T0 = time.time()
def log(*a): print(f'[{time.time() - T0:6.1f}s]', *a, flush=True)

def attach(pg, errs, diags):
    pg.on('pageerror', lambda e: errs.append(str(e)))
    def onc(m):
        t = m.text
        if 'GPU stall due to ReadPixels' in t or 'performance' in t.lower() and 'ReadPixels' in t: return
        if m.type == 'error': errs.append(t)
        elif m.type == 'warning' and ('GLSL' in t or 'shader' in t.lower() or 'WebGL' in t): diags.append(t)
    pg.on('console', onc)

def run_test_mode(b, prof, opts, q, res):
    ctx = b.new_context(**opts); pg = ctx.new_page(); errs, diags = [], []
    attach(pg, errs, diags)
    pg.goto(f'http://127.0.0.1:{port}/?test&biome=tokyo4500&{q}')
    pg.wait_for_function('() => document.body.dataset.ready === "1"', timeout=240000)
    integrated = pg.evaluate('() => !!(window.__NS && __NS.bus && __NS.state.journey)')
    res['integrated'] = integrated
    if not integrated:
        res['error'] = 'journey director not integrated (window.__NS.bus missing)'; ctx.close(); return False
    pg.evaluate(QA_JS)
    E = lambda js: pg.evaluate(js)
    calls = {}
    def shot(name):
        E('() => __NS.render()'); pg.screenshot(path=os.path.join(OUT, f'{prof}-{name}.png'))
        calls[name] = E('() => __NS.state.perf.drawCalls'); return calls[name]
    # a. boot in Tokyo 4500
    E('() => __QA.run(180, "", false)')
    j = E('() => ({...__NS.state.journey})')
    res['a'] = {'biome': j['biome'], 'blend': round(j['biomeBlend'], 3)}
    E('() => __NS.setMode("seated")'); E('() => __QA.run(30, "", false)'); shot('a-tokyo-seated')
    E('() => __NS.setMode("wide")'); E('() => __QA.run(30, "", false)'); shot('a-tokyo-wide')
    E('() => __NS.setMode("orbit")'); E('() => __QA.run(5, "", false)')
    E('() => __NS.lookAt(16, 1.6, 26, -6, 7, -90)'); E('() => __QA.run(2, "", false)'); shot('a-tokyo-low-exterior')
    E('() => __NS.setMode("seated")'); E('() => __QA.run(10, "", false)')
    a_ok = j['biome'] == 'tokyo4500' and j['biomeBlend'] > 0.97
    log(prof, 'a done; b: speed')
    # b. speed easing
    # 15 s per change: the train is rate-limited to ≤ 3 m/s² (0.25× ↔ 2.0× is a 33 m/s swing)
    E('() => __NS.bus.emit("journey:speed", { trainSpeed: 0.25 })'); r1 = E('() => __QA.run(900, "", false)')
    E('() => __NS.bus.emit("journey:speed", { trainSpeed: 2.0 })'); r2 = E('() => __QA.run(900, "", false)')
    E('() => __NS.bus.emit("journey:speed", { trainSpeed: 1.0 })'); r3 = E('() => __QA.run(900, "", false)')
    res['b'] = {'v025': round(r1['vEnd'], 2), 'v2': round(r2['vEnd'], 2), 'v1': round(r3['vEnd'], 2), 'maxJump': round(max(r1['vJump'], r2['vJump'], r3['vJump']), 3),
                'trace025': r1['v'][::4], 'trace2': r2['v'][::4]}
    near = lambda v, t: abs(v - t) <= 0.15 * t + 0.3
    b_ok = near(r1['vEnd'], BASE_CRUISE * 0.25) and near(r2['vEnd'], BASE_CRUISE * 2.0) and res['b']['maxJump'] <= 3.0
    log(prof, 'c: loop mode')
    # c1. loop mode: no portal, no biome change
    E('() => __NS.bus.emit("journey:mode", { mode: "loop" })')
    b0 = E('() => __NS.state.journey.biome')
    E('() => __NS.bus.emit("journey:advance", { seconds: 10000 })'); E('() => __QA.run(1200, "", false)')
    loop = {'biomeBefore': b0, 'biomeAfter': E('() => __NS.state.journey.biome'), 'portalsAhead': E('() => __QA.portalsAhead()'), 'flips': E('() => __QA.flips.length')}
    res['c_loop'] = loop
    c1_ok = loop['biomeAfter'] == b0 and loop['portalsAhead'] == 0 and loop['flips'] == 0
    # c2. continuous: through the portal
    E('() => __NS.bus.emit("journey:mode", { mode: "continuous" })')
    E('() => { const j = __NS.state.journey; __NS.bus.emit("journey:advance", { seconds: Math.max(0, j.biomeDurationsSec[j.biome] - j.biomeElapsedSec - 5) }); }')
    E('() => __NS.bus.emit("journey:speed", { trainSpeed: 2.0 })')  # shorten the approach (still eased)
    ph = {}
    log(prof, 'c: approaching the portal')
    ph['toPortal'] = E('() => __QA.run(30000, "portal", false)')['frames']
    E('() => __NS.bus.emit("journey:speed", { trainSpeed: 1.0 })')
    shot('c-portal-entry')
    ph['toDark'] = E('() => __QA.run(20000, "dark", false)')['frames']
    shot('c-peak-dark')
    log(prof, 'c: peak dark; to the core')
    ph['toCore'] = E('() => __QA.run(20000, "pp", false)')['frames']
    # render + measure every frame only near the core (SwiftShader renders are slow): ≤ 480 frames, in chunks
    pre = {'luma': [], 'hit': False}
    log(prof, 'c: measuring luma across the swap')
    for _ in range(24):
        r = E('() => __QA.run(20, "flip", true)'); pre['luma'] += r['luma']
        if r['hit']: pre['hit'] = True; break
    shot('c-swap')
    post = E('() => __QA.run(40, "", true)')
    log(prof, 'c: swap done; to the exit')
    ph['toExit'] = E('() => __QA.run(30000, "exit", false)')['frames']
    E('() => __QA.run(120, "", false)'); shot('c-exit')
    flips = E('() => __QA.flips')
    lum = [x[1] for x in pre['luma'] + post['luma']]
    jumps = [abs(lum[i] - lum[i - 1]) for i in range(1, len(lum))]
    res['c_portal'] = {'phases': ph, 'flips': flips, 'lumaFrames': len(lum), 'lumaMax': max(lum) if lum else None,
                       'lumaMaxJump': round(max(jumps), 2) if jumps else None, 'lumaAroundSwap': (pre['luma'][-8:] + post['luma'][:8]),
                       'biomeEnd': E('() => __NS.state.journey.biome'), 'blendEnd': round(E('() => __NS.state.journey.biomeBlend'), 3)}
    c2_ok = (len(flips) == 1 and flips[0]['tf'] > 0.98 and flips[0]['from'] == b0 and flips[0]['to'] != b0 and pre['hit']
             and jumps != [] and max(jumps) <= LUMA_JUMP and abs(res['c_portal']['blendEnd'] - (1 if flips and flips[0]['to'] == 'tokyo4500' else 0)) < 0.03)
    # e. draw calls (Tokyo shots) + console hygiene
    tokyo_calls = max(v for k, v in calls.items() if k.startswith('a-'))
    res['calls'] = calls
    res['errors'], res['diags'] = errs[:6], diags[:6]
    e_ok = tokyo_calls < MAX_CALLS and not errs and not diags
    res['ok'] = {'a': a_ok, 'b': b_ok, 'c_loop': c1_ok, 'c_portal': c2_ok, 'e': e_ok}
    ctx.close()
    return all(res['ok'].values())

def run_hud(b, prof, opts, q, res):
    ctx = b.new_context(**opts); pg = ctx.new_page(); errs, diags = [], []
    attach(pg, errs, diags)
    pg.goto(f'http://127.0.0.1:{port}/?{q}')
    pg.wait_for_function('() => window.__NS && __NS.state.time > 0.5', timeout=240000)
    E = lambda js: pg.evaluate(js)
    log(prof, 'd: HUD on the real loop')
    d = {'hasDrawer': E('() => !!document.querySelector(".ns-jr") && !!document.querySelector(".ns-jr-btn")')}
    if not d['hasDrawer']:
        res['d'] = d; res['d']['error'] = 'JourneyHud not constructed in main'; ctx.close(); return False
    is_open = lambda: E('() => !document.querySelector(".ns-jr").classList.contains("ns-hidden")')
    d['collapsedByDefault'] = not is_open()
    pg.keyboard.press('j'); pg.wait_for_timeout(500); d['openByJ'] = is_open()
    pg.keyboard.press('j'); pg.wait_for_timeout(500); d['closedByJ'] = not is_open()
    pg.click('.ns-jr-btn', no_wait_after=True); pg.wait_for_timeout(600); d['openByClick'] = is_open()
    j = lambda k: E(f'() => __NS.state.journey.{k}')
    prefs = lambda: json.loads(E("() => localStorage.getItem('ns.journey.v1') || 'null'") or 'null')
    pg.click('[data-speed="0.25"]', no_wait_after=True); pg.wait_for_timeout(300); d['preset025'] = [j('trainSpeed'), (prefs() or {}).get('trainSpeed')]
    pg.click('[data-speed="2"]', no_wait_after=True); pg.wait_for_timeout(300); d['preset2'] = [j('trainSpeed'), (prefs() or {}).get('trainSpeed')]
    pg.click('.ns-jr-pause', no_wait_after=True); pg.wait_for_timeout(300); d['paused'] = j('trainSpeed')
    pg.keyboard.press('p'); pg.wait_for_timeout(300); d['resumed'] = j('trainSpeed')
    pg.keyboard.press('['); pg.wait_for_timeout(300); d['bracket'] = j('trainSpeed')
    pg.click('[data-mode="loop"]', no_wait_after=True); pg.wait_for_timeout(300); d['modeLoop'] = [j('journeyMode'), (prefs() or {}).get('journeyMode')]
    pg.select_option('select[data-dur="tokyo4500"]', '900'); pg.wait_for_timeout(300)
    d['durTokyo'] = [j('biomeDurationsSec.tokyo4500'), ((prefs() or {}).get('biomeDurationsSec') or {}).get('tokyo4500')]
    pg.click('[data-mode="continuous"]', no_wait_after=True); pg.wait_for_timeout(300)
    E('() => __NS.setAuto && __NS.setAuto(true)'); pg.wait_for_timeout(300)
    auto0 = E('() => __NS.state.camera.autoCinematic')
    box = pg.query_selector('#app canvas').bounding_box()
    cx, cy = box['x'] + box['width'] * 0.3, box['y'] + box['height'] * 0.4
    pg.mouse.move(cx, cy); pg.mouse.down(); pg.mouse.move(cx + 120, cy + 25, steps=8); pg.mouse.up(); pg.wait_for_timeout(500)
    d['dragWithDrawer'] = [auto0, E('() => __NS.state.camera.autoCinematic')]
    pg.wait_for_timeout(800)
    pg.screenshot(path=os.path.join(OUT, f'{prof}-d-drawer-open.png'))
    d['errors'] = errs[:6]
    good = (d['collapsedByDefault'] and d['openByJ'] and d['closedByJ'] and d['openByClick'] and d['preset025'] == [0.25, 0.25]
            and d['preset2'] == [2, 2] and d['paused'] == 0 and d['resumed'] == 2 and abs(d['bracket'] - 1.75) < 1e-6
            and d['modeLoop'] == ['loop', 'loop'] and d['durTokyo'] == [900, 900] and d['dragWithDrawer'] == [True, False] and not errs)
    d['pass'] = good
    res['d'] = d
    ctx.close()
    return good

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=__import__('os').environ.get('CHROME', '/usr/bin/google-chrome'), args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'])
    for prof, opts, q in PROFILES:
        if prof not in ONLY: continue
        res = {}
        for fn in ((run_hud,) if os.environ.get("HUD_ONLY") else (run_test_mode, run_hud)):
            try:
                good = fn(b, prof, opts, q, res)
            except Exception as ex:
                good = False; res.setdefault('exceptions', []).append(f'{fn.__name__}: {ex!r}'[:600]); traceback.print_exc()
            ok = ok and good
        report[prof] = res
        print(prof, json.dumps(res, indent=1, default=str), flush=True)
    b.close()
srv.shutdown()
json.dump(report, open(os.path.join(OUT, 'report.json'), 'w'), indent=1, default=str)
print('JOURNEY PASS' if ok else 'JOURNEY FAIL')
sys.exit(0 if ok else 1)
