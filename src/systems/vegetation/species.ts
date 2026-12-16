import * as THREE from 'three';
import { Geo, TILE, VEG_KIND as K, along, card, limb, noise1, pillow, ribbon, rng, tube } from './kit';

/**
 * Procedural tree archetypes (base at the origin, +Y up, metres). Each returns one BufferGeometry for an InstancedMesh.
 *  spruce   slim alpine Ezo spruce: bare dark trunk base, ~11 whorls of drooping needle boughs (spray cards) around a
 *           dark core; boughs face up so the material loads them with snow
 *  birch    gnarled Erman's birch: 1–3 curving stems, upswept primaries + secondaries carrying snow pillows on their
 *           upper surfaces, fine twig crowns as cards
 *  oak      spreading solitary oak: short thick bole, wide near-horizontal limbs, three branch orders, twig cards
 *           everywhere, dried golden-brown leaf clusters on the lower interior, a dusting of snow on the forks
 *  larch    rime-frosted larch: straight stem, short upturned branchlets furred with hoarfrost (cards)
 *  shrub    rime-frosted thicket: a fan of thin stems with frosted twig tips
 * `lod` 0 = near (detailed), 1 = mid / far (silhouette); the spruce has a third, 2 = far.
 */
const UP = new THREE.Vector3(0, 1, 0);
const c = (r: number, g: number, b: number) => new THREE.Color(r, g, b);

function azimuth(a: number, up: number) {
  return new THREE.Vector3(Math.cos(a), up, Math.sin(a)).normalize();
}

export function buildSpruce(seed: number, lod: 0 | 1 | 2, slim = 1): THREE.BufferGeometry {
  const r = rng(seed), g = new Geo();
  const H = 14 * (0.92 + 0.16 * r());
  const base = 1.8 + r() * 0.9;                                   // exposed trunk below the lowest whorl
  const bark = c(0.13, 0.1, 0.085), needle = c(0.17, 0.25, 0.2);
  const stem = [new THREE.Vector3(0, -0.4, 0), new THREE.Vector3(0, H * 0.97, 0)];
  if (lod === 0) {
    const stemPath = limb(stem[0], UP, H * 1.0, 6, UP, 0, 0.04, r);
    tube(g, stemPath, (t) => THREE.MathUtils.lerp(0.3, 0.03, t), 6, (t) => bark.clone().multiplyScalar(0.7 + 0.5 * t), K.bark, 0.3);
  } else {
    // at a distance: the bare trunk base only, and a dark needle core that gives the crown its mass
    tube(g, [stem[0], new THREE.Vector3(0, base + 0.6, 0)], () => 0.26, 4, () => bark, K.bark, 0.3);
    tube(g, [new THREE.Vector3(0, base, 0), new THREE.Vector3(0, H * 0.98, 0)], (t) => (1 - t) * 1.25 * slim + 0.05, 5,
      () => needle.clone().multiplyScalar(0.8), K.needles, 0.75);
  }
  const tiers = lod === 0 ? 16 : lod === 1 ? 11 : 8, boughs = 5, segs = lod === 0 ? 3 : 2;
  let rot = r() * 6.28;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const y = base + Math.pow(t, 0.8) * (H - base - 0.9);          // whorls crowd towards the top
    const L = THREE.MathUtils.lerp(3.1, 0.75, Math.pow(t, 1.1)) * slim * (0.85 + 0.3 * r());
    rot += 2.39996;                                               // golden angle between whorls
    const ao = 0.55 + 0.45 * t;
    for (let k = 0; k < boughs; k++) {
      const a = rot + (k / boughs) * 6.283 + (r() - 0.5) * 0.5;
      const dir = azimuth(a, THREE.MathUtils.lerp(-0.12, 0.45, t) + (r() - 0.5) * 0.15);
      const droop = THREE.MathUtils.lerp(1.15, 0.25, t);          // lower boughs hang, upper ones sweep up
      const path = limb(new THREE.Vector3(0, y, 0).addScaledVector(dir, 0.12), dir, L, segs, new THREE.Vector3(0, -1, 0), droop, 0.25, r);
      const tint = needle.clone().multiplyScalar(ao * (0.85 + 0.3 * r()));
      // a shallow tent of two sprays along each bough: volume from any side, a ridge that holds snow
      for (const tilt of lod === 0 && t < 0.55 ? [-0.32, 0.32] : [0]) {
        const side = new THREE.Vector3().crossVectors(dir, UP).normalize();
        const p2 = path.map((p, j) => p.clone().addScaledVector(side, tilt * L * 0.25 * (j / segs)).addScaledVector(UP, -Math.abs(tilt) * L * 0.12 * (j / segs)));
        ribbon(g, p2, (s) => L * (1.0 - 0.5 * s), TILE.spray, K.needles, 0.85, tint);
      }
    }
  }
  // leader: two crossed spray cards at the apex
  for (let k = 0; k < 2; k++) {
    const a = k * Math.PI / 2;
    card(g, new THREE.Vector3(0, H - 1.6, 0), new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(0.9), new THREE.Vector3(0, 2.4, 0),
      azimuth(a + Math.PI / 2, 0.6), TILE.spray, K.needles, 0.8, needle);
  }
  return g.build();
}

/** Bark helper: pale birch with dark lenticels / patches, darker near the ground. */
function birchBark(t: number, a: number) {
  const mark = Math.sin(t * 61 + a * 2.1) * Math.sin(t * 13 + 1.3) > 0.55;
  const base = mark ? c(0.16, 0.14, 0.13) : c(0.6, 0.58, 0.55);
  return base.multiplyScalar(0.6 + 0.4 * Math.min(1, t * 3));
}

export function buildBirch(seed: number, lod: 0 | 1, stems: number): THREE.BufferGeometry {
  const r = rng(seed), g = new Geo();
  const H = 10 * (0.9 + 0.25 * r());
  const twig = c(1, 1, 1);
  const sides = lod === 0 ? 6 : 4;
  for (let s = 0; s < stems; s++) {
    const a0 = r() * 6.28, lean = stems > 1 ? 0.18 + 0.2 * r() : 0.06 + 0.1 * r();
    const dir = new THREE.Vector3(Math.cos(a0) * lean, 1, Math.sin(a0) * lean).normalize();
    const R0 = (stems > 1 ? 0.15 : 0.2) * (0.85 + 0.3 * r());
    const stem = limb(new THREE.Vector3(Math.cos(a0) * 0.1 * s, -0.4, Math.sin(a0) * 0.1 * s), dir, H * (0.85 + 0.2 * r()), lod === 0 ? 8 : 4,
      new THREE.Vector3(Math.cos(a0) * 0.6, 0.4, Math.sin(a0) * 0.6).normalize(), 0.35, lod === 0 ? 0.45 : 0.25, r);
    const stemR = (t: number) => R0 * (1 - 0.8 * t) + 0.012;
    tube(g, stem, stemR, sides, birchBark, K.bark, 0.55);
    const prim = lod === 0 ? 4 + Math.floor(r() * 2) : 3;
    for (let i = 0; i < prim; i++) {
      const tt = 0.4 + 0.5 * (i + r() * 0.8) / prim;
      const { p, d } = along(stem, tt);
      const az = a0 + i * 2.4 + (r() - 0.5) * 0.8;
      const out = azimuth(az, 0.35 + 0.4 * r()).lerp(d, 0.3).normalize();
      const L = H * (0.28 + 0.18 * r()) * (1.1 - tt * 0.5);
      const pr = limb(p, out, L, lod === 0 ? 5 : 3, UP, 0.55, 0.6, r);
      const r1 = stemR(tt) * 0.62;
      const prR = (t: number) => r1 * (1 - 0.82 * t) + 0.008;
      tube(g, pr, prR, lod === 0 ? 5 : 3, (t, a) => birchBark(0.4 + t * 0.6, a), K.bark, 0.7);
      if (lod === 0) pillow(g, pr, prR, 1.0, seed + i * 7 + s * 31);
      const sec = lod === 0 ? 2 : 0;
      for (let j = 0; j < sec; j++) {
        const { p: q, d: dq } = along(pr, 0.35 + 0.45 * j / Math.max(1, sec - 1) + r() * 0.1);
        const side = new THREE.Vector3().crossVectors(dq, UP).normalize().multiplyScalar(r() < 0.5 ? -1 : 1);
        const sd = dq.clone().addScaledVector(side, 0.9).addScaledVector(UP, 0.35).normalize();
        const sl = L * (0.4 + 0.2 * r());
        const sp = limb(q, sd, sl, 4, UP, 0.5, 0.7, r);
        const sR = (t: number) => prR(0.4) * 0.6 * (1 - 0.85 * t) + 0.006;
        tube(g, sp, sR, 3, (t, a) => birchBark(0.7 + t * 0.3, a), K.bark, 0.7);
        pillow(g, sp, sR, 0.9, seed + j * 13 + i * 3, 3);
        twigCards(g, sp[sp.length - 1], sd, 1.7 + r(), TILE.twigs, K.twigs, twig, r, 2);
      }
      twigCards(g, pr[pr.length - 1], out, lod === 0 ? 2.0 : 3.2, TILE.twigs, K.twigs, twig, r, 2);
    }
    // the stem's own crown
    twigCards(g, stem[stem.length - 1], dir, lod === 0 ? 2.2 : 3.4, TILE.twigs, K.twigs, twig, r, 2);
  }
  return g.build();
}

/** n crossed cards fanning from a branch tip along its direction (the fine twig crown). */
function twigCards(g: Geo, tip: THREE.Vector3, dir: THREE.Vector3, size: number, tile: number, kind: number, col: THREE.Color, r: () => number, n: number, snow = 0.2) {
  const d = dir.clone().lerp(UP, 0.35).normalize();
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI + r() * 0.6;
    const side = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    side.addScaledVector(d, -side.dot(d)).normalize();
    const nrm = new THREE.Vector3().crossVectors(side, d).normalize();
    if (nrm.y < 0) nrm.negate();
    nrm.lerp(UP, 0.4).normalize();
    card(g, tip.clone().addScaledVector(d, -size * 0.15), side.multiplyScalar(size * 0.9), d.clone().multiplyScalar(size), nrm, tile, kind, snow, col);
  }
}

export function buildOak(seed: number): THREE.BufferGeometry {
  const r = rng(seed), g = new Geo();
  const bark = (t: number, a: number) => c(0.19, 0.16, 0.13).multiplyScalar(0.7 + 0.25 * t + 0.08 * Math.sin(a * 5 + t * 40));
  const bole = limb(new THREE.Vector3(0, -0.5, 0), new THREE.Vector3(0.05, 1, 0), 3.4, 5, UP, 0, 0.25, r);
  const boleR = (t: number) => 0.5 - 0.15 * t + 0.12 * Math.max(0, 0.15 - t) * 6;   // root flare
  tube(g, bole, boleR, 8, bark, K.bark, 0.45);
  const white = c(1, 1, 1);
  const prim = 6 + Math.floor(r() * 2);
  for (let i = 0; i < prim; i++) {
    // limbs leave the bole at staggered heights and climb at different angles: a broad, open dome, not a 'T'
    const { p: base } = along(bole, 0.55 + 0.45 * (i / prim) + r() * 0.08);
    const az = (i / prim) * 6.283 + r() * 0.7;
    const out = azimuth(az, 0.3 + 0.6 * r() + 0.25 * (i / prim));
    const L = 4.8 + 2.8 * r();
    const pr = limb(base.clone().addScaledVector(out, 0.2), out, L, 6, UP, 0.3, 0.9, r);
    const prR = (t: number) => 0.3 * (1 - 0.78 * t) + 0.02;
    tube(g, pr, prR, 6, bark, K.bark, 0.45);
    pillow(g, pr, prR, 0.35, seed + i * 5);
    const low = out.y < 0.45;                                       // lower interior limbs keep their dead leaves
    for (let j = 0; j < 3; j++) {
      const { p: q, d: dq } = along(pr, 0.3 + 0.22 * j + r() * 0.1);
      const side = new THREE.Vector3().crossVectors(dq, UP).normalize().multiplyScalar(j % 2 ? 1 : -1);
      const sd = dq.clone().addScaledVector(side, 0.8).addScaledVector(UP, 0.4 * r()).normalize();
      const sl = L * (0.45 + 0.25 * r());
      const sp = limb(q, sd, sl, 4, UP, 0.4, 1.0, r);
      const sR = (t: number) => prR(0.35 + 0.2 * j) * 0.55 * (1 - 0.85 * t) + 0.01;
      tube(g, sp, sR, 4, bark, K.bark, 0.45);
      pillow(g, sp, sR, 0.25, seed + i * 17 + j, 3);
      for (let k = 0; k < 2; k++) {
        const { p: w, d: dw } = along(sp, 0.45 + 0.35 * k);
        const s2 = new THREE.Vector3().crossVectors(dw, UP).normalize().multiplyScalar(k ? 1 : -1);
        const td = dw.clone().addScaledVector(s2, 0.7).addScaledVector(UP, 0.3).normalize();
        const tp = limb(w, td, sl * 0.45, 3, UP, 0.3, 1.2, r);
        tube(g, tp, (t) => sR(0.5) * 0.5 * (1 - t) + 0.005, 3, bark, K.bark, 0.4);
        twigCards(g, tp[tp.length - 1], td, 1.4 + r() * 0.6, TILE.twigs, K.twigs, white, r, 1, 0.15);
      }
      if (low && j < 2 && r() < 0.85) {
        const { p: lp, d: ld } = along(sp, 0.3 + 0.3 * r());
        twigCards(g, lp, ld.clone().lerp(new THREE.Vector3(0, -0.4, 0), 0.4), 1.3 + r() * 0.5, TILE.leaves, K.leaves, white, r, 2, 0.05);
      }
    }
    twigCards(g, pr[pr.length - 1], out, 1.8, TILE.twigs, K.twigs, white, r, 2, 0.15);
  }
  return g.build();
}

export function buildLarch(seed: number, lod: 0 | 1): THREE.BufferGeometry {
  const r = rng(seed), g = new Geo();
  const H = 12 * (0.9 + 0.2 * r());
  const stem = limb(new THREE.Vector3(0, -0.3, 0), UP, H, lod === 0 ? 5 : 2, UP, 0, 0.06, r);
  tube(g, stem, (t) => 0.14 * (1 - 0.9 * t) + 0.01, lod === 0 ? 5 : 3, (t) => c(0.2, 0.17, 0.15).multiplyScalar(0.7 + 0.4 * t), K.bark, 0.35);
  const frost = c(1, 1, 1);
  if (lod === 0) {
    // short upturned branchlets furred with rime, in a loose cone (gaps between whorls show the stem)
    const tiers = 18;
    for (let i = 0; i < tiers; i++) {
      const t = i / (tiers - 1), y = 1.3 + t * (H - 1.7);
      const L = THREE.MathUtils.lerp(2.8, 0.6, Math.pow(t, 0.9)) * (0.75 + 0.5 * r());
      const n = t > 0.85 ? 3 : 5;
      for (let k = 0; k < n; k++) {
        const a = i * 2.4 + k * (6.283 / n) + r() * 0.7;
        const d = azimuth(a, 0.25 + 0.35 * r());
        const path = limb(new THREE.Vector3(0, y, 0), d, L, 2, UP, 0.25, 0.4, r);
        ribbon(g, path, (s) => L * (0.9 - 0.4 * s), TILE.rime, K.rime, 0.2, frost);
      }
    }
  } else {
    // far: a sparse solid crown of rime branchlets (no crossed cards: those flash a bright line when edge-on)
    const tiers = 7;
    for (let i = 0; i < tiers; i++) {
      const t = i / (tiers - 1), y = 1.6 + t * (H - 2.4);
      const L = THREE.MathUtils.lerp(2.6, 0.8, t);
      for (let k = 0; k < 4; k++) {
        const a = i * 1.9 + k * 1.571 + r() * 0.5;
        const path = [new THREE.Vector3(0, y, 0), new THREE.Vector3(0, y, 0).addScaledVector(azimuth(a, 0.35), L)];
        ribbon(g, path, (s) => L * (0.9 - 0.4 * s), TILE.rime, K.rime, 0.2, frost);
      }
    }
  }
  return g.build();
}

export function buildShrub(seed: number): THREE.BufferGeometry {
  const r = rng(seed), g = new Geo();
  const n = 6 + Math.floor(r() * 3), frost = c(1, 1, 1);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.283 + r() * 0.6, spread = 0.25 + 0.35 * r();
    const d = new THREE.Vector3(Math.cos(a) * spread, 1, Math.sin(a) * spread).normalize();
    const L = 1.3 + 1.1 * r();
    const s = limb(new THREE.Vector3(Math.cos(a) * 0.08, -0.2, Math.sin(a) * 0.08), d, L, 3, new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), 0.4, 0.6, r);
    tube(g, s, (t) => 0.03 * (1 - 0.8 * t) + 0.004, 3, () => c(0.22, 0.18, 0.15), K.bark, 0.3);
    twigCards(g, s[s.length - 1], d, 1.0 + 0.6 * r() + noise1(i, seed) * 0.3, TILE.rime, K.rime, frost, r, 2, 0.2);
  }
  return g.build();
}

/** Triangle count of a built geometry (review / budgets). */
export function tris(g: THREE.BufferGeometry) { return (g.index ? g.index.count : g.getAttribute('position').count) / 3; }
