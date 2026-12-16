/**
 * DEV-ONLY standalone neon preview (never imported by the app; bundled by verify/agent-b/build-dev.mjs --preview).
 * A minimal snowy canyon (street, two façade walls, a train stand-in with lit windows) + NeonSystem on temporary
 * sockets + the real reflection system and bloom — so the tube shading, spill and reflections can be judged in
 * isolation. URL: ?view=street|blade|marquee|kinetic|ice|window|frames &tier=high|low &t=<time>
 */
import * as THREE from 'three';
import { BloomEffect, EffectComposer, EffectPass, NoiseEffect, RenderPass, ToneMappingEffect, ToneMappingMode, BlendFunction } from 'postprocessing';
import { U } from '../../core/uniforms';
import { installAerialChunks, hookAerial } from '../../shaders/aerial';
import { patchWorldMaterial } from '../../systems/patches';
import { patchWet, R, ReflectionSystem } from '../../systems/reflections';
import { NEON_BLOOM } from '../../systems/performance';
import { createWorldState, type QualityTier } from '../../types/world';
import type { BuildingSocket } from '../../types/tokyoLighting';
import { TokyoRegistry } from './registry';
import { NeonSystem } from './neonSystem';
import { NeonMount } from './neonMount';

const P = new URLSearchParams(location.search);
import { buildNeonAtlas } from './neonAtlas';
if (P.has('atlas')) {
  const a = buildNeonAtlas(Number(P.get('atlas')) === 1024 ? 1024 : 2048);
  const n = a.size, d = a.tex.image.data as Uint8Array;
  const c = document.createElement('canvas'); c.width = c.height = n;
  const g = c.getContext('2d')!; const img = g.createImageData(n, n);
  for (let i = 0; i < n * n; i++) {
    const r = d[i * 2], gg = d[i * 2 + 1];
    img.data[i * 4] = r < 128 ? 255 : Math.max(0, 255 - (r - 128) * 4); img.data[i * 4 + 1] = gg < 128 ? 160 : 0; img.data[i * 4 + 2] = 0; img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  document.body.style.margin = '0';
  c.style.width = '1280px';
  document.body.appendChild(c);
  document.title = 'ready';
  (window as unknown as { __nb: unknown }).__nb = { ms: 0, calls: 0, programs: [] };
  throw new Error('atlas only');
}
const tier = (P.get('tier') ?? 'high') as QualityTier;
installAerialChunks();
const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
document.body.style.margin = '0';
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
U.uSkyZenith.value.setRGB(0.010, 0.008, 0.026);
U.uSkyHorizon.value.setRGB(0.085, 0.05, 0.11);
U.uMoonColor.value.setRGB(0.02, 0.02, 0.03);
U.uFogDensity.value = 0.0009; U.uFogFull.value = 2800; U.uSkyScale.value = 1;
U.uBiome.value = 1; U.uWet.value = 1; U.uRain.value = 0;
scene.background = new THREE.Color().copy(U.uSkyHorizon.value).multiplyScalar(0.8);
scene.add(new THREE.HemisphereLight(new THREE.Color(0.32, 0.22, 0.5), new THREE.Color(0.08, 0.04, 0.06), 0.3));

const state = createWorldState(1729);
state.perf.tier = tier;
const D = 100000;
state.train.trackDistance = D;
state.time = Number(P.get('t') ?? 12.5);
U.uTime.value = state.time;

// street (default snow / slush / black-ice pattern of patchWet), façades, viaduct deck, train stand-in
const street = patchWet(patchWorldMaterial(new THREE.MeshStandardMaterial({ color: 0x2a2a30, roughness: 0.8 }), { spill: true }), { kind: 'street' });
const sm = new THREE.Mesh(new THREE.PlaneGeometry(200, 900, 100, 400).rotateX(-Math.PI / 2), street);
sm.position.set(0, -14, -300);
scene.add(sm);
const facade = patchWet(patchWorldMaterial(new THREE.MeshStandardMaterial({ color: 0x15141a, roughness: 0.35, metalness: 0.6 }), { spill: true, snowCap: 0.9 }), { kind: 'facade', roughness: 0.25 });
for (const sd of [-1, 1]) {
  for (let i = 0; i < 14; i++) {
    const h = 30 + ((i * 37) % 50), w = 40;
    const b = new THREE.Mesh(new THREE.BoxGeometry(30, h, w - 3), facade);
    b.position.set(sd * (18.2 + 15), -14 + h / 2, 60 - i * w);
    scene.add(b);
    // ledges that carry snow
    for (let y = 8; y < h; y += 9) {
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.35, w - 3), facade);
      l.position.set(sd * 18.4, -14 + y, 60 - i * w);
      scene.add(l);
    }
  }
}
const deck = new THREE.Mesh(new THREE.BoxGeometry(8, 1.2, 900), patchWorldMaterial(new THREE.MeshStandardMaterial({ color: 0x24242a, roughness: 0.6 }), { snowCap: 0.9 }));
deck.position.set(0, -0.9, -300);
scene.add(deck);
const trainMat = patchWet(patchWorldMaterial(new THREE.MeshPhysicalMaterial({ color: '#12352e', roughness: 0.42, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.12 }), { bend: false, pools: true }), { kind: 'panel', roughness: 0.16 });
const train = new THREE.Mesh(new THREE.BoxGeometry(2.94, 3.14, 68), trainMat);
train.position.set(0, 0.98 + 1.57, 0);
scene.add(train);
const winMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.6, 0.3).multiplyScalar(3) });
for (const s of [-1, 1]) for (let k = 0; k < 14; k++) { const w = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.9, 1.6), winMat); w.position.set(s * 1.48, 2.45, 30 - k * 4.6); scene.add(w); }

// temporary sockets: per 80 m block and side, 4 blades, a marquee, a telemetry strip; plazas & an arch
const sockets: BuildingSocket[] = [];
for (let k = -2; k < 10; k++) {
  const u0 = D + k * 80;
  for (const side of [-1, 1]) {
    const era = (['showa', 'heisei', 'kardashev'] as const)[(k * 7 + (side > 0 ? 1 : 0) * 5 + 30) % 3];
    const base = { nx: -side, ny: 0, nz: 0, buildingId: k * 2 + (side > 0 ? 1 : 0) + 100, archetype: 'zakkyo-pencil', era };
    for (let j = 0; j < 4; j++) sockets.push({ ...base, kind: 'facade', x: side * 18.2, y: -14 + 7 + ((k * 5 + j * 3) % 9), u: u0 + 14 + j * 16, width: 1.4, height: 4.5 + ((j + k) % 4) });
    sockets.push({ ...base, kind: 'facade', x: side * 18.2, y: -14 + 4.0, u: u0 + 48, width: 9, height: 2.2 });
    sockets.push({ ...base, kind: 'facade', x: side * 18.2, y: -14 + 24, u: u0 + 60, width: 12, height: 1.2, era: 'kardashev' });
    if ((k + (side > 0 ? 1 : 0)) % 3 === 0) sockets.push({ ...base, kind: 'plaza', x: side * 10, y: -14, u: u0 + 6, width: 10, height: 10, nx: 0, ny: 1 });
  }
  if (k % 3 === 1) sockets.push({ kind: 'arch', x: 0, y: -1.6, u: u0 + 30, nx: 0, ny: -1, nz: 0, width: 12, height: 4, buildingId: 900 + k, archetype: 'infrastructure', era: 'kardashev' });
}
TokyoRegistry.publish({ id: 'preview', uStart: D - 300, uEnd: D + 900, sockets, zones: [] });

R.uReflDebug.value = Number(P.get('dbg') ?? 0);
if (P.has('type')) NeonMount.forceType = Number(P.get('type'));
const tN = performance.now();
const neon = new NeonSystem(tier, 1729);
const neonMs = Math.round(performance.now() - tN);
scene.add(neon.root);

const VIEWS: Record<string, { pos: [number, number, number]; at: [number, number, number]; fov?: number }> = {
  street: { pos: [6, -12.5, 20], at: [-2, -8, -160] },
  blade: { pos: [12.5, -4, -21], at: [17.2, -4, -30] },
  blade2: { pos: [-12.5, -6, -40], at: [-17.2, -4, -46] },
  telemetry: { pos: [8, 8, -50], at: [18, 10, -60] },
  marquee: { pos: [10, -9.5, -40], at: [18, -10, -48] },
  marquee2: { pos: [-10, -9.5, -120], at: [-18, -10, -128] },
  kinetic: { pos: [2, -9, 0], at: [-10, -5, -30] },
  ice: { pos: [0, -12.6, 10], at: [6, -11, -120] },
  window: { pos: [1.4, 2.45, 0], at: [100, 12, -25], fov: 62 },
  frames: { pos: [0, -11, 20], at: [0, -6, -50] },
  frames2: { pos: [3, -9, -88], at: [0, -5.5, -110] },
  wide: { pos: [-30, 25, 60], at: [10, -8, -200] },
};
const view = VIEWS[P.get('view') ?? 'street'] ?? VIEWS.street;
const cam = new THREE.PerspectiveCamera(view.fov ?? 58, innerWidth / innerHeight, 0.3, 3000);
cam.position.set(...view.pos);
cam.lookAt(...view.at);
scene.add(cam);

const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: tier === 'high' ? 4 : 0 });
composer.addPass(new RenderPass(scene, cam));
const refl = new ReflectionSystem(tier);
refl.attach(composer, cam);
refl.setSize(innerWidth, innerHeight);
const grain = new NoiseEffect({ premultiply: true, blendFunction: BlendFunction.ADD });
grain.blendMode.opacity.value = 0.05;
const bloom = new BloomEffect({ mipmapBlur: true, levels: tier === 'high' ? 7 : 4, ...NEON_BLOOM, intensity: P.has('nobloom') ? 0 : NEON_BLOOM.intensity });
const fx = new EffectPass(cam, bloom, new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }), grain);
fx.dithering = true;
composer.addPass(fx);
renderer.toneMappingExposure = Number(P.get('exp') ?? 1.0);

function frame(dt: number) {
  state.dt = dt; state.time += dt; U.uTime.value = state.time;
  neon.update(state);
  const cands: { x: number; y: number; z: number; r: number; c: THREE.Color; k: number; s: number }[] = [];
  neon.collectLights(state, (x, y, z, r, c, k) => {
    const dx = x - cam.position.x, dy = y - cam.position.y, dz = z - cam.position.z;
    cands.push({ x, y, z, r, c: c.clone(), k, s: (dx * dx + dy * dy + dz * dz) / (k * r * r) });
  });
  cands.sort((a, b) => a.s - b.s);
  for (let i = 0; i < 12; i++) {
    const c = cands[i];
    if (!c) { U.uPool.value[i].set(0, -1000, 0, 0.001); U.uPoolCol.value[i].setRGB(0, 0, 0); continue; }
    U.uPool.value[i].set(c.x, c.y, c.z, c.r);
    U.uPoolCol.value[i].copy(c.c).multiplyScalar(c.k);
  }
  hookAerial(scene);
  renderer.info.reset();
  refl.preRender(state, cam);
  composer.render(dt);
  refl.postRender(cam);
}
renderer.info.autoReset = false;
const t0 = performance.now();
for (let i = 0; i < 4; i++) frame(1 / 60);
const programs = (renderer.info.programs ?? []).map((p) => {
  const dg = (p as unknown as { diagnostics?: { runnable: boolean; programLog: string; vertexShader: { log: string }; fragmentShader: { log: string } } }).diagnostics;
  return dg ? { ok: dg.runnable, log: (dg.programLog + dg.vertexShader.log + dg.fragmentShader.log).slice(0, 3000) } : null;
}).filter((x) => x && (!x.ok || x.log));
(window as unknown as { __nb: unknown }).__nb = { ms: Math.round(performance.now() - t0), neonMs, calls: renderer.info.render.calls, programs, frame };
document.title = 'ready';
