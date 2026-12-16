/**
 * LOCKED CONTRACT (orchestrator) for the sign upgrade. Three specialists build against it in parallel:
 *   Agent 1 (rendering)  — owns the depth / render-state rules every sign mesh must follow (docs/SIGN_RENDERING_RULES.md)
 *   Agent 2 (art)        — implements SignLibrary (designs + atlas) and SignRenderer (instanced drawing + animation)
 *   Agent 3 (layout)     — implements layoutSigns(): sockets → SignPlacement[] (aspect matching, de-dup, palette balance)
 * The orchestrator wires them into the neon system. Coordinates follow src/types/tokyoLighting.ts (track space:
 * x lateral, y up, u along the line; socket normals have nz along +u; train-local z = d − u).
 */
import type { BuildingSocket } from './tokyoLighting';

/** Which slot shapes a design fits. Narrow vertical slots only ever receive 'vertical' designs, etc. */
export type AspectClass = 'vertical' | 'wide' | 'square';

export type SignFamily =
  | 'kanji-column'    // tall Kanji/Katakana tube column with layered tube framing (vertical-native)
  | 'lightbox-blade'  // vertical back-lit acrylic blade with bold glyphs + tube border (vertical-native)
  | 'marquee'         // horizontal shop / transit marquee, chasing bulbs or tube lettering
  | 'synthwave'       // retro-futuristic billboard: gradient sky, sun, grid, skyline / vehicle silhouette
  | 'neon-script'     // cursive neon lettering with unlit-glass contrast, multi-colour tube layering
  | 'emblem'          // iconic tube motif / badge (heart, star, cup, fish, torii, cat face, …)
  | 'telemetry'       // Kardashev-era holographic data strip (scrolling)
  | 'holo-portrait';  // stylised chromatic neon character / portrait — HERO piece, used sparingly

export type SignAnim =
  | 'none'
  | 'powerup'   // staggered stroke / letter ignition (one-shot per cycle, then steady)
  | 'buzz'      // controlled, intentional dropout of one element (rare, readable as a tired tube)
  | 'chase'     // chasing border bulbs / running lights
  | 'cycle'     // slow colour cycling
  | 'pulse'     // breathing glow
  | 'scroll'    // scrolling graphics / ticker
  | 'frames';   // multi-frame artwork (crossfaded)

export type PaletteId = 'vermilion' | 'cyan' | 'amber' | 'magenta' | 'violet' | 'green' | 'white' | 'blue' | 'mixed';

export interface SignDesign {
  id: string;
  family: SignFamily;
  aspect: AspectClass;
  /** Artwork width / height. Placement must match it within ±25 % (no stretched UVs). */
  ratio: number;
  palette: PaletteId;
  /** Character / portrait hero pieces: Agent 3 caps their share and spacing. */
  hero: boolean;
  anims: SignAnim[];
  /** Relative frequency in the mix (1 = normal). */
  weight: number;
}

export type MountKind =
  | 'flush'        // panel on the wall plane (stand-off case)
  | 'blade'        // projecting double-sided vertical blade on an arm (perpendicular to the wall)
  | 'roof'         // rooftop billboard on a frame
  | 'freestanding' // plaza / sidewalk piece
  | 'soffit';      // hung under a viaduct arch

export interface SignPlacement {
  designId: string;
  socket: BuildingSocket;
  mount: MountKind;
  /** Centre of the sign face, track space (metres). */
  x: number; y: number; u: number;
  /** Outward facing (track-space, nz along +u). For blades: the face normal (perpendicular to the wall). */
  nx: number; nz: number;
  /** Face size (m). width / height must match the design ratio within ±25 %. */
  width: number; height: number;
  /** Stand-off from the wall (m) for flush cases / arm length for blades. */
  depth: number;
  /** 0..1 animation phase (stagger neighbours). */
  phase: number;
  /** Brightness scale from palette / exposure balancing (≈ 0.6 … 1.4). */
  brightness: number;
  /** Double-sided (blades): both faces drawn. */
  twoSided: boolean;
}

/** Agent 2 implements; created once per tier. */
export interface SignLibrary {
  readonly designs: readonly SignDesign[];
  byId(id: string): SignDesign | undefined;
}

/** Agent 2 implements: instanced renderer for placements (≤ 4 draw calls total incl. housings). */
export interface SignRenderer {
  readonly root: import('three').Object3D;
  /** Start a rebuild; `anchor` is the floating-origin track distance (scroll-local z = anchor − u). */
  begin(anchor: number): void;
  /** Add one placement; returns false when capacity is exhausted. */
  add(p: SignPlacement): boolean;
  end(): void;
  /** Per-frame (uniform time is shared via U.uTime; this is for CPU-side light flicker if any). */
  update(time: number): void;
  /** Light the placement throws (for zones / pools): rgb × intensity at time t. */
  glow(p: SignPlacement, t: number, out: { r: number; g: number; b: number }): void;
}

/** Agent 3 implements. Deterministic in (sockets, seed). */
export type LayoutFn = (sockets: Iterable<BuildingSocket>, lib: SignLibrary, seed: number, range: { lo: number; hi: number; near: number }) => SignPlacement[];
