import { isTokyoKind, type WorldEvent } from '../../types/world';
import type { Batch } from './batch';
import { h01, type Sched } from './common';

/** A magnetic guideway running along an event, 60–120 m up, carrying silent pods. */
export interface Lane { x: number; y: number; dir: number; speed: number; pods: number }

/** Lanes are a pure function of the event (no cache: the schedule window is edited in place). */
export function laneCount(e: WorldEvent): number {
  if (!isTokyoKind(e.kind)) return 0;
  const base = e.kind === 'canal' ? 1 : e.kind === 'avenue' || e.kind === 'arcology' || e.kind === 'bay' ? 2 : 1;
  return base + (h01(e.seed, 90, 5) < 0.3 ? 1 : 0);
}
export function laneOf(e: WorldEvent, i: number, out: Lane): Lane {
  const r = (j: number) => h01(e.seed, 100 + i * 10 + j, 5);
  const side = i % 2 === 0 ? (r(0) < 0.5 ? 1 : -1) : (h01(e.seed, 100, 5) < 0.5 ? -1 : 1);
  out.x = side * (120 + 300 * r(1));
  out.y = 70 + 70 * r(2);
  out.dir = r(3) < 0.5 ? 1 : -1;
  out.speed = 45 + 40 * r(4);
  out.pods = Math.max(2, Math.round((e.end - e.start) / (160 + 120 * r(5))));
  return out;
}

const lane: Lane = { x: 0, y: 0, dir: 1, speed: 1, pods: 0 };

/** Pods own a fixed slot range of the box batch and are re-placed every frame (cheap: ≤ 64 matrices). */
export class Pods {
  readonly slot0: number;
  constructor(private batch: Batch, private n: number) { this.slot0 = batch.alloc(n); }

  update(sch: Sched, d: number, anchor: number, time: number, behind: number, ahead: number) {
    let s = 0;
    const ev = sch.ev;
    for (let ei = 0; ei < ev.length && s < this.n; ei++) {
      const e = ev[ei];
      if (e.end < d - behind || e.start > d + ahead) continue;
      const nl = laneCount(e);
      const L = e.end - e.start;
      for (let li = 0; li < nl && s < this.n; li++) {
        laneOf(e, li, lane);
        for (let p = 0; p < lane.pods && s < this.n; p++) {
          let f = (h01(e.seed, li * 97 + p, 6) + (p / lane.pods) + lane.dir * time * lane.speed / L) % 1;
          if (f < 0) f += 1;
          const u = e.start + f * L;
          if (u < d - behind || u > d + ahead) continue;
          // fade in/out at the lane ends by shrinking (no pop)
          const edge = Math.min(1, (u - e.start) / 40, (e.end - u) / 40);
          if (edge <= 0.02) continue;
          // infrastructure atlas: code 5, flag 5 (lit pod), module 7 (POD)
          this.batch.set(this.slot0 + s, lane.x, lane.y - 3.4, anchor - u, 3 * edge, 2.4 * edge, 11 * edge, 0,
            (e.seed + p) & 4095, 5, 1.6, 2, 5, 3, 0, 7);
          s++;
        }
      }
    }
    for (; s < this.n; s++) this.batch.hide(this.slot0 + s);
  }

  /** Lights candidates of the nearest pods are not pushed (they're small and fast); see collectLights. */
}
