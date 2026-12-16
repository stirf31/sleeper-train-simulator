import * as THREE from 'three';
import { fbm } from '../../core/terrain';
import { hash2 } from '../../core/random';
import { Geo, VEG_KIND, rng } from './kit';
import { standAt, type EcoFn, type Plant } from './placement';

/**
 * Winter grass & reeds: one clump geometry (11 wind-bent blades + 2 reeds with seed heads, desaturated tan / ochre,
 * darker at the base where they leave the snow), instanced in clusters where snow is thin:
 *  - around tree bases (wells melt out round trunks)
 *  - along the telegraph-pole line (the fence-line of this landscape)
 *  - on wind-scoured open ground (a coarse noise mask; clusters of 3–6 clumps, never a carpet)
 * The blades all lean down-wind (geometry bends towards local +x; instances keep the yaw near the wind).
 */
export function buildGrassClump(seed: number): THREE.BufferGeometry {
  const r = rng(seed), g = new Geo();
  const blade = (h: number, w: number, a: number, lean: number, reed: boolean) => {
    const segs = 3, base = g.count;
    const ox = Math.cos(a) * 0.18 * r(), oz = Math.sin(a) * 0.18 * r();
    const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    const hue = r();
    for (let i = 0; i <= segs; i++) {
      const t = i / segs, bend = lean * t * t;
      const p = new THREE.Vector3(ox + bend * h, t * h * (1 - 0.25 * lean * t), oz);
      const n = new THREE.Vector3(-0.4 * lean, 1, 0).normalize();
      const col = new THREE.Color(0.36, 0.3, 0.21).lerp(reed ? new THREE.Color(0.7, 0.58, 0.38) : new THREE.Color(0.82, 0.7, 0.48), t)
        .multiplyScalar(0.85 + 0.3 * hue);
      const ww = w * (1 - 0.85 * t);
      g.vert(p.clone().addScaledVector(side, -ww), n, col, VEG_KIND.bark, 0.15);
      g.vert(p.clone().addScaledVector(side, ww), n, col, VEG_KIND.bark, 0.15);
    }
    for (let i = 0; i < segs; i++) g.quad(base + i * 2, base + i * 2 + 1, base + i * 2 + 3, base + i * 2 + 2);
    if (reed) {
      // seed head: a slim spindle at the tip
      const tip = new THREE.Vector3(ox + lean * h, h * (1 - 0.25 * lean), oz);
      const d = new THREE.Vector3(lean * 0.7, 1, 0).normalize();
      const b0 = g.count, col = new THREE.Color(0.42, 0.33, 0.22);
      for (let k = 0; k < 3; k++) {
        const s = new THREE.Vector3(Math.cos(k * 2.09), 0, Math.sin(k * 2.09)).multiplyScalar(0.025);
        g.vert(tip.clone().add(s), s.clone().normalize(), col, VEG_KIND.bark, 0.3);
      }
      const top = g.vert(tip.clone().addScaledVector(d, 0.16), d, col, VEG_KIND.bark, 0.3);
      const bot = g.vert(tip.clone().addScaledVector(d, -0.04), d.clone().negate(), col, VEG_KIND.bark, 0.3);
      for (let k = 0; k < 3; k++) { g.tri(b0 + k, b0 + (k + 1) % 3, top); g.tri(b0 + (k + 1) % 3, b0 + k, bot); }
    }
  };
  for (let i = 0; i < 11; i++) blade(0.3 + 0.45 * r(), 0.014 + 0.012 * r(), r() * 6.283, 0.25 + 0.55 * r(), false);
  for (let i = 0; i < 2; i++) blade(0.9 + 0.5 * r(), 0.009, r() * 6.283, 0.15 + 0.25 * r(), true);
  return g.build();
}

const WIND_YAW = Math.atan2(0.57, 0.82);   // ground-drift wind, in the (x, u) plane

/** Grass clumps for the strip [u0, u1): tree bases, the pole line, scoured ground. */
export function grassStrip(u0: number, u1: number, plants: Plant[], eco: EcoFn, poleX: number, out: Plant[], density = 1) {
  const add = (x: number, u: number, k: number, s: number) => {
    if (Math.abs(x) < 4.5 || Math.abs(x) > 55) return;
    if (density < 1 && hash2(Math.floor(x * 11), Math.floor(u * 11), 50) > density) return;   // lower tiers: thinner
    out.push({ sp: 'grass', variant: 0, lod: 0, x, u, s, rot: -WIND_YAW + (hash2(k, Math.floor(u * 7), 51) - 0.5) * 0.6, lean: 0, leanDir: 0,
      tint: 0.8 + 0.35 * hash2(k, Math.floor(u * 3), 52), slot: -1 });
  };
  // 1. wells round the trunks
  for (const p of plants) {
    if (p.lod !== 0 || p.sp === 'grass' || Math.abs(p.x) > 52) continue;
    const n = p.sp === 'oak' ? 9 : p.sp === 'shrub' ? 2 : 3;
    for (let k = 0; k < n; k++) {
      const h = hash2(Math.floor(p.u * 13), Math.floor(p.x * 13), 60 + k);
      if (h > 0.75) continue;
      const a = h * 31.4, rr = (p.sp === 'oak' ? 1.2 : 0.6) + (p.sp === 'oak' ? 4 : 2.6) * hash2(k, Math.floor(p.u * 5), 61);
      add(p.x + Math.cos(a) * rr, p.u + Math.sin(a) * rr, k + 1, 0.7 + 0.6 * hash2(k, Math.floor(p.x * 5), 62));
    }
  }
  // 2. the pole line (a fence-line of dried stalks poking through)
  for (let u = Math.ceil(u0 / 2.2) * 2.2; u < u1; u += 2.2) {
    if (eco(u, poleX).forest <= 0.005) continue;
    const g = fbm(u * 0.05, 7.7, 191, 2);
    if (g < 0.42) continue;
    add(poleX + (hash2(Math.floor(u), 3, 63) - 0.5) * 2.6, u + hash2(Math.floor(u), 4, 64) * 1.5, 7, 0.8 + 0.7 * g);
  }
  // 3. wind-scoured open ground: sparse clusters
  for (let u = Math.ceil(u0 / 7) * 7; u < u1; u += 7) for (let x = -52; x <= 52; x += 7) {
    const e = eco(u, x);
    if (e.forest <= 0.005 || standAt(u, x) > 0.25) continue;
    const scour = fbm(u * 0.03 + 11.0, x * 0.035, 193, 3);
    if (scour < 0.6 || hash2(Math.floor(u), Math.floor(x), 65) > 0.55 + e.open * 0.3) continue;
    const n = 3 + Math.floor(hash2(Math.floor(u), Math.floor(x), 66) * 4);
    for (let k = 0; k < n; k++) {
      const a = hash2(k, Math.floor(u + x), 67) * 6.283, rr = 0.6 + 2.8 * hash2(k, Math.floor(u - x), 68);
      add(x + 3.5 * (hash2(Math.floor(u), Math.floor(x), 69) - 0.5) + Math.cos(a) * rr, u + Math.sin(a) * rr, k + 20, 0.6 + 0.6 * scour);
    }
  }
}
