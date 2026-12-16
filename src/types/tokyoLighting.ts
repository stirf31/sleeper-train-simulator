/**
 * LOCKED CONTRACT (orchestrator-owned) between the three Tokyo 4500 specialists:
 *   A — architecture (buildings / kitbash / streets)  → PRODUCES BuildingSocket[] + NeonZone[] per streamed chunk
 *   B — neon & reflections                            → CONSUMES sockets (mounts signs) and zones (lights, spill, pools)
 *   C — snow, cabin glass, QA                         → CONSUMES the nearest-zone uniforms (flake rim light, glass tint)
 *
 * Coordinates are TRACK SPACE (straight, before the bend): x lateral (+ = right of travel), y up (rail head = 0,
 * street = STREET_Y = −14), u = track distance along the line. Train-local z of anything = trainDistance − u.
 * Shaders bend positions with ns_bend; never store bent positions here.
 * All arrays are plain data (no THREE objects) so chunks can be generated anywhere and diffed cheaply.
 */

/** How a tube behaves electrically (drives shimmer / flicker in B's shader and in C's flake / glass tint). */
export type NeonFlicker =
  | 'steady'   // modern Kardashev-era emitters
  | 'hum60'    // old Showa-layer tube: imperceptible 60 Hz micro-shimmer (±3 %)
  | 'buzz'     // damaged tube: soft irregular dropouts
  | 'pulse';   // Cherenkov conduits / kinetic installations: slow breathing

export interface NeonZone {
  /** Track-space centre of the emitter (m). */
  x: number; y: number; u: number;
  /** Linear-RGB colour of the saturated outer glass (0..1, not premultiplied by intensity). */
  r: number; g: number; b: number;
  /** Radius of noticeable spill (m) — B's analytic area light and C's flake tint use it as the falloff range. */
  radius: number;
  /** Luminous intensity scale (HDR; ~1 = a shopfront sign, ~6 = a plaza installation, ~20 = a Cherenkov conduit). */
  intensity: number;
  /** 0..1 phase so neighbouring tubes never flicker in sync. */
  flickerPhase: number;
  flicker: NeonFlicker;
  /** Optional: emitter extent for area-light shading (m). 0 = point-like. */
  halfW?: number; halfH?: number;
  /** Optional facing (unit, horizontal) for one-sided signs; omitted = omnidirectional. */
  nx?: number; nz?: number;
}

export type SocketKind =
  | 'facade'     // vertical wall plane: blade signs, marquees, telemetry strips
  | 'roof'       // horizontal roof / setback mount: rooftop billboards, beacons
  | 'skybridge'  // anchor where a skybridge or cable meets a building
  | 'plaza'      // open ground / podium for kinetic Nonotak-style installations
  | 'arch'       // viaduct / bridge arch soffit
  | 'billboard'  // rooftop billboard on a scaffold (w × h = the board; c = foot of the board, n = the way it faces)
  | 'ledwall';   // flat facade area for a mid-size LED screen (megaAds.ts; the neon layout ignores both)

export interface BuildingSocket {
  kind: SocketKind;
  /** Track-space centre of the mount plane, ON the surface (B offsets its own geometry by its depth). */
  x: number; y: number; u: number;
  /** Outward unit normal of the surface in track space (facades: horizontal; roofs/plazas: (0,1,0); arch: (0,−1,0)).
   *  Convention: nz is the component along +u (direction of travel); train-local z points the other way (z = d − u). */
  nx: number; ny: number; nz: number;
  /** Usable plane size (m): width along the surface tangent, height along up (or depth for roofs). */
  width: number; height: number;
  /** Stable ids (deterministic from the seed) so B can hash its sign choice and C can correlate. */
  buildingId: number;
  archetype: ArchetypeId;
  /** Era layer for styling: Showa (old, buzzing tubes), Heisei, Kardashev (pristine). */
  era: 'showa' | 'heisei' | 'kardashev';
}

export type ArchetypeId =
  | 'deco-arcology'      // stepped neo-gothic / deco towers, chamfers, crowned spires
  | 'zakkyo-pencil'      // narrow Shinjuku mixed-use stacks, fire stairs, AC clusters
  | 'brutalist-mega'     // cantilevered ribbed megablocks, deep balconies
  | 'glass-monolith'     // curved glass-and-titanium corporate towers, exo-grid, sky gardens
  | 'energy-pylon'       // Kardashev III pylons / tether bases, truss buttresses
  | 'infrastructure'     // Shuto expressway / rail viaduct piers, gantries
  | 'capsule-stack'      // metabolist capsule towers
  | 'temple-podium'      // traditional roof podium with modern tower above
  | string;              // more archetypes may be added; consumers must tolerate unknown ids

/** Everything one streamed city chunk exports. Chunks are keyed by id and replaced wholesale when re-generated. */
export interface CityChunkExport {
  id: string;
  uStart: number;
  uEnd: number;
  sockets: BuildingSocket[];
  zones: NeonZone[];
}

/** Maximum nearest neon zones uploaded to shaders each frame (snow flakes, cabin glass, street thaw). */
export const NEON_UNIFORM_COUNT = 8;
