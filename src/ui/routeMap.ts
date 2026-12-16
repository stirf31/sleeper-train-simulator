import { NEXT_BIOME } from '../types/world';
import type { EventBus } from '../core/EventBus';
import type { Biome, WorldEvent, WorldEventKind, WorldState } from '../types/world';
import { BIOME_NAMES, formatClock } from './journeyPrefs';

export interface RouteMapOptions {
  /** Track curvature (1/m) at track coordinate u — integrate it to draw the line's shape. */
  curvatureAt: (u: number) => number;
}

/** Landmark names on the map (kinds not listed are biome-only). */
export const FEATURE_NAMES: Partial<Record<WorldEventKind, string>> = {
  pass: 'Mountain Pass', caldera: 'Caldera Lake', forest: 'Forest Corridor', tunnel: 'Tunnel', gorge: 'Bridge',
  chalet: 'Chalet', station: 'Rural Station', crossing: 'Level Crossing',
  canyon: 'Shinjuku Canyon', shuto: 'Shuto Arches', avenue: 'Yurakucho Avenue', canal: 'Sumida Canal',
  arcology: 'Arcology Gate', bay: 'Tokyo Bay Tethers', portal: 'Portal',
  halt: 'Desert Halt', pylons: 'Pylon Corridor',
};
/** Subtle biome tints for the line (warm ivory base). */
const TINT: Partial<Record<WorldEventKind, string>> = {
  forest: '#8fae8a', open: '#d8cdb8', chalet: '#e8b77c', station: '#f0c27a', crossing: '#d98b6e',
  tunnel: '#6d6a72', foothills: '#a9b4c4', pass: '#b9cde6', caldera: '#4d7fc4', gorge: '#9fd2ee',
  // Tokyo 4500: neon cyan / violet / magenta; the portal is granite
  avenue: '#6fd8ff', canyon: '#9d8cff', shuto: '#ff5fd2', canal: '#4fe3d4', arcology: '#c48bff', bay: '#5aa8ff', portal: '#8e8882',
  // Desert Sand Sea: ochre and dusk sand
  erg: '#e0b47a', flats: '#ead2a4', pylons: '#c99a6a', halt: '#f2a65a',
};
const DASH: Partial<Record<WorldEventKind, number[]>> = { tunnel: [3, 3], portal: [7, 4] };
const NO_DASH: number[] = [];
const FONT = ' "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';

const CSS = `
.ns-map-btn { position: fixed; z-index: 11; right: max(14px, env(safe-area-inset-right)); top: calc(max(14px, env(safe-area-inset-top)) + var(--ns-map-off, 0px));
  width: 38px; height: 38px; border-radius: 12px; padding: 0; display: grid; place-items: center; cursor: pointer;
  color: #efe6d6; background: rgba(12,16,26,.42); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
  border: 1px solid rgba(255,230,190,.10); opacity: .62; transition: opacity .25s ease, border-color .25s ease, background .25s ease;
  pointer-events: auto; -webkit-tap-highlight-color: transparent; }
.ns-map-btn:hover, .ns-map-btn:focus-visible { opacity: .95; outline: none; border-color: rgba(255,200,140,.35); }
.ns-map-btn[aria-pressed="true"] { opacity: 1; border-color: rgba(255,200,140,.35); background: rgba(255,180,110,.12); color: #ffe3c2; }
.ns-map-btn svg { width: 19px; height: 19px; }
.ns-map { position: fixed; z-index: 11; right: max(14px, env(safe-area-inset-right)); top: calc(max(14px, env(safe-area-inset-top)) + var(--ns-map-off, 0px) + 46px);
  width: 240px; height: 300px; border-radius: 14px; overflow: hidden; pointer-events: none;
  background: rgba(12,16,26,.46); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
  border: 1px solid rgba(255,230,190,.08); color: #efe6d6; font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
  opacity: 1; transform: translateY(0); transition: opacity .35s ease, transform .35s ease, visibility 0s linear 0s; }
.ns-map.ns-hidden { opacity: 0; transform: translateY(-8px); visibility: hidden; transition: opacity .3s ease, transform .3s ease, visibility 0s linear .3s; }
.ns-map h3 { margin: 0; position: absolute; top: 9px; left: 12px; font-weight: normal; font-size: 10px; letter-spacing: .22em; text-transform: uppercase; opacity: .5; }
.ns-map canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
@media (max-width: 400px) { .ns-map { width: 184px; height: 236px; } .ns-map-btn { width: 34px; height: 34px; } .ns-map { top: calc(max(14px, env(safe-area-inset-top)) + var(--ns-map-off, 0px) + 42px); } }
`;

const ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<path d="M3.5 6.5 9 4.5l6 2 5.5-2v13l-5.5 2-6-2-5.5 2z"/><path d="M9 4.5v13M15 6.5v13" opacity=".55"/></svg>`;

const BEHIND = 4000, AHEAD = 10000, STEP = 40;
const N = (BEHIND + AHEAD) / STEP + 1;

/**
 * Minimal toggleable route map overlay: corner icon button (aria-pressed) or `M`. Hidden by default.
 * The line's true shape is integrated from the track curvature over −4 km…+10 km around the train, rotated so
 * the direction of travel is up and auto-fitted; segments are tinted by biome; upcoming landmarks are labelled
 * with their distance, all keyed to WorldState.train.trackDistance. Redraws only while visible, ≤ 10 Hz.
 * The panel is pointer-events: none (only the button takes input), so camera drags pass straight through.
 */
export class RouteMap {
  visible = false;
  private btn: HTMLButtonElement;
  private panel: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private acc = 1;
  private xs = new Float32Array(N);
  private ys = new Float32Array(N);
  private cssW = 0;
  private cssH = 0;
  private portalEv: WorldEvent = { kind: 'portal', start: Number.NaN, end: Number.NaN, seed: 0 };

  constructor(bus: EventBus, private state: WorldState, private schedule: WorldEvent[], private opts: RouteMapOptions) {
    void bus;
    if (!document.getElementById('ns-map-css')) {
      const st = document.createElement('style');
      st.id = 'ns-map-css';
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    // keep clear of the HUD's ?stats readout (top-right, ~3 lines)
    if (new URLSearchParams(location.search).has('stats')) document.documentElement.style.setProperty('--ns-map-off', '58px');
    this.btn = document.createElement('button');
    this.btn.type = 'button';
    this.btn.className = 'ns-map-btn';
    this.btn.title = 'Route map (M)';
    this.btn.setAttribute('aria-label', 'Route map');
    this.btn.setAttribute('aria-pressed', 'false');
    this.btn.innerHTML = ICON;
    this.btn.addEventListener('click', (e) => { e.stopPropagation(); this.toggle(); });
    this.btn.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.panel = document.createElement('div');
    this.panel.className = 'ns-map ns-hidden';
    this.panel.setAttribute('aria-hidden', 'true');
    this.panel.innerHTML = '<h3>Route</h3>';
    this.canvas = document.createElement('canvas');
    this.panel.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    document.body.append(this.btn, this.panel);
    window.addEventListener('keydown', (e) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.key === 'm' || e.key === 'M') this.toggle();
    });
  }

  toggle(on = !this.visible) {
    this.visible = on;
    this.panel.classList.toggle('ns-hidden', !on);
    this.panel.setAttribute('aria-hidden', String(!on));
    this.btn.setAttribute('aria-pressed', String(on));
    if (on) this.acc = 1; // draw on the next update
  }

  update(dt: number) {
    if (!this.visible) return;
    this.acc += dt;
    if (this.acc < 0.1 && dt > 0) return;
    this.acc = 0;
    this.draw();
  }

  private eventAt(u: number): WorldEvent | undefined {
    const s = this.schedule;
    // binary search: last event with start <= u
    let lo = 0, hi = s.length - 1, best = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (s[m].start <= u) { best = m; lo = m + 1; } else hi = m - 1; }
    const e = best >= 0 ? s[best] : undefined;
    if (e && u <= e.end) return e;
    // the committed portal is authoritative even if the schedule around it is being re-planned this frame
    const j = this.state.journey;
    if (u >= j.portalStart && u <= j.portalEnd) {
      this.portalEv.start = j.portalStart; this.portalEv.end = j.portalEnd;
      return this.portalEv;
    }
    return undefined;
  }

  /** The world on the far side of the portal (before its core: the other one; past it: the one we're in). */
  private portalTarget(e: WorldEvent): Biome {
    const b = this.state.journey.biome;
    const other: Biome = NEXT_BIOME[b];
    return this.state.train.trackDistance < (e.start + e.end) / 2 && !(this.state.journey.portalProgress > 0.5) ? other : b;
  }

  private draw() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.panel.clientWidth, h = this.panel.clientHeight;
    if (!w || !h) return;
    if (w !== this.cssW || h !== this.cssH || this.canvas.width !== Math.round(w * dpr)) {
      this.cssW = w; this.cssH = h;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    const c = this.ctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);

    // integrate heading along u from the train (heading 0 = straight up), both directions
    const d = this.state.train.trackDistance;
    const i0 = BEHIND / STEP;
    const xs = this.xs, ys = this.ys;
    xs[i0] = 0; ys[i0] = 0;
    let th = 0;
    for (let i = i0 + 1; i < N; i++) {
      const u = d + (i - i0 - 0.5) * STEP;
      th += this.opts.curvatureAt(u) * STEP;
      xs[i] = xs[i - 1] + Math.sin(th) * STEP;
      ys[i] = ys[i - 1] - Math.cos(th) * STEP;
    }
    th = 0;
    for (let i = i0 - 1; i >= 0; i--) {
      const u = d + (i - i0 + 0.5) * STEP;
      th -= this.opts.curvatureAt(u) * STEP;
      xs[i] = xs[i + 1] - Math.sin(th) * STEP;
      ys[i] = ys[i + 1] + Math.cos(th) * STEP;
    }
    // auto-fit (keep the train low in the panel so more of what's ahead shows)
    let minX = 0, maxX = 0, minY = 0, maxY = 0;
    for (let i = 0; i < N; i++) { minX = Math.min(minX, xs[i]); maxX = Math.max(maxX, xs[i]); minY = Math.min(minY, ys[i]); maxY = Math.max(maxY, ys[i]); }
    const padT = 30, padB = 34, padX = 18;
    const sc = Math.min((w - 2 * padX) / Math.max(400, maxX - minX), (h - padT - padB) / Math.max(400, maxY - minY));
    const ox = w / 2 - ((minX + maxX) / 2) * sc;
    const oy = padT + (h - padT - padB) / 2 - ((minY + maxY) / 2) * sc;
    const X = (i: number) => ox + xs[i] * sc, Y = (i: number) => oy + ys[i] * sc;

    c.lineCap = 'round';
    c.lineJoin = 'round';
    // faint casing
    c.strokeStyle = 'rgba(0,0,0,.35)';
    c.lineWidth = 4;
    c.beginPath();
    for (let i = 0; i < N; i++) (i ? c.lineTo(X(i), Y(i)) : c.moveTo(X(i), Y(i)));
    c.stroke();
    // biome-tinted runs (behind the train dimmer)
    c.lineWidth = 2;
    let i = 0;
    while (i < N - 1) {
      const e = this.eventAt(d + (i - i0) * STEP);
      const col = (e && TINT[e.kind]) || '#cfc4b0';
      const past = i < i0;
      let j = i + 1;
      while (j < N - 1 && (j < i0) === past && this.eventAt(d + (j - i0) * STEP) === e) j++;
      c.globalAlpha = past ? 0.32 : 0.85;
      c.strokeStyle = col;
      c.setLineDash((e && DASH[e.kind]) || NO_DASH);
      c.lineWidth = e?.kind === 'portal' ? 3.2 : 2;
      c.beginPath();
      c.moveTo(X(i), Y(i));
      for (let k = i + 1; k <= j; k++) c.lineTo(X(k), Y(k));
      c.stroke();
      i = j;
    }
    c.setLineDash([]);
    c.globalAlpha = 1;

    // upcoming landmarks
    c.lineWidth = 2;
    c.font = (w < 220 ? '10px' : '11px') + FONT;
    c.textBaseline = 'middle';
    let shown = 0;
    // the committed portal always gets a label (keeps one of the four slots for it)
    let portalPending = Number.isFinite(this.state.journey.portalStart) && this.state.journey.portalEnd >= d && this.state.journey.portalStart - d <= AHEAD;
    let lastY = Infinity;
    for (const e of this.schedule) {
      if (shown >= 4) break;
      if (e.kind === 'portal') portalPending = false;
      else if (portalPending && shown >= 3) continue;
      const base = FEATURE_NAMES[e.kind];
      if (!base || e.end < d) continue;
      const name = e.kind === 'portal' ? `Portal → ${BIOME_NAMES[this.portalTarget(e)]}` : base;
      const dist = e.start - d;
      if (dist > AHEAD) break;
      const k = Math.max(i0, Math.min(N - 1, Math.round(i0 + Math.max(0, dist) / STEP)));
      const px = X(k), py = Y(k);
      if (Math.abs(py - lastY) < 15) continue; // keep labels legible
      lastY = py;
      shown++;
      c.fillStyle = TINT[e.kind] ?? '#efe6d6';
      c.beginPath(); c.arc(px, py, 2.6, 0, Math.PI * 2); c.fill();
      const label = `${name} · ${dist <= 0 ? 'now' : dist < 1000 ? `${Math.round(dist / 10) * 10} m` : `${(dist / 1000).toFixed(1)} km`}`;
      const tw = c.measureText(label).width;
      const left = px + 8 + tw > w - 6;
      const tx = Math.max(5, Math.min(w - tw - 5, left ? px - 8 - tw : px + 8));
      c.fillStyle = 'rgba(8,10,16,.55)';
      c.fillRect(tx - 3, py - 7, tw + 6, 14);
      c.fillStyle = shown === 1 ? '#ffe3c2' : 'rgba(239,230,214,.78)';
      c.fillText(label, tx, py);
    }

    // the train: a small warm glowing marker, pointing up
    const tx0 = X(i0), ty0 = Y(i0);
    const g = c.createRadialGradient(tx0, ty0, 0, tx0, ty0, 13);
    g.addColorStop(0, 'rgba(255,200,130,.75)');
    g.addColorStop(1, 'rgba(255,170,90,0)');
    c.fillStyle = g;
    c.beginPath(); c.arc(tx0, ty0, 13, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#ffe9cc';
    c.beginPath(); c.moveTo(tx0, ty0 - 5.5); c.lineTo(tx0 + 3.6, ty0 + 3.5); c.lineTo(tx0 - 3.6, ty0 + 3.5); c.closePath(); c.fill();
    this.footer(c, w, h, d);
  }

  /** One-line telemetry: world · speed · time in world / duration · portal distance (drops parts that don't fit). */
  private footer(c: CanvasRenderingContext2D, w: number, h: number, d: number) {
    const j = this.state.journey;
    const kmh = Math.round(Math.max(0, this.state.train.velocity) * 3.6);
    const loop = j.journeyMode === 'loop';
    const dur = loop ? '∞' : formatClock(j.biomeDurationsSec[j.biome]);
    const ahead = j.portalStart - d;
    const portal = j.portalProgress > 0 ? 'in the portal' : Number.isFinite(ahead) && ahead > 0 ? `portal in ${(ahead / 1000).toFixed(1)} km` : '';
    const speed = j.trainSpeed <= 0 ? 'paused' : `${kmh} km/h ${j.trainSpeed.toFixed(2)}×`;
    const name = BIOME_NAMES[j.biome], time = `${formatClock(j.biomeElapsedSec)} / ${dur}`;
    c.font = (w < 220 ? '9.5px' : '10.5px') + FONT;
    c.textBaseline = 'middle';
    // most to least complete; the portal distance outranks the speed when space is short
    const tries = [[name, speed, time, portal], [name, time, portal], [name, portal || time], [portal || name]];
    let line = '';
    for (const t of tries) {
      line = t.filter(Boolean).join(' · ');
      if (c.measureText(line).width <= w - 20) break;
    }
    c.fillStyle = 'rgba(255,230,190,.08)';
    c.fillRect(10, h - 24, w - 20, 1);
    c.fillStyle = j.biome === 'tokyo4500' ? 'rgba(190,225,255,.78)' : j.biome === 'desert' ? 'rgba(242,206,150,.8)' : 'rgba(255,227,194,.75)';
    c.fillText(line, 10, h - 12);
  }
}
