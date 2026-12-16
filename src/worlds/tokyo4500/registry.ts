
import { U } from '../../core/uniforms';
import { NEON_UNIFORM_COUNT, type BuildingSocket, type CityChunkExport, type NeonZone } from '../../types/tokyoLighting';

/**
 * Orchestrator-owned hand-off between the specialists (see src/types/tokyoLighting.ts).
 *  A calls publish()/retire() as city chunks stream in/out.
 *  B reads sockets()/zones() and calls uploadNearest() each frame (it may apply flicker to the intensities first).
 *  C reads the uniforms U.uNeonPos / U.uNeonCol only (never the arrays).
 */
const chunks = new Map<string, CityChunkExport>();
let version = 0;

export const TokyoRegistry = {
  publish(c: CityChunkExport) { chunks.set(c.id, c); version++; },
  retire(id: string) { if (chunks.delete(id)) version++; },
  clear() { chunks.clear(); version++; },
  /** Increments whenever the set of chunks changes (consumers can cache derived data). */
  get version() { return version; },
  chunks(): Iterable<CityChunkExport> { return chunks.values(); },
  *sockets(): Iterable<BuildingSocket> { for (const c of chunks.values()) yield* c.sockets; },
  *zones(): Iterable<NeonZone> { for (const c of chunks.values()) yield* c.zones; },

  /**
   * Upload the NEON_UNIFORM_COUNT zones nearest to a train-local point into U.uNeonPos (x, y, zLocal, radius) and
   * U.uNeonCol (rgb × intensity × flicker). `gain(z)` lets B apply its flicker model; default 1.
   * Allocation-free.
   */
  uploadNearest(d: number, px: number, py: number, pz: number, gain: (z: NeonZone) => number = () => 1) {
    const best = scratch;
    best.length = 0;
    for (const c of chunks.values()) {
      if (c.uEnd < d - 400 || c.uStart > d + 900) continue;
      for (const z of c.zones) {
        const dz = d - z.u - pz, dx = z.x - px, dy = z.y - py;
        const s = (dx * dx + dy * dy + dz * dz) / (z.radius * z.radius * Math.max(0.2, z.intensity));
        if (best.length < NEON_UNIFORM_COUNT) { best.push(z); keys[best.length - 1] = s; continue; }
        let wi = 0;
        for (let i = 1; i < best.length; i++) if (keys[i] > keys[wi]) wi = i;
        if (s < keys[wi]) { best[wi] = z; keys[wi] = s; }
      }
    }
    const pos = U.uNeonPos.value, col = U.uNeonCol.value;
    for (let i = 0; i < NEON_UNIFORM_COUNT; i++) {
      const z = best[i];
      if (!z) { pos[i].set(0, -1e4, 0, 0.001); col[i].setRGB(0, 0, 0); continue; }
      pos[i].set(z.x, z.y, d - z.u, z.radius);
      const k = z.intensity * gain(z);
      col[i].setRGB(z.r * k, z.g * k, z.b * k);
    }
  },
};
const scratch: NeonZone[] = [];
const keys = new Float32Array(NEON_UNIFORM_COUNT);

