/**
 * DEV-ONLY sign contact sheet (never imported by the app; bundled by verify/signs/build-preview.mjs).
 * URL: ?mode=sheet|atlas|street|far &tier=high|low &t=<s> &only=<id,id> &exp=<exposure> &nobloom
 * Renders every design of the library through the real SignRenderer (instanced, bloom + ACES), labels each cell.
 */
import * as THREE from 'three';
import { BloomEffect, EffectComposer, EffectPass, RenderPass, ToneMappingEffect, ToneMappingMode } from 'postprocessing';
import { U } from '../../../core/uniforms';
import { NEON_BLOOM } from '../../../systems/performance';
import { patchWorldMaterial } from '../../../systems/patches';
import type { QualityTier } from '../../../types/world';
import type { BuildingSocket } from '../../../types/tokyoLighting';
import type { MountKind, SignPlacement } from '../../../types/signLibrary';
import { createSignLibrary } from './library';
import { createSignRenderer } from './renderer';

const P = new URLSearchParams(location.search);
const tier = (P.get('tier') ?? 'high') as QualityTier;
const mode = P.get('mode') ?? 'sheet';
document.body.style.cssText = 'margin:0;background:#000;overflow:hidden';
const t0 = performance.now();
const lib = createSignLibrary(tier);
const bakeMs = Math.round(performance.now() - t0);

if (mode === 'atlas') {
  // dump both atlases side by side: S (R tube SDF, G ink1, A ink2 as blue) and C (colour × lit)
  const a = lib.atlas, n = a.size;
  for (const which of ['S', 'C']) {
    const c = document.createElement('canvas'); c.width = c.height = n;
    const g = c.getContext('2d')!; const img = g.createImageData(n, n);
    const d = (which === 'S' ? a.sdf : a.col).image.data as Uint8Array;
    for (let i = 0; i < n * n; i++) {
      if (which === 'S') {
        img.data[i * 4] = d[i * 4] < 128 ? 255 : 0; img.data[i * 4 + 1] = d[i * 4 + 1] < 128 ? 200 : 0; img.data[i * 4 + 2] = d[i * 4 + 3] < 128 ? 255 : 0;
      } else { const l = 0.35 + 0.65 * d[i * 4 + 3] / 255; img.data[i * 4] = d[i * 4] * l; img.data[i * 4 + 1] = d[i * 4 + 1] * l; img.data[i * 4 + 2] = d[i * 4 + 2] * l; }
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    c.style.cssText = 'width:1000px;height:1000px;display:inline-block;margin:4px';
    document.body.appendChild(c);
  }
  done({ bakeMs });
} else run();

function sock(x: number, y: number, u: number, nx: number, nz: number): BuildingSocket {
  return { kind: 'facade', x, y, u, nx, ny: 0, nz, width: 10, height: 10, buildingId: 1, archetype: 'zakkyo-pencil', era: 'showa' };
}
function place(id: string, x: number, y: number, z: number, w: number, h: number, mount: MountKind = 'flush', nx = 0, nzW = 1, phase = 0): SignPlacement {
  // world normal (nx, 0, nzW) → track nz = −nzW; world z = −u (anchor 0)
  const s = sock(x, y, -z, mount === 'blade' ? 1 : nx, mount === 'blade' ? 0 : -nzW);
  return { designId: id, socket: s, mount, x, y, u: -z, nx, nz: -nzW, width: w, height: h, depth: mount === 'blade' ? 0.35 : 0.18, phase, brightness: 1, twoSided: mount === 'blade' };
}

function run() {
  const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  const Wpx = Number(P.get('w') ?? 1800), Hpx = Number(P.get('h') ?? 1300);
  renderer.setSize(Wpx, Hpx);
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05040a);
  U.uFogDensity.value = 0.0; U.uWet.value = 0; U.uTime.value = Number(P.get('t') ?? 9);
  scene.add(new THREE.HemisphereLight(new THREE.Color(0.5, 0.45, 0.7), new THREE.Color(0.1, 0.08, 0.1), 0.5));
  const sr = createSignRenderer(lib, tier);
  scene.add(sr.root);
  const only = P.get('only')?.split(',');
  const designs = lib.designs.filter((d) => !only || only.includes(d.id));
  const labels: { id: string; x: number; y: number; z: number }[] = [];
  const list: SignPlacement[] = [];
  let cam: THREE.Camera;
  if (mode === 'street' || mode === 'far') {
    // a wall on the left with blades + flush signs, seen from the street at an angle (or from far away)
    const wall = new THREE.Mesh(new THREE.BoxGeometry(1, 60, 400), patchWorldMaterial(new THREE.MeshStandardMaterial({ color: 0x18161c, roughness: 0.6 }), { snowCap: 0.9 }));
    wall.position.set(-10.5, 20, -150); scene.add(wall);
    let z = -6;
    designs.forEach((d, i) => {
      const blade = d.aspect === 'vertical';
      const h = blade ? 6 : d.aspect === 'wide' ? 2.2 : 3.2, w = h * d.ratio;
      if (blade) list.push(place(d.id, -10 + 0.35 + w / 2, 6 + (i % 3) * 1.5, z, w, h, 'blade', 0, 1, i * 0.37));
      else list.push(place(d.id, -10 + 0.18, 4 + (i % 2) * 3, z - w / 2, w, h, 'flush', 1, 0, i * 0.37));
      z -= blade ? 3.2 : w + 1.2;
    });
    const pc = new THREE.PerspectiveCamera(50, Wpx / Hpx, 0.1, 2000);
    if (mode === 'far') { pc.position.set(14, 5, 70); pc.lookAt(-9, 7, -70); } else { pc.position.set(3, 3, 6); pc.lookAt(-9, 7, -24); }
    cam = pc;
  } else {
    // contact sheet: rows by aspect, all flush facing +z
    const rows: [string, number][] = [['vertical', 7], ['vertical-lb', 7], ['wide', 2.4], ['square', 3.4]];
    let y = 0, maxX = 0;
    for (const [row, h] of rows) {
      const sel = designs.filter((d) => (row === 'vertical' ? d.family === 'kanji-column' : row === 'vertical-lb' ? d.family === 'lightbox-blade' : d.aspect === row && row !== 'vertical'));
      let x = 0, rowH = h;
      sel.forEach((d) => {
        let hh = h, ww = hh * d.ratio;
        if (row === 'wide' && ww > 13) { ww = 13; hh = ww / d.ratio; }
        if (x + ww > Number(P.get('roww') ?? 48)) { x = 0; y -= rowH + 1.1; rowH = h; }
        list.push(place(d.id, x + ww / 2, y - hh / 2, 0, ww, hh));
        labels.push({ id: d.id, x: x + ww / 2, y: y - hh - 0.15, z: 0 });
        x += ww + 0.6; maxX = Math.max(maxX, x);
      });
      if (sel.length) y -= rowH + 1.1;
    }
    const oc = new THREE.OrthographicCamera(0, 1, 0, 1, 0.1, 100);
    const pad = 0.6, wv = maxX + pad, hv = -y + pad;
    const s = Math.max(wv / Wpx, hv / Hpx);
    oc.left = -pad; oc.right = -pad + Wpx * s; oc.top = pad; oc.bottom = pad - Hpx * s;
    oc.position.set(0, 0, 30); oc.updateProjectionMatrix();
    cam = oc;
  }
  sr.begin(0);
  for (const p of list) sr.add(p);
  sr.end();
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 4 });
  composer.addPass(new RenderPass(scene, cam));
  const bloom = new BloomEffect({ mipmapBlur: true, levels: 7, ...NEON_BLOOM, intensity: P.has('nobloom') ? 0 : NEON_BLOOM.intensity });
  composer.addPass(new EffectPass(cam, bloom, new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC })));
  renderer.toneMappingExposure = Number(P.get('exp') ?? 1);
  renderer.info.autoReset = false;
  const frame = (t: number) => { U.uTime.value = t; renderer.info.reset(); composer.render(1 / 60); return renderer.info.render.calls; };
  const calls = frame(U.uTime.value);
  if (mode === 'sheet' && !P.has('nolabels')) for (const l of labels) {
    const v = new THREE.Vector3(l.x, l.y, l.z).project(cam);
    const el = document.createElement('div');
    el.textContent = l.id;
    el.style.cssText = `position:absolute;left:${((v.x + 1) / 2) * Wpx}px;top:${((1 - v.y) / 2) * Hpx}px;transform:translateX(-50%);color:#8a8aa0;font:11px monospace;white-space:nowrap`;
    document.body.appendChild(el);
  }
  const programs = (renderer.info.programs ?? []).map((p) => {
    const dg = (p as unknown as { diagnostics?: { runnable: boolean; programLog: string; vertexShader: { log: string }; fragmentShader: { log: string } } }).diagnostics;
    return dg ? { ok: dg.runnable, log: (dg.programLog + dg.vertexShader.log + dg.fragmentShader.log).slice(0, 3000) } : null;
  }).filter((x) => x && (!x.ok || x.log));
  done({ bakeMs, atlasMs: lib.atlas.ms, designs: lib.designs.length, instances: sr.count(), calls, programs, frame });
}

function done(info: Record<string, unknown>) {
  (window as unknown as { __sg: unknown }).__sg = info;
  document.title = 'ready';
}
