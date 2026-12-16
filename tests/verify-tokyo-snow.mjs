#!/usr/bin/env node
// Tokyo 4500 snow QA: unified Hokkaido → Tokyo snowfall, neon-lit flakes, steam, cabin glass, budgets, portal.
//
// usage: NS_OUT=dist-c node tests/verify-tokyo-snow.mjs [--only desktop,mobile,portal] [--out verify/out/tokyo-snow]
//                                                          [--no-fake-neon]
// Serves $NS_OUT (default dist) and drives Chrome (SwiftShader) through window.__NS. Writes report.json + PNGs and
// prints PASS / FAIL (exit code 0 / 1).
// If no neon zones are live yet (B's NeonSystem not wired), a fixed set of preview zones is written into
// __NS.uniforms.uNeonPos / uNeonCol so the tinting can be judged; the report says which source was used.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ARGS, CHROME, boot, diagnostics, loadPlaywright, serve } from './lib/harness.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const ONLY = (opt('--only', 'desktop,mobile,portal')).split(',');
const OUT = resolve(opt('--out', 'verify/out/tokyo-snow'));
const FAKE_NEON = !args.includes('--no-fake-neon');
const DIST = process.env.NS_OUT || 'dist';
const MOBILE_BUDGET = 140;
mkdirSync(OUT, { recursive: true });

const log = (...a) => console.log(...a);

/** Page-side helpers (installed once per page). */
function installQA() {
  const NS = window.__NS;
  const U = NS.uniforms;
  const snow = [];
  NS.scene.traverse((o) => { if (o.material && o.material.uniforms && o.material.uniforms.uDriftL) snow.push(o); });
  const steam = NS.scene.getObjectByName('tokyo-steam');
  // preview zones (train-local straight space: x right, y up, z = d − u, so ahead is −z)
  const PREVIEW = [
    [7.0, 2.6, -2.0, 11, [1.0, 0.1, 0.55], 3.2],    // magenta blade sign right beside our window
    [-9.0, 4.0, -18, 16, [0.1, 0.8, 1.0], 3.0],     // cyan marquee left
    [10.0, 6.0, -34, 20, [1.0, 0.55, 0.12], 3.5],   // amber lantern stack
    [14.0, -9.5, 6.0, 18, [1.0, 0.3, 0.1], 2.6],    // viaduct lamp under the deck
    [-14, -10, -60, 22, [0.2, 0.5, 1.0], 3.0],      // street-level cyan
    [26, 30, -120, 60, [0.45, 0.25, 1.0], 8.0],     // Cherenkov spire halo
    [-6.5, 1.5, 20, 10, [0.9, 0.2, 0.9], 2.5],      // behind, left
    [9, -2, 28, 12, [0.1, 1.0, 0.6], 2.2],          // behind, right
  ];
  // The rendered camera is not exposed by __NS: the last renderer.render() with the world scene in a frame is the
  // main view (cabin mirror / planar reflector come before it, post passes use their own scenes).
  let mainCam = null;
  const r0 = NS.renderer.render.bind(NS.renderer);
  NS.renderer.render = (sc, cam) => { if (sc === NS.scene && cam.isPerspectiveCamera) mainCam = cam; return r0(sc, cam); };
  window.__QA = {
    fake: false,
    mainCam: () => mainCam,
    /** Free camera that bypasses the rig's ground clamp (Hokkaido terrain height): used for street-level shots. */
    place(p, t) {
      const cam = mainCam;
      cam.position.set(p[0], p[1], p[2]);
      cam.up.set(0, 1, 0);
      cam.lookAt(t[0], t[1], t[2]);
      cam.updateMatrixWorld();
      for (const m of snow) if (m.material.uniforms.uVolume.value.x <= 16) m.material.uniforms.uCenter.value.set(p[0], p[1], p[2]);
    },
    neonLive() { return U.uNeonCol.value.reduce((s, c) => s + c.r + c.g + c.b, 0); },
    injectNeon() {
      PREVIEW.forEach(([x, y, z, r, c, k], i) => {
        U.uNeonPos.value[i].set(x, y, z, r);
        U.uNeonCol.value[i].setRGB(c[0] * k, c[1] * k, c[2] * k);
      });
    },
    step(n) { NS.step(n, 1 / 60); if (this.fake && U.uBiome.value > 0.01) this.injectNeon(); },
    snow() { return snow.map((m) => ({ visible: m.visible, count: m.geometry.instanceCount })); },
    steam() {
      if (!steam) return null;
      return { visible: steam.visible, vents: steam.material.uniforms.uVent.value.map((v) => [v.x, v.y, v.z, v.w]) };
    },
    zones() { return U.uNeonPos.value.map((p, i) => ({ p: [p.x, p.y, p.z, p.w], c: [U.uNeonCol.value[i].r, U.uNeonCol.value[i].g, U.uNeonCol.value[i].b] })); },
    sample() {
      const s = NS.state;
      return {
        biome: s.journey.biome, blend: +s.journey.biomeBlend.toFixed(3), tunnel: +s.atmosphere.tunnelFactor.toFixed(3),
        portal: +(s.journey.portalProgress ?? 0).toFixed(3), snowfall: +s.atmosphere.snowfallEffective.toFixed(3),
        fog: +s.atmosphere.fogDensity.toFixed(5), rain: U.uRain.value, d: Math.round(s.train.trackDistance),
        snow: this.snow(),
      };
    },
  };
}

async function shot(page, name, profile, setup, results) {
  const t0 = Date.now();
  // setups are function sources: call them (a bare string would only be evaluated as an expression)
  await page.evaluate(`(${setup})()`);
  const r = await page.evaluate(() => {
    const out = __NS.render();
    const s = __NS.state;
    return {
      ...out, drawCalls: s.perf.drawCalls, snowfall: s.atmosphere.snowfallEffective, rain: __NS.uniforms.uRain.value,
      biome: s.journey.biome, mode: s.camera.mode, snow: __QA.snow(), steamVisible: __QA.steam()?.visible ?? null,
      neon: __QA.neonLive(),
    };
  });
  const file = join(OUT, `${profile}-${name}.png`);
  await page.screenshot({ path: file });
  r.name = name; r.screenshot = file; r.renderS = (Date.now() - t0) / 1000;
  results.push(r);
  log(`  [${profile}] ${name.padEnd(18)} calls=${String(r.drawCalls).padStart(4)} tris=${String(r.triangles).padStart(8)} snow=${r.snowfall.toFixed(2)} rain=${r.rain} neon=${r.neon.toFixed(1)} ${r.renderS.toFixed(1)}s`);
  return r;
}

const mode = (m, n = 30) => `() => { __NS.setMode('${m}'); __QA.step(${n}); }`;
const look = (m, p, t, n = 20) => `() => { __NS.setMode('${m}'); __QA.step(${n}); __NS.lookAt(${p.join(',')}, ${t.join(',')}); __QA.step(1); __NS.lookAt(${p.join(',')}, ${t.join(',')}); }`;

/** Camera beside the brightest neon zone (flakes drifting between the lens and the tube). */
const NEAR_SIGN = `() => {
  __NS.setMode('wide'); __QA.step(10);
  const z = __QA.zones().filter(q => q.p[1] > -13 && Math.abs(q.p[2]) < 80 && q.p[3] > 1)
    .sort((a, b) => (b.c[0] + b.c[1] + b.c[2]) / (1 + Math.hypot(b.p[0], b.p[2]) * 0.05) - (a.c[0] + a.c[1] + a.c[2]) / (1 + Math.hypot(a.p[0], a.p[2]) * 0.05))[0];
  const p = z ? z.p : [7, 2.6, -2];
  const dx = -p[0], dz = 24 - p[2], l = Math.hypot(dx, dz) || 1;
  const k = Math.min(9, 0.8 * (z ? z.p[3] : 10));
  const cam = [p[0] + dx / l * k, Math.max(-12.5, p[1] - 0.6), p[2] + dz / l * k];
  __NS.lookAt(cam[0], cam[1], cam[2], p[0], p[1], p[2]); __QA.step(1); __NS.lookAt(cam[0], cam[1], cam[2], p[0], p[1], p[2]);
}`;

/** Street level (y ≈ −12.5) looking at the strongest steam vent ahead. */
const STEAM = `() => {
  __NS.setMode('wide'); __QA.step(10);
  const st = __QA.steam();
  const v = st && st.vents.filter(v => v[3] > 0.3 && v[3] < 1.5 && Math.abs(v[0]) < 16 && v[2] < -25 && v[2] > -220).sort((a, b) => b[2] - a[2])[0];
  const p = v || [10, -14, -60];
  const side = p[0] >= 0 ? -1 : 1;
  const cam = [p[0] + side * 4, -12.5, p[2] + 24];
  __QA.place(cam, [p[0], p[1] + 4, p[2]]);
}`;

async function tokyoProfile(browser, base, profile, query) {
  log(`\n== ${profile} (${query})`);
  const { ctx, page, logs, bootS } = await boot(browser, base, profile, query);
  await page.evaluate(installQA);
  await page.evaluate(() => __QA.step(240));
  const live = await page.evaluate(() => __QA.neonLive());
  const fake = FAKE_NEON && live < 1e-4;
  if (fake) await page.evaluate(() => { __QA.fake = true; __QA.injectNeon(); });
  const info = await page.evaluate(() => ({ tier: __NS.state.perf.tier, mobile: __NS.state.perf.isMobile, dpr: __NS.state.perf.dpr }));
  log(`  tier=${info.tier} dpr=${info.dpr} neon=${fake ? 'preview (injected)' : 'live'} boot=${bootS.toFixed(1)}s`);
  const results = [];
  const full = profile === 'desktop';
  await shot(page, 'window', profile, mode('window', 40), results);
  await shot(page, 'seated', profile, mode('seated'), results);
  await shot(page, 'tracking', profile, mode('tracking'), results);
  await shot(page, 'wide', profile, mode('wide'), results);
  if (full) await shot(page, 'rear', profile, mode('rear'), results);
  await shot(page, 'street-low', profile, `() => { __NS.setMode('wide'); __QA.step(20); __QA.place([9, -12.5, 10], [-4, -7, -80]); }`, results);
  await shot(page, 'steam', profile, STEAM, results);
  await shot(page, 'flakes-sign', profile, NEAR_SIGN, results);
  const jumped = await page.evaluate(() => __NS.jumpTo('canyon', 200));
  if (jumped >= 0) {
    await page.evaluate(() => __QA.step(90));
    await shot(page, 'canyon-wide', profile, mode('wide'), results);
    if (full) await shot(page, 'canyon-window', profile, mode('window'), results);
  } else log('  (no canyon in the schedule window)');
  const diag = await diagnostics(page, logs);
  await ctx.close();
  const fails = [];
  if (diag.errors.length) fails.push(`${diag.errors.length} console errors`);
  if (diag.shaderWarnings.length) fails.push(`${diag.shaderWarnings.length} shader warnings`);
  if (diag.programs.length) fails.push(`${diag.programs.length} program diagnostics`);
  if (diag.glError) fails.push(`gl error ${diag.glError}`);
  for (const r of results) {
    if (r.rain !== 0) fails.push(`${r.name}: uRain=${r.rain}`);
    if (!(r.snowfall > 0)) fails.push(`${r.name}: snowfallEffective=${r.snowfall}`);
    if (r.biome !== 'tokyo4500') fails.push(`${r.name}: biome=${r.biome}`);
    if (!r.snow.some((l) => l.visible && l.count > 0)) fails.push(`${r.name}: no visible snow layer`);
    if (profile === 'mobile' && !(r.drawCalls < MOBILE_BUDGET)) fails.push(`${r.name}: ${r.drawCalls} draw calls ≥ ${MOBILE_BUDGET}`);
  }
  return { profile, query, info, neon: fake ? 'preview' : 'live', bootS, results, ...diag, jumpedCanyon: jumped >= 0, fails };
}

async function portal(browser, base) {
  log('\n== portal Hokkaido → Tokyo (desktop, quality=high)');
  const { ctx, page, logs } = await boot(browser, base, 'desktop', 'quality=high');
  await page.evaluate(installQA);
  await page.evaluate(() => { __QA.step(120); __NS.setMode('tracking'); __QA.step(20); });
  const results = [];
  await shot(page, 'hk-before', 'portal', '() => __QA.step(1)', results);
  await page.evaluate(() => { __NS.journey.advance(1000); __QA.step(60); });
  const samples = [];
  let flips = 0, flipSample = null, prev = await page.evaluate(() => __QA.sample()), after = -1, shots = 0;
  samples.push(prev);
  for (let i = 0; i < 400; i++) {
    const s = await page.evaluate(() => { __QA.step(15); return __QA.sample(); });
    samples.push(s);
    if (s.biome !== prev.biome) { flips++; flipSample = { ...s, tunnelBefore: prev.tunnel }; after = 0; }
    if (shots === 0 && s.tunnel > 0.9 && s.biome === 'hokkaido') { shots++; await shot(page, 'in-bore', 'portal', '() => __QA.step(1)', results); }
    if (after >= 0 && ++after === 40) break; // ~10 s past the swap
    prev = s;
  }
  if (FAKE_NEON && (await page.evaluate(() => __QA.neonLive())) < 1e-4) await page.evaluate(() => { __QA.fake = true; __QA.injectNeon(); });
  await shot(page, 'tk-after', 'portal', '() => __QA.step(240)', results);
  await shot(page, 'tk-after-window', 'portal', mode('window', 30), results);
  const diag = await diagnostics(page, logs);
  await ctx.close();
  const fails = [];
  if (flips !== 1) fails.push(`biome flipped ${flips} times`);
  if (flipSample && !(flipSample.tunnel > 0.98 && flipSample.tunnelBefore > 0.98)) fails.push(`swap with tunnelFactor ${flipSample.tunnelBefore}/${flipSample.tunnel}`);
  if (flipSample && flipSample.biome !== 'tokyo4500') fails.push(`flipped to ${flipSample.biome}`);
  const gaps = samples.filter((s) => !(s.snowfall > 0) || !s.snow.some((l) => l.visible && l.count > 0));
  if (gaps.length) fails.push(`snow layer gap in ${gaps.length} samples`);
  if (samples.some((s) => s.rain !== 0)) fails.push('uRain non-zero during the transition');
  if (diag.errors.length || diag.programs.length || diag.shaderWarnings.length || diag.glError) fails.push('console / shader diagnostics');
  const minSnow = Math.min(...samples.map((s) => s.snowfall));
  const worldCounts = samples.map((s) => s.snow[0]?.count ?? 0);
  log(`  flips=${flips} at ${JSON.stringify(flipSample)} minSnowfall=${minSnow} worldFlakes=${Math.min(...worldCounts)}..${Math.max(...worldCounts)}`);
  return { profile: 'portal', flips, flipSample, minSnowfall: minSnow, samples, results, ...diag, fails };
}

const t0 = Date.now();
const { chromium } = loadPlaywright();
const srv = await serve(DIST);
const browser = await chromium.launch({ executablePath: CHROME, args: ARGS, headless: true });
const report = { dist: DIST, startedAt: new Date().toISOString(), runs: [] };
try {
  if (ONLY.includes('desktop')) report.runs.push(await tokyoProfile(browser, srv.url, 'desktop', 'biome=tokyo4500&quality=high'));
  if (ONLY.includes('mobile')) report.runs.push(await tokyoProfile(browser, srv.url, 'mobile', 'biome=tokyo4500&quality=low'));
  if (ONLY.includes('portal')) report.runs.push(await portal(browser, srv.url));
} catch (e) {
  report.runs.push({ profile: 'harness', fails: [`exception: ${e && e.stack ? e.stack : e}`] });
} finally {
  await browser.close();
  srv.close();
}
report.seconds = Math.round((Date.now() - t0) / 1000);
const fails = report.runs.flatMap((r) => (r.fails || []).map((f) => `${r.profile}: ${f}`));
report.pass = fails.length === 0;
writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
log('');
for (const r of report.runs) {
  if (r.results) log(`${r.profile}: shots=${r.results.length} maxCalls=${Math.max(...r.results.map((x) => x.drawCalls))} errors=${r.errors?.length ?? '?'} shaderDiag=${r.programs?.length ?? '?'}`);
  for (const e of (r.errors || []).slice(0, 6)) log('   ', e.type, e.text.slice(0, 300));
  for (const d of (r.programs || []).slice(0, 4)) log('    DIAG', d.name, d.log.slice(0, 400));
}
for (const f of fails) log('  FAIL', f);
log(`${report.pass ? 'PASS' : 'FAIL'}  (${report.seconds}s, report: ${join(OUT, 'report.json')})`);
process.exit(report.pass ? 0 : 1);
