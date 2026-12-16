import * as THREE from 'three';
import { BloomEffect, EffectComposer, EffectPass, RenderPass, ToneMappingEffect, ToneMappingMode } from 'postprocessing';
import { Tokyo4500World } from '../worlds/tokyo4500';
import { FOG_FULL } from '../worlds/tokyo/common';
import { U } from '../core/uniforms';
import { setSchedule, integrateBend, bendAt } from '../core/track';
import { installAerialChunks, hookAerial } from '../shaders/aerial';
import { buildTunnel } from '../systems/features';
import { makeGraniteMaterial } from '../systems/granite';
import { patchWorldMaterial } from '../systems/patches';
import { createWorldState, type QualityTier, type WorldEvent, type WorldEventKind } from '../types/world';

/**
 * Throwaway dev preview of Tokyo 4500 (bundled by scripts/build-tokyo.mjs into dist-tk/).
 * URL: ?view=street|wide|window|horizon|portal|canyon...&d=<track distance>&tier=high|medium|low&t=<time>
 */
const P = new URLSearchParams(location.search);
const tier = (P.get('tier') ?? 'high') as QualityTier;
installAerialChunks();

const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.NoToneMapping;
renderer.toneMappingExposure = Number(P.get('exp') ?? 1.2);
document.body.style.margin = '0';
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
U.uSkyZenith.value.setRGB(0.010, 0.008, 0.026);
U.uSkyHorizon.value.setRGB(0.085, 0.05, 0.11);
U.uMoonColor.value.setRGB(0.02, 0.02, 0.03);
U.uFogDensity.value = Number(P.get('fog') ?? 0.00065);
U.uFogFull.value = FOG_FULL[tier];
U.uSkyScale.value = 1;
U.uBiome.value = 1; U.uRain.value = 1; U.uWet.value = 1;
scene.background = new THREE.Color().copy(U.uSkyHorizon.value).multiplyScalar(0.8);
scene.add(new THREE.HemisphereLight(new THREE.Color(0.32, 0.22, 0.5), new THREE.Color(0.08, 0.04, 0.06), 0.35));

const L = (k: WorldEventKind, n: number): [WorldEventKind, number] => [k, n];
const plan = [L('forest', 600), L('portal', 1250), L('avenue', 700), L('canyon', 900), L('shuto', 600), L('canal', 700),
  L('arcology', 900), L('bay', 900), L('canyon', 800), L('portal', 1250), L('forest', 800)];
const sched: WorldEvent[] = [];
let u = -600;
plan.forEach(([kind, len], i) => { sched.push({ kind, start: u, end: u + len, seed: 9001 + i * 7919 }); u += len; });
setSchedule(sched);
const ev = (k: WorldEventKind, nth = 0) => sched.filter((e) => e.kind === k)[nth];

const VIEWS: Record<string, { d: number; pos: [number, number, number]; at: [number, number, number]; fov?: number }> = {
  street: { d: ev('canyon').start + 250, pos: [9, -12.3, 0], at: [5, -4, -160] },
  wide: { d: ev('canyon').start + 100, pos: [-70, 55, 140], at: [0, 0, -420] },
  window: { d: ev('canyon').start + 300, pos: [1.4, 2.45, 0], at: [100, 12, -25], fov: 62 },
  windowSpec: { d: ev('canyon').start + 420, pos: [1.4, 1.6, 0], at: [100, 6, -10], fov: 62 },
  windowL: { d: ev('avenue').start + 300, pos: [-1.4, 2.45, 0], at: [-100, 12, -25], fov: 62 },
  horizon: { d: ev('bay').start + 300, pos: [2, 8, 0], at: [1500, 500, -1400], fov: 55 },
  bay: { d: ev('bay').start + 200, pos: [6, 3, 30], at: [600, 60, -600], fov: 60 },
  portal: { d: ev('portal').end + 30, pos: [2, 9, -170], at: [0, 22, 40] },
  portalHigh: { d: ev('portal').end + 30, pos: [-60, 60, -330], at: [0, 40, 60] },
  portalIn: { d: ev('portal', 1).start - 260, pos: [0, 9, 20], at: [0, 20, -300] },
  shuto: { d: ev('shuto').start + 150, pos: [-3, 7, -36], at: [0, 6, -400] },
  shutoStreet: { d: ev('shuto').start + 200, pos: [14, -12, 0], at: [0, 4, -200] },
  canal: { d: ev('canal').start + 250, pos: [-12, -9, 20], at: [0, -12, -250] },
  arcology: { d: (ev('arcology').start + ev('arcology').end) / 2 - 330, pos: [-3, 7, -36], at: [0, 70, -330] },
  avenue: { d: ev('avenue').start + 300, pos: [-30, 30, 60], at: [0, 0, -300] },
  aerial: { d: ev('canyon').start + 300, pos: [-400, 350, 400], at: [0, 0, -700], fov: 55 },
  front: { d: ev('canyon').start + 300, pos: [0, 5.5, -30], at: [0, 2, -300] },
};
const view = VIEWS[P.get('view') ?? 'wide'] ?? VIEWS.wide;
const d = Number(P.get('d') ?? view.d);

const state = createWorldState(1729);
state.perf.tier = tier;
state.train.trackDistance = d;
state.time = Number(P.get('t') ?? 12.5);
U.uTime.value = state.time;
integrateBend(d);

const tokyo = new Tokyo4500World(scene, tier, 1729);
scene.add(tokyo.root);
tokyo.visible = true;

// placeholder train, rails & sleepers (bent like the world)
const trainMat = patchWorldMaterial(new THREE.MeshStandardMaterial({ color: 0x1a1d24, metalness: 0.6, roughness: 0.35, emissive: 0x000000 }), { bend: false });
const train = new THREE.Mesh(new THREE.BoxGeometry(2.94, 3.14, 68), trainMat);
train.position.set(0, 0.98 + 1.57, 0);
scene.add(train);
const winMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.6, 0.3).multiplyScalar(1.5) });
for (const s of [-1, 1]) { const w = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.9, 66), winMat); w.position.set(s * 1.48, 2.45, 0); scene.add(w); }
const railMat = patchWorldMaterial(new THREE.MeshStandardMaterial({ color: 0x55585e, metalness: 0.8, roughness: 0.35 }), {});
for (const x of [-0.7175, 0.7175]) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.15, 600, 1, 1, 120), railMat); r.position.set(x, -0.075, -200); scene.add(r); }
const slMat = patchWorldMaterial(new THREE.MeshStandardMaterial({ color: 0x3a3836, roughness: 0.9 }), {});
const sl = new THREE.InstancedMesh(new THREE.BoxGeometry(2.5, 0.14, 0.24), slMat, 900);
const mm = new THREE.Matrix4();
for (let i = 0; i < 900; i++) { mm.makeTranslation(0, -0.235, 90 - i * 0.65 + (d % 0.65)); sl.setMatrixAt(i, mm); }
scene.add(sl);
// the granite portal tunnels
for (const e of sched.filter((x) => x.kind === 'portal')) {
  const t = buildTunnel(e.end - e.start, makeGraniteMaterial(tier), new THREE.MeshBasicMaterial());
  t.group.position.z = d - e.start;
  scene.add(t.group);
}

// ?run=<from>: drive the world from <from> to d in 2 m steps (exercises recycling, rebases, schedule edits)
let upAvg = 0, upMax = 0, steps = 0;
if (P.has('run')) {
  for (let x = Number(P.get('run')); x < d; x += 2) {
    state.train.trackDistance = x; state.time += 0.1; integrateBend(x);
    const t1 = performance.now();
    tokyo.update(state, sched);
    const dt = performance.now() - t1;
    upAvg += dt; upMax = Math.max(upMax, dt); steps++;
  }
  upAvg /= Math.max(1, steps);
  state.train.trackDistance = d; integrateBend(d); state.time = Number(P.get('t') ?? 12.5);
}
tokyo.update(state, sched);
// light pools: pick the 12 best like the environment does
const cands: { x: number; y: number; z: number; r: number; c: THREE.Color; k: number; s: number }[] = [];
tokyo.collectLights(state, (x, y, z, r, c, k) => cands.push({ x, y, z, r, c, k, s: (x * x + y * y + z * z) / (k * r * r) }));
cands.sort((a, b) => a.s - b.s);
for (let i = 0; i < 12; i++) {
  const c = cands[i];
  if (!c) { U.uPool.value[i].set(0, -1000, 0, 0.001); U.uPoolCol.value[i].setRGB(0, 0, 0); continue; }
  U.uPool.value[i].set(c.x, c.y, c.z, c.r);
  U.uPoolCol.value[i].copy(c.c).multiplyScalar(c.k);
}

const cam = new THREE.PerspectiveCamera(view.fov ?? 58, innerWidth / innerHeight, 0.3, FOG_FULL[tier] / 0.85 * 1.03);
// exterior cameras follow the bend like the real camera system
const b = new THREE.Vector4();
const bp = (p: [number, number, number]) => { bendAt(p[2], b); return new THREE.Vector3(p[0] + b.x, p[1] + b.y, p[2]); };
cam.position.copy(bp(view.pos));
cam.lookAt(bp(view.at));

hookAerial(scene);
const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
composer.addPass(new RenderPass(scene, cam));
const bloomFx = new BloomEffect({ mipmapBlur: true, levels: 7, luminanceThreshold: 1.0, luminanceSmoothing: 0.35, intensity: P.has('nobloom') ? 0 : 1.15, radius: 0.72 });
composer.addPass(new EffectPass(cam, bloomFx, new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC })));

// count the Tokyo-only cost with a plain render, then the final image
renderer.info.autoReset = false;
const t0 = performance.now();
renderer.info.reset();
renderer.render(scene, cam);
const calls = renderer.info.render.calls, tris = renderer.info.render.triangles;
renderer.info.reset();
composer.render();
let tkTris = 0, tkCalls = 0;
tokyo.root.traverse((o) => {
  const m = o as THREE.Mesh;
  if (!m.isMesh || !o.visible) return;
  tkCalls++;
  const g = m.geometry; const n = g.index ? g.index.count / 3 : g.getAttribute('position').count / 3;
  tkTris += (m as THREE.InstancedMesh).isInstancedMesh ? n * (m as THREE.InstancedMesh).count : n;
});
const programs = (renderer.info.programs ?? []).map((p) => {
  const dg = (p as unknown as { diagnostics?: { runnable: boolean; programLog: string; vertexShader: { log: string }; fragmentShader: { log: string } } }).diagnostics;
  return dg ? { ok: dg.runnable, log: (dg.programLog + dg.vertexShader.log + dg.fragmentShader.log).slice(0, 2000) } : null;
}).filter((x) => x && (!x.ok || x.log));
(window as unknown as { __tk: unknown }).__tk = {
  d, calls, tris, tkCalls, tkTris: Math.round(tkTris), ms: Math.round(performance.now() - t0), programs, glError: renderer.getContext().getError(),
  lights: cands.length, upAvg: +upAvg.toFixed(3), upMax: +upMax.toFixed(2), steps,
};
document.title = 'ready';
