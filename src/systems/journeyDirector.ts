import type { EventBus } from '../core/EventBus';
import { hash2, mulberry32, damp, smoothstep, clamp } from '../core/random';
import { NEXT_BIOME, type Biome, type WorldEvent, type WorldEventKind, type WorldState, type WorldSystem } from '../types/world';
import { LENGTHS, MOUNTAINS, OPENING } from './environment';

/**
 * Journey Director — owns the route.
 *  - Streams the track schedule as a sliding window (≈ 9 km ahead, 3 km behind), generated deterministically
 *    from (seed, biome epoch, chunk index) so a journey never repeats and memory never grows.
 *  - Continuous mode: when the time left in the current biome, at the current speed, maps onto a point beyond the
 *    fog horizon (or ~20 s out, whichever is further), it commits a long, bending granite PORTAL tunnel so that the
 *    train reaches the portal's dark core when the biome's duration runs out. At the core (tunnelFactor ≈ 1) the
 *    biome swaps; biomeBlend crossfades sky / fog / snowfall / surfaces / glass across the bore's middle third.
 *  - Loop mode: no portals; a committed-but-unreached portal is cancelled (or, if already too close to cancel
 *    unseen, ridden through without a swap).
 */

const AHEAD = 9000;
/** Sights for "next sight" (the plain stretches between them are skipped). */
const SIGHTS = new Set<WorldEventKind>(['station', 'halt', 'gorge', 'pass', 'caldera', 'chalet', 'crossing', 'tunnel', 'portal',
  'canyon', 'shuto', 'canal', 'arcology', 'bay', 'pylons']);
/** Landing lead before a sight / a tunnel mouth (m): enough to watch it come up. */
const LEAD_SIGHT = 300, LEAD_TUNNEL = 200;
const BEHIND = 3000;
/** Never re-plan the route closer than this: it must happen beyond the fully-fogged horizon (0.85 × 3400 m). */
const COMMIT_MIN = 3000;
const PORTAL_LEN = 1250;
/** Seconds before a biome's time is up within which the portal may be planned. */
const PLAN_WINDOW = 180;
const SPECIAL: ReadonlySet<WorldEventKind> = new Set(['gorge', 'station', 'crossing', 'bridge', 'tunnel', 'portal', 'pass', 'caldera', 'foothills', 'halt']);

/** One stretch of country for a biome: deterministic in (seed, epoch, index). */
function chunk(biome: Biome, seed: number, epoch: number, index: number, out: [WorldEventKind, number][]) {
  out.length = 0;
  const r = mulberry32((hash2(index, epoch, seed + (biome === 'tokyo4500' ? 7919 : biome === 'desert' ? 4421 : 0)) * 4294967296) | 0);
  const len = (k: WorldEventKind) => { const [a, b] = LENGTHS[k]; return a + r() * (b - a); };
  if (biome === 'hokkaido') {
    let lastSt = -1e9, tail = 1e9;   // distance from the last lowland station to the mountain section
    if (index === 0 && epoch === 0) { for (const e of OPENING) out.push([e[0], e[1]]); }
    else {
      // Lowland stretch, laid out by distance: country events from a bag, and a station every 2.5–4 km (none
      // straight after a tunnel, no tunnel straight after one), then the mountain section.
      const bag: WorldEventKind[] = ['forest', 'forest', 'forest', 'open', 'chalet', 'crossing', 'tunnel', 'forest', 'open'];
      let last: WorldEventKind = 'foothills';
      let since = 2;
      const lowland = 4800 + r() * 2600;
      let acc = 0, nextStation = 150 + r() * 450;
      lastSt = -1e9;
      while (acc < lowland) {
        let k: WorldEventKind;
        if (acc >= nextStation && last !== 'tunnel') {
          k = 'station';
          lastSt = acc;
          nextStation = acc + 2500 + r() * 1500;
        } else {
          k = bag[Math.floor(r() * bag.length)];
          if (k === last && k !== 'forest') k = 'forest';
          if (k === 'tunnel' && (since < 4 || last === 'station' || nextStation - acc < 700)) k = 'forest';
          if (k === 'crossing' && last === 'tunnel') k = 'open';
        }
        since = k === 'tunnel' ? 0 : since + 1;
        const l = len(k);
        out.push([k, l]);
        acc += l;
        last = k;
      }
      tail = acc - lastSt;
    }
    const scale = index === 0 && epoch === 0 ? 1 : 0.85 + r() * 0.35;
    // a halt in the foothills before the climb keeps the 2.5–4 km rhythm going through the mountain section
    MOUNTAINS.forEach(([k, l], i) => {
      out.push([k, k === 'gorge' ? l : l * scale]);
      // (after the foothills, or — when the last lowland station was close — after the first pass)
      const early = tail + MOUNTAINS[0][1] * scale > 2300;
      if ((i === 0 && early) || (i === 1 && !early)) out.push(['station', len('station')]);
    });
    return;
  }
  if (biome === 'desert') {
    // Desert Sand Sea, laid out by distance: long rolling erg, sand flats and the pylon corridor, with a remote halt
    // every 2.5–4 km (as in Hokkaido) — never back to back, and the first one a little way in
    const bag: WorldEventKind[] = ['erg', 'erg', 'flats', 'pylons', 'erg', 'flats'];
    let last: WorldEventKind = 'halt';
    const stretch = 6500 + r() * 3000;
    let acc = 0, nextHalt = 700 + r() * 1200;
    while (acc < stretch) {
      let k: WorldEventKind;
      if (acc >= nextHalt) { k = 'halt'; nextHalt = acc + 2500 + r() * 1500; }
      else {
        k = bag[Math.floor(r() * bag.length)];
        if (k === last && k !== 'erg') k = 'erg';
      }
      const l = len(k);
      out.push([k, l]);
      acc += l;
      last = k;
    }
    return;
  }
  // Tokyo 4500: avenues and canyons with set pieces between; no two set pieces in a row
  const sets: WorldEventKind[] = ['shuto', 'canal', 'arcology', 'bay'];
  const n = 4 + Math.floor(r() * 3);
  let lastSet: WorldEventKind | '' = '';
  for (let i = 0; i < n; i++) {
    out.push([r() < 0.55 ? 'canyon' : 'avenue', 0]);
    out[out.length - 1][1] = len(out[out.length - 1][0]);
    let k = sets[Math.floor(r() * sets.length)];
    if (k === lastSet) k = sets[(sets.indexOf(k) + 1) % sets.length];
    lastSet = k;
    out.push([k, len(k)]);
  }
}

export class JourneyDirector implements WorldSystem {
  readonly name = 'journey';
  private epoch = 0;
  private index = 0;
  private genBiome: Biome = 'hokkaido';
  private tail = 0;
  private buf: [WorldEventKind, number][] = [];
  private portal?: WorldEvent;
  /** Biome on the far side of the committed portal (null: ride through without swapping). */
  private portalTo: Biome | null = null;
  private swapped = false;
  private blendFrom = 0;
  private desertFrom = 0;
  private resumeSpeed = 1;
  /** Called after an instant world switch so systems can re-seed their instance fields. */
  onReset?: () => void;

  constructor(private bus: EventBus, private state: WorldState, readonly schedule: WorldEvent[], private seed: number) {
    const j = state.journey;
    bus.on('journey:speed', ({ trainSpeed }) => {
      j.trainSpeed = clamp(trainSpeed, 0, 2.5);
      if (j.trainSpeed > 0) this.resumeSpeed = j.trainSpeed;
    });
    bus.on('journey:mode', ({ mode }) => { j.journeyMode = mode; if (mode === 'loop') this.cancelPortal(); });
    bus.on('journey:durations', (dd) => {
      if (dd.hokkaido) j.biomeDurationsSec.hokkaido = dd.hokkaido;
      if (dd.tokyo4500) j.biomeDurationsSec.tokyo4500 = dd.tokyo4500;
      if (dd.desert) j.biomeDurationsSec.desert = dd.desert;
    });
    bus.on('journey:advance', ({ seconds }) => {
      j.biomeElapsedSec += Math.max(0, seconds);
      // "next chapter": if that used up the biome, cut (behind a dip to black) to the approach of the portal
      if (j.journeyMode !== 'continuous' || j.biomeElapsedSec < j.biomeDurationsSec[j.biome] - 1) return;
      bus.emit('fade:request', { durationMs: 1600, midpoint: () => {
        if (!this.portal) this.planPortal(true);
        const p = this.portal;
        if (p && state.train.trackDistance < p.start - 260) { state.train.trackDistance = p.start - 260; this.onReset?.(); }
      } });
    });
    bus.on('journey:skip', ({ to }) => this.skip(to));
    bus.on('journey:start-biome', ({ biome }) => {
      j.startBiome = biome;
      if (biome === j.biome && !this.portal) return;
      bus.emit('fade:request', { durationMs: 1400, midpoint: () => this.reset(biome) });
    });
  }

  /** Pause toggles to 0 and back to the last speed. */
  togglePause() {
    const j = this.state.journey;
    this.bus.emit('journey:speed', { trainSpeed: j.trainSpeed > 0 ? 0 : this.resumeSpeed || 1 });
  }

  /**
   * Skip ahead to just before the next sight (station / halt / bridge / pass / landmark / tunnel …) or the next tunnel
   * mouth (ordinary tunnel or the portal), behind a dip to black. Never crosses a portal: a target beyond it lands at
   * the portal instead. The skipped distance counts toward the chapter's time (capped short of its end, so a skip
   * never forces the portal early); the route is planned further ahead if nothing suitable is in it yet.
   */
  private skip(to: 'sight' | 'tunnel') {
    const s = this.state, j = s.journey, d = s.train.trackDistance;
    const lead = to === 'sight' ? LEAD_SIGHT : LEAD_TUNNEL;
    const want = (k: WorldEventKind) => (to === 'sight' ? SIGHTS.has(k) : k === 'tunnel' || k === 'portal');
    const find = () => this.schedule.find((e) => want(e.kind) && e.start - lead > d + 20 && (!this.portal || e.start <= this.portal.start));
    let e = find();
    for (let i = 0; !e && !this.portal && i < 4; i++) { this.fill(d, AHEAD * (i + 2)); e = find(); }
    if (!e && this.portal && this.portal.start - lead > d + 20) e = this.portal;
    if (!e) {
      this.bus.emit('journey:skipped', { to, reason: this.portal ? (this.portal.start - d < lead + 400 ? 'portal-near' : 'portal') : 'none' });
      return;
    }
    const target = e;
    this.bus.emit('fade:request', { durationMs: 1200, midpoint: () => {
      const d0 = s.train.trackDistance, d1 = Math.max(d0, target.start - lead);
      const v = 19 * Math.max(j.trainSpeed, 0.25);
      const left = j.biomeDurationsSec[j.biome] - j.biomeElapsedSec;
      j.biomeElapsedSec += Math.max(0, Math.min((d1 - d0) / v, left - 30));
      s.train.trackDistance = d1;
      this.onReset?.();
      this.bus.emit('journey:skipped', { to, kind: target.kind });
    } });
  }

  /** Rebuild the route around the train for `biome`, instantly (behind a dip to black). */
  reset(biome: Biome) {
    const j = this.state.journey;
    const d = this.state.train.trackDistance;
    this.schedule.length = 0;
    this.epoch++;
    this.index = 0;
    this.genBiome = biome;
    this.portal = undefined;
    this.portalTo = null;
    j.portalStart = j.portalEnd = Number.NaN;
    j.portalProgress = 0;
    j.biome = biome;
    j.biomeBlend = biome === 'tokyo4500' ? 1 : 0;
    j.desertBlend = biome === 'desert' ? 1 : 0;
    j.biomeElapsedSec = 0;
    this.tail = this.epoch === 1 && biome === 'hokkaido' ? 260 : d - BEHIND;
    // the first stretch around the train must not open on a set piece (station / gorge / tunnel)
    if (this.tail < d + 400) { this.push(biome === 'tokyo4500' ? 'avenue' : biome === 'desert' ? 'erg' : 'forest', d + 400 - this.tail); }
    this.fill(d);
    this.bus.emit('journey:biome', { biome });
    this.onReset?.();
  }

  private push(kind: WorldEventKind, len: number) {
    const e: WorldEvent = { kind, start: this.tail, end: this.tail + len, seed: (hash2(Math.floor(this.tail), this.epoch, this.seed) * 1e9) | 0 };
    this.schedule.push(e);
    this.tail = e.end;
    return e;
  }

  private fill(d: number, ahead = AHEAD) {
    while (this.tail < d + ahead) {
      chunk(this.genBiome, this.seed, this.epoch, this.index++, this.buf);
      for (const [k, l] of this.buf) this.push(k, l);
    }
    // drop what is far behind (in place: everyone holds this array by reference)
    let n = 0;
    while (n < this.schedule.length - 1 && this.schedule[n].end < d - BEHIND) n++;
    if (n) this.schedule.splice(0, n);
  }

  /** Cut the route at `u` (moved past any set piece in the way), returning the new tail. */
  private truncateAt(u: number): number {
    const sch = this.schedule;
    let i = sch.findIndex((e) => e.end > u);
    if (i < 0) return this.tail;
    while (i < sch.length && SPECIAL.has(sch[i].kind) && sch[i].start < u) { u = sch[i].end; i++; }
    if (i < sch.length && sch[i].start < u) { sch[i].end = u; i++; }
    sch.length = i;
    this.tail = sch.length ? sch[sch.length - 1].end : u;
    return this.tail;
  }

  private commitPortal(at: number, to: Biome) {
    this.truncateAt(at);
    this.portal = this.push('portal', PORTAL_LEN);
    this.portalTo = to;
    this.swapped = false;
    this.blendFrom = this.state.journey.biomeBlend;
    this.desertFrom = this.state.journey.desertBlend;
    this.genBiome = to;
    this.epoch++;
    this.index = 0;
    const j = this.state.journey;
    j.portalStart = this.portal.start;
    j.portalEnd = this.portal.end;
  }

  /** Time- & speed-aware: place the portal so its core is reached as the biome's time runs out — but never
   *  closer than the fog horizon (re-planning must stay unseen), so very short remaining times arrive a little late. */
  private planPortal(force: boolean) {
    const s = this.state, j = s.journey, d = s.train.trackDistance;
    const left = j.biomeDurationsSec[j.biome] - j.biomeElapsedSec;
    const v = Math.max(s.train.velocity, 19 * Math.max(j.trainSpeed, 0.25)); // paused: plan as if crawling
    const coreAt = d + Math.max(left, 20) * v;
    // never commit earlier than PLAN_WINDOW before the deadline: a crawling train would otherwise lock in a portal
    // minutes ahead and then arrive far too early if the speed is raised (late is gentler than early)
    if (!force && (coreAt - PORTAL_LEN / 2 > d + COMMIT_MIN || left > PLAN_WINDOW)) return;
    this.commitPortal(Math.max(coreAt - PORTAL_LEN / 2, d + COMMIT_MIN), NEXT_BIOME[j.biome]);
  }

  private cancelPortal() {
    const p = this.portal;
    if (!p || this.swapped) return;
    const d = this.state.train.trackDistance;
    this.genBiome = this.state.journey.biome;
    this.epoch++;
    this.index = 0;
    if (p.start > d + COMMIT_MIN) {
      // still beyond the fog: re-plan as if it never existed
      this.truncateAt(p.start);
      this.portal = undefined;
      this.state.journey.portalStart = this.state.journey.portalEnd = Number.NaN;
    } else {
      // visible already: ride through it as an ordinary tunnel, and come out where we went in
      this.portalTo = null;
      this.truncateAt(p.end);
    }
  }

  update(s: WorldState): void {
    const j = s.journey;
    const d = s.train.trackDistance;
    if (!this.schedule.length) this.reset(j.biome);
    // pacing: the train eases toward cruise × speed (environment sets the cruise; train damps)
    if (s.train.velocity > 0.5) j.biomeElapsedSec += s.dt;

    // continuous journey: plan the portal so its dark core arrives when the biome's time is up
    if (j.journeyMode === 'continuous' && !this.portal) this.planPortal(false);

    // inside the portal: progress, swap at the dark core, crossfade across its middle third
    const p = this.portal;
    if (p) {
      j.portalProgress = clamp((d - p.start) / (p.end - p.start), 0, 1);
      const core = (p.start + p.end) / 2;
      if (!this.swapped && this.portalTo && d >= core && (s.atmosphere.tunnelFactor > 0.98 || d > core + 60)) {
        this.swapped = true;
        j.biome = this.portalTo;
        j.biomeElapsedSec = 0;
        this.bus.emit('journey:biome', { biome: j.biome });
      }
      if (this.portalTo) {
        // the look crossfades across the bore's middle third — all of it in near-total darkness
        const k = smoothstep(0.34, 0.66, j.portalProgress);
        j.biomeBlend = this.blendFrom + ((this.portalTo === 'tokyo4500' ? 1 : 0) - this.blendFrom) * k;
        j.desertBlend = this.desertFrom + ((this.portalTo === 'desert' ? 1 : 0) - this.desertFrom) * k;
      } else this.settleBlend(s);
      if (d > p.end + 50) {
        this.portal = undefined;
        this.portalTo = null;
        j.portalProgress = 0;
        j.portalStart = j.portalEnd = Number.NaN;
      }
    } else this.settleBlend(s);
    this.fill(d);
  }

  private settleBlend(s: WorldState) {
    const j = s.journey;
    j.biomeBlend = damp(j.biomeBlend, j.biome === 'tokyo4500' ? 1 : 0, 2, s.dt);
    j.desertBlend = damp(j.desertBlend, j.biome === 'desert' ? 1 : 0, 2, s.dt);
  }
}
