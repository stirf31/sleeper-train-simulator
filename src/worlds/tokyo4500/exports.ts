import type { ArchetypeId, BuildingSocket, CityChunkExport, NeonFlicker, NeonZone, SocketKind } from '../../types/tokyoLighting';
import { TokyoRegistry } from './registry';

/**
 * Pooled per-cell export (sockets + light zones) published to TokyoRegistry when a city cell streams in and
 * retired when it streams out. Socket / zone objects are recycled (allocation only grows to the peak once).
 */
export class ChunkOut {
  readonly exp: CityChunkExport = { id: '', uStart: 0, uEnd: 0, sockets: [], zones: [] };
  private sp: BuildingSocket[] = [];
  private zp: NeonZone[] = [];
  private ns = 0;
  private nz = 0;
  live = false;

  begin(id: string, u0: number, u1: number) {
    this.exp.id = id; this.exp.uStart = u0; this.exp.uEnd = u1;
    this.exp.sockets.length = 0; this.exp.zones.length = 0;
    this.ns = 0; this.nz = 0;
  }

  socket(kind: SocketKind, x: number, y: number, u: number, nx: number, ny: number, nz: number, width: number, height: number,
    buildingId: number, archetype: ArchetypeId, era: BuildingSocket['era']) {
    if (width < 1 || height < 0.5) return;
    let s = this.sp[this.ns];
    if (!s) { s = { kind, x, y, u, nx, ny, nz, width, height, buildingId, archetype, era }; this.sp.push(s); }
    this.ns++;
    s.kind = kind; s.x = x; s.y = y; s.u = u; s.nx = nx; s.ny = ny; s.nz = nz; s.width = width; s.height = height;
    s.buildingId = buildingId; s.archetype = archetype; s.era = era;
    this.exp.sockets.push(s);
  }

  zone(x: number, y: number, u: number, r: number, g: number, b: number, radius: number, intensity: number, phase: number,
    flicker: NeonFlicker, halfW = 0, halfH = 0, nx?: number, nz?: number) {
    let z = this.zp[this.nz];
    if (!z) { z = { x, y, u, r, g, b, radius, intensity, flickerPhase: phase, flicker }; this.zp.push(z); }
    this.nz++;
    z.x = x; z.y = y; z.u = u; z.r = r; z.g = g; z.b = b; z.radius = radius; z.intensity = intensity;
    z.flickerPhase = phase; z.flicker = flicker; z.halfW = halfW; z.halfH = halfH; z.nx = nx; z.nz = nz;
    this.exp.zones.push(z);
  }

  publish() {
    if (this.exp.sockets.length === 0 && this.exp.zones.length === 0) { this.live = false; return; }
    TokyoRegistry.publish(this.exp);
    this.live = true;
  }
  retire() {
    if (this.live) TokyoRegistry.retire(this.exp.id);
    this.live = false;
  }
}

/** One ChunkOut per ring slot. */
export class ChunkRing {
  private outs: ChunkOut[];
  constructor(readonly prefix: string, readonly cells: number) { this.outs = Array.from({ length: cells }, () => new ChunkOut()); }
  of(k: number): ChunkOut { return this.outs[((k % this.cells) + this.cells) % this.cells]; }
  drop(k: number) { this.of(k).retire(); }
  clear() { for (const o of this.outs) o.retire(); }
}
