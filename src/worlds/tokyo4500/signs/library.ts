import * as THREE from 'three';
import type { QualityTier } from '../../../types/world';
import type { SignDesign, SignLibrary } from '../../../types/signLibrary';
import type { ArtDef } from './kit';
import { bakeSignAtlas, type SignAtlas } from './atlas';
import { ANIM_BIT, FAMILY_CODE, LUT_W } from './shaders';
import { VERTICAL_ART } from './artVertical';
import { LIGHTBOX_ART } from './artLightbox';
import { WIDE_ART } from './artWide';
import { SYNTH_ART } from './artSynth';
import { EMBLEM_ART } from './artEmblem';
import { HERO_ART } from './artHero';

/** Every authored design, in catalogue order (the LUT row = the index here). */
export const ART: readonly ArtDef[] = [...VERTICAL_ART, ...LIGHTBOX_ART, ...WIDE_ART, ...SYNTH_ART, ...EMBLEM_ART, ...HERO_ART];

export interface SignLibraryImpl extends SignLibrary {
  readonly defs: readonly ArtDef[];
  readonly atlas: SignAtlas;
  readonly lut: THREE.DataTexture;
  index(id: string): number;
  /** Mean emitted colour of a design at brightness 1 (linear, for zones / pools). */
  glowOf(i: number): readonly [number, number, number];
}

/** Bakes the atlas (2048² on high / medium, 1024² on low) and the per-design parameter LUT. Deterministic. */
export function createSignLibrary(tier: QualityTier): SignLibraryImpl {
  const size = tier === 'low' ? 1024 : 2048;
  const atlas = bakeSignAtlas(ART, size);
  const designs: SignDesign[] = ART.map((d) => ({
    id: d.id, family: d.family, aspect: d.aspect, ratio: d.ratio, palette: d.palette,
    hero: !!d.hero, anims: d.anims.length ? d.anims : ['none'], weight: d.weight ?? 1,
  }));
  const idx = new Map(designs.map((d, i) => [d.id, i]));
  const L = new Float32Array(LUT_W * ART.length * 4);
  ART.forEach((d, i) => {
    const o = i * LUT_W * 4;
    const set = (k: number, a: number, b: number, c: number, e: number) => { L[o + k * 4] = a; L[o + k * 4 + 1] = b; L[o + k * 4 + 2] = c; L[o + k * 4 + 3] = e; };
    const ppu = atlas.pxPerUnit[i];
    const tI = d.tubeI ?? 1;
    for (let s = 0; s < 4; s++) {
      const t = d.tubes[s] ?? d.tubes[0];
      set(s, t.c[0] * tI, t.c[1] * tI, t.c[2] * tI, t.r * ppu);
    }
    for (let s = 0; s < 2; s++) { const n = d.ink?.[s]; set(4 + s, n?.c[0] ?? 0, n?.c[1] ?? 0, n?.c[2] ?? 0, n?.e ?? 0); }
    let bits = 0;
    for (const a of d.anims) bits |= ANIM_BIT[a] ?? 0;
    set(6, FAMILY_CODE[d.family], bits, d.period ?? 16, d.stagger ?? 0.22);
    set(7, d.buzz ?? -1, d.bgI ?? 1, 7, 1);
    const r = atlas.rects[i];
    set(8, r.x / size, r.y / size, r.w / size, r.h / size);
    set(9, d.ratio, d.scroll ?? 0, d.frames ?? 1, d.chroma ?? 0);
    set(10, d.bulbs?.inset ?? 0, d.bulbs?.pitch ?? 0, d.bulbs?.r ?? 0, d.bulbs?.cool ? 1 : 0);
    const W = d.ratio >= 1 ? 100 * d.ratio : 100, H = d.ratio >= 1 ? 100 : 100 / d.ratio;
    set(11, W, H, d.lightbox ? 1 : 0, 0);
    set(12, d.bars?.n ?? 0, d.bars?.vertical ? 1 : 0, 0, 0);
    set(13, d.grid?.horizon ?? 0, d.grid?.c[0] ?? 0, d.grid?.c[1] ?? 0, d.grid?.c[2] ?? 0);
    const g = atlas.glow[i];
    set(14, g[0], g[1], g[2], 0);
  });
  const lut = new THREE.DataTexture(L, LUT_W, ART.length, THREE.RGBAFormat, THREE.FloatType);
  lut.minFilter = lut.magFilter = THREE.NearestFilter;
  lut.generateMipmaps = false;
  lut.needsUpdate = true;
  lut.name = 'NS.SignLut';
  return {
    designs, defs: ART, atlas, lut,
    byId: (id) => { const i = idx.get(id); return i === undefined ? undefined : designs[i]; },
    index: (id) => idx.get(id) ?? -1,
    glowOf: (i) => atlas.glow[i] ?? [0, 0, 0],
  };
}
