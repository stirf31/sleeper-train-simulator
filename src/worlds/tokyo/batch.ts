import * as THREE from 'three';

/**
 * One InstancedMesh = one draw call. Slots come from a free-list pool (plus optional fixed ranges reserved first),
 * so any cell can hold any mix of archetypes; mesh.count is the high-water mark.
 * Matrices are written directly (yaw-only rotation + non-uniform scale) in floating-origin space:
 * instance z = anchor − u, so a rebase only shifts every z by the anchor delta.
 * Per-instance data: aI / aJ (vec4 each).
 */
export class Batch {
  readonly mesh: THREE.InstancedMesh;
  readonly aI: THREE.InstancedBufferAttribute;
  readonly aJ: THREE.InstancedBufferAttribute;
  private arr: Float32Array;
  private used = 0;
  private free: Int32Array;
  private nFree = 0;
  private dirtyLo = Infinity;
  private dirtyHi = -1;
  /** Live instances (for stats). */
  live = 0;

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, readonly capacity: number, name: string) {
    this.aI = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.aJ = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    geo.setAttribute('aI', this.aI);
    geo.setAttribute('aJ', this.aJ);
    this.mesh = new THREE.InstancedMesh(geo, mat, capacity);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.aI.setUsage(THREE.DynamicDrawUsage);
    this.aJ.setUsage(THREE.DynamicDrawUsage);
    this.arr = this.mesh.instanceMatrix.array as Float32Array;
    this.arr.fill(0);
    this.free = new Int32Array(capacity);
  }

  /** Reserve `n` consecutive fixed slots (call before any take); returns the first slot. */
  alloc(n: number): number {
    const s = this.used;
    this.used = Math.min(this.capacity, this.used + n);
    this.mark(s); this.mark(this.used - 1);
    return s;
  }
  /** A pooled slot, or −1 when the batch is full. */
  take(): number {
    if (this.nFree > 0) { this.live++; return this.free[--this.nFree]; }
    if (this.used >= this.capacity) return -1;
    this.live++;
    return this.used++;
  }
  give(i: number) { this.hide(i); this.free[this.nFree++] = i; this.live--; }

  private mark(i: number) {
    if (i < this.dirtyLo) this.dirtyLo = i;
    if (i > this.dirtyHi) this.dirtyHi = i;
  }

  /** Instance: base centre (x, y, z), scale (sx, sy, sz), yaw (rad). */
  set(i: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw: number,
    a0: number, a1: number, a2: number, a3: number, b0 = 0, b1 = 0, b2 = 0, b3 = 0) {
    const m = this.arr, o = i * 16;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    m[o] = c * sx; m[o + 1] = 0; m[o + 2] = -s * sx; m[o + 3] = 0;
    m[o + 4] = 0; m[o + 5] = sy; m[o + 6] = 0; m[o + 7] = 0;
    m[o + 8] = s * sz; m[o + 9] = 0; m[o + 10] = c * sz; m[o + 11] = 0;
    m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
    const A = this.aI.array as Float32Array, B = this.aJ.array as Float32Array, p = i * 4;
    A[p] = a0; A[p + 1] = a1; A[p + 2] = a2; A[p + 3] = a3;
    B[p] = b0; B[p + 1] = b1; B[p + 2] = b2; B[p + 3] = b3;
    this.mark(i);
  }

  hide(i: number) {
    const o = i * 16;
    for (let k = 0; k < 16; k++) this.arr[o + k] = 0;
    this.mark(i);
  }
  hideRange(i0: number, n: number) { for (let i = i0; i < i0 + n; i++) this.hide(i); }

  /** Floating-origin rebase: z' = z + delta for every live instance. */
  shift(delta: number) {
    const m = this.arr;
    for (let i = 0; i < this.used; i++) if (m[i * 16 + 15] !== 0) m[i * 16 + 14] += delta;
    if (this.used) { this.mark(0); this.mark(this.used - 1); }
  }

  /** Upload only the touched slot range. */
  flush() {
    if (this.dirtyHi < 0) return;
    const lo = this.dirtyLo, n = this.dirtyHi - lo + 1;
    const im = this.mesh.instanceMatrix;
    im.clearUpdateRanges(); im.addUpdateRange(lo * 16, n * 16); im.needsUpdate = true;
    for (const a of [this.aI, this.aJ]) { a.clearUpdateRanges(); a.addUpdateRange(lo * 4, n * 4); a.needsUpdate = true; }
    this.mesh.count = this.used;
    this.dirtyLo = Infinity; this.dirtyHi = -1;
  }
}

/** Filling a cell: emit instances through ctx.put only. */
export interface CellSink { (k: number, ctx: CellCtx): void }

/** Per-cell slot bookkeeping (encoded batch << 20 | slot), released wholesale when the cell is regenerated. */
export class CellCtx {
  k = 0;
  anchor = 0;
  private lists: Int32Array[];
  private counts: Int32Array;
  private ring = 0;
  constructor(readonly batches: Batch[], readonly cells: number, readonly maxPerCell: number) {
    this.lists = Array.from({ length: cells }, () => new Int32Array(maxPerCell));
    this.counts = new Int32Array(cells);
  }
  begin(k: number, anchor: number) {
    this.k = k; this.anchor = anchor;
    this.ring = ((k % this.cells) + this.cells) % this.cells;
    const L = this.lists[this.ring];
    for (let i = 0; i < this.counts[this.ring]; i++) this.batches[L[i] >>> 20].give(L[i] & 0xfffff);
    this.counts[this.ring] = 0;
  }
  /** Emit an instance into batch b at track coordinate u (z = anchor − u). Returns false when full. */
  put(b: number, x: number, y: number, u: number, sx: number, sy: number, sz: number, yaw: number,
    a0: number, a1: number, a2: number, a3: number, b0 = 0, b1 = 0, b2 = 0, b3 = 0): boolean {
    const r = this.ring;
    if (this.counts[r] >= this.maxPerCell) return false;
    const s = this.batches[b].take();
    if (s < 0) return false;
    this.lists[r][this.counts[r]++] = (b << 20) | s;
    this.batches[b].set(s, x, y, this.anchor - u, sx, sy, sz, yaw, a0, a1, a2, a3, b0, b1, b2, b3);
    return true;
  }
}

export class CellRing {
  readonly ctx: CellCtx;
  private k0 = Number.NaN; // first live cell
  readonly cells: number;
  private kOf: Float64Array;
  constructor(readonly len: number, readonly behind: number, readonly ahead: number, batches: Batch[], maxPerCell: number,
    private fill: CellSink, private drop?: (k: number) => void) {
    this.cells = Math.ceil((behind + ahead) / len) + 2;
    this.ctx = new CellCtx(batches, this.cells, maxPerCell);
    this.kOf = new Float64Array(this.cells).fill(Number.NaN);
  }

  private gen(k: number, anchor: number) {
    const ri = ((k % this.cells) + this.cells) % this.cells;
    if (!Number.isNaN(this.kOf[ri]) && this.drop) this.drop(this.kOf[ri]);
    this.kOf[ri] = k;
    this.ctx.begin(k, anchor);
    this.fill(k, this.ctx);
  }

  /** Slide the window to the train distance d; `force` regenerates every live cell (schedule edited). */
  update(d: number, anchor: number, force: boolean) {
    const k0 = Math.floor((d - this.behind) / this.len);
    if (force || Number.isNaN(this.k0) || Math.abs(k0 - this.k0) >= this.cells) {
      for (let k = k0; k < k0 + this.cells; k++) this.gen(k, anchor);
    } else if (k0 > this.k0) {
      for (let k = this.k0 + this.cells; k < k0 + this.cells; k++) this.gen(k, anchor);
    } else if (k0 < this.k0) {
      for (let k = k0; k < this.k0; k++) this.gen(k, anchor);
    }
    this.k0 = k0;
  }
}
