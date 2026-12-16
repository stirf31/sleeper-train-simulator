import type { EventBus } from '../core/EventBus';
import type { Biome, JourneyMode, WorldEventKind, WorldState } from '../types/world';
import { FEATURE_NAMES } from './routeMap';
import { BIOME_NAMES, formatClock as fmt, saveJourneyPrefs } from './journeyPrefs';
import { ICON, JOURNEY_CSS, PAUSE, PLAY } from './journeyHudStyles';

const DURATIONS = [120, 300, 600, 900, 1800];
const PRESETS: [number, string][] = [[0.25, 'Slow'], [1, 'Cruise'], [2, 'Fast']];
const MAX_SPEED = 2.5;

const durLabel = (s: number) => (s % 60 === 0 ? `${s / 60} min` : `${(s / 60).toFixed(1)} min`);
const round = (v: number) => Math.round(v * 100) / 100;

/**
 * Collapsible journey / pacing drawer (J): train speed, start world, continuous vs loop, per-world durations,
 * progress toward the next portal tunnel, "Next chapter". Collapsed by default; a compass button sits left of the
 * route-map button. Writes only through bus events; saves prefs on every change. update() is ≤ 10 Hz, allocation-free
 * while nothing changes (only changed values are formatted and written).
 */
export class JourneyHud {
  open = false;
  private btn = document.createElement('button');
  private el = document.createElement('div');
  private toastEl = document.createElement('div');
  private q = <T extends HTMLElement>(sel: string) => this.el.querySelector(sel) as T;
  private nameEl!: HTMLElement; private subEl!: HTMLElement; private kmhEl!: HTMLElement; private progEl!: HTMLElement;
  private barEl!: HTMLElement; private slider!: HTMLInputElement; private pauseBtn!: HTMLButtonElement; private nextBtn!: HTMLButtonElement;
  private chips: [number, HTMLButtonElement][] = [];
  private modeBtns: [JourneyMode, HTMLButtonElement][] = [];
  private biomeBtns: [Biome, HTMLButtonElement][] = [];
  private durSel = {} as Record<Biome, HTMLSelectElement>;
  private last = -1e9;
  private lastInput = -1e9;
  private resume = 1;
  private dragging = false;
  /** Requested speed (shown until the director echoes it in state). */
  private wanted = Number.NaN;
  private c = { kmh: -1, speed: -1, biome: '', sec: -1, prog: -1, txt: '', mode: '', start: '', durH: -1, durT: -1, durD: -1, next: -1 };
  private toastT = 0;

  constructor(private bus: EventBus, private state: WorldState) {
    if (!document.getElementById('ns-jr-css')) {
      const st = document.createElement('style');
      st.id = 'ns-jr-css';
      st.textContent = JOURNEY_CSS;
      document.head.appendChild(st);
    }
    const b = this.btn;
    b.type = 'button';
    b.className = 'ns-jr-btn';
    b.title = 'Journey (J)';
    b.setAttribute('aria-label', 'Journey settings');
    b.setAttribute('aria-expanded', 'false');
    b.setAttribute('aria-controls', 'ns-journey');
    b.innerHTML = ICON;
    b.addEventListener('click', (e) => { e.stopPropagation(); this.toggle(); });
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.toastEl.className = 'ns-jr-toast';
    this.toastEl.setAttribute('role', 'status');
    this.build();
    document.body.append(b, this.el, this.toastEl);
    window.addEventListener('keydown', this.onKey);
    bus.on('journey:biome', () => { this.last = -1e9; });
    if (state.journey.trainSpeed > 0) this.resume = state.journey.trainSpeed;
  }

  private build() {
    const el = this.el;
    el.id = 'ns-journey';
    el.className = 'ns-jr ns-hidden';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Journey');
    el.setAttribute('aria-hidden', 'true');
    const seg = (items: [string, string][], attr: string) => items.map(([v, l]) => `<button type="button" data-${attr}="${v}" aria-pressed="false">${l}</button>`).join('');
    const opts = DURATIONS.map((s) => `<option value="${s}">${s / 60} min</option>`).join('');
    el.innerHTML = `<header><span class="ns-jr-name"></span><span class="ns-jr-sub"></span></header>
<h4>Train speed<b class="ns-jr-kmh"></b></h4>
<div class="ns-jr-row"><button type="button" class="ns-jr-ic ns-jr-pause" aria-pressed="false"></button>
<input type="range" min="0" max="${MAX_SPEED}" step="0.05" aria-label="Train speed multiplier"></div>
<div class="ns-jr-chips">${PRESETS.map(([v, l]) => `<button type="button" data-speed="${v}" aria-pressed="false" aria-label="${l} speed ${v}×">${v === 0.25 ? '0.25' : v.toFixed(1)}×<small>${l}</small></button>`).join('')}</div>
<h4>Next tunnel<b class="ns-jr-prog"></b></h4>
<div class="ns-jr-row"><div class="ns-jr-bar" role="progressbar" aria-label="Progress toward the next portal tunnel" aria-valuemin="0" aria-valuemax="100"><i></i></div>
<button type="button" class="ns-jr-next" aria-label="Next chapter: travel on to the next portal tunnel">Next chapter ›</button></div>
<div class="ns-jr-skips"><button type="button" class="ns-jr-next ns-jr-sight" title="Jump to just before the next station, bridge or landmark (F)">Next sight ›</button>
<button type="button" class="ns-jr-next ns-jr-tunnel" title="Jump to just before the next tunnel mouth (T)">Next tunnel ›</button></div>
<h4>Journey</h4><div class="ns-jr-seg">${seg([['continuous', 'Continuous Journey'], ['loop', 'Loop Current Biome']], 'mode')}</div>
<h4>Start in</h4><div class="ns-jr-seg">${seg([['hokkaido', BIOME_NAMES.hokkaido], ['desert', BIOME_NAMES.desert], ['tokyo4500', BIOME_NAMES.tokyo4500]], 'biome')}</div>
<h4>Time in each world</h4><div class="ns-jr-durs"><label>${BIOME_NAMES.hokkaido}<select data-dur="hokkaido" aria-label="Hokkaido duration">${opts}</select></label>
<label>${BIOME_NAMES.desert}<select data-dur="desert" aria-label="Desert duration">${opts}</select></label>
<label>${BIOME_NAMES.tokyo4500}<select data-dur="tokyo4500" aria-label="Tokyo 4500 duration">${opts}</select></label></div>
<div class="ns-jr-keys"><kbd>J</kbd> drawer · <kbd>[</kbd> <kbd>]</kbd> speed · <kbd>P</kbd>/<kbd>Space</kbd> pause · <kbd>N</kbd> next chapter · <kbd>F</kbd> next sight · <kbd>T</kbd> next tunnel</div>`;
    this.nameEl = this.q('.ns-jr-name'); this.subEl = this.q('.ns-jr-sub'); this.kmhEl = this.q('.ns-jr-kmh');
    this.progEl = this.q('.ns-jr-prog'); this.barEl = this.q('.ns-jr-bar'); this.slider = this.q('input');
    this.pauseBtn = this.q('.ns-jr-pause'); this.nextBtn = this.q('.ns-jr-next');
    // keep camera drags / wheel from starting on the drawer; the 3D view elsewhere is untouched
    for (const t of ['pointerdown', 'wheel', 'touchstart'] as const) el.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
    // after a pointer click, drop focus so Space means pause/resume (keyboard users keep native focus behaviour)
    el.addEventListener('click', (e) => { if (e.detail > 0) (e.target as HTMLElement).closest('button')?.blur(); });
    this.slider.addEventListener('input', () => this.setSpeed(Number(this.slider.value), false));
    this.slider.addEventListener('pointerdown', () => { this.dragging = true; });
    window.addEventListener('pointerup', () => { this.dragging = false; });
    window.addEventListener('pointercancel', () => { this.dragging = false; });
    this.slider.addEventListener('change', () => this.setSpeed(Number(this.slider.value)));
    this.pauseBtn.addEventListener('click', () => this.togglePause());
    this.nextBtn.addEventListener('click', () => this.nextChapter());
    this.q('.ns-jr-sight').addEventListener('click', () => this.skip('sight'));
    this.q('.ns-jr-tunnel').addEventListener('click', () => this.skip('tunnel'));
    this.bus.on('journey:skipped', ({ to, kind, reason }) => {
      if (kind) this.toast(`Next: ${FEATURE_NAMES[kind as WorldEventKind] ?? (to === 'tunnel' ? 'Tunnel' : 'Sight')}`);
      else this.toast(reason === 'portal-near' ? 'The portal tunnel is just ahead' : reason === 'portal' ? 'Only the portal lies ahead — use Next chapter' : to === 'tunnel' ? 'No tunnel ahead on this stretch' : 'Nothing more ahead in this world');
    });
    el.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((x) => {
      const v = Number(x.dataset.speed);
      this.chips.push([v, x]);
      x.addEventListener('click', () => this.setSpeed(v));
    });
    el.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((x) => {
      const m = x.dataset.mode as JourneyMode;
      this.modeBtns.push([m, x]);
      x.addEventListener('click', () => { this.bus.emit('journey:mode', { mode: m }); this.save({ journeyMode: m }); this.kick(); });
    });
    el.querySelectorAll<HTMLButtonElement>('[data-biome]').forEach((x) => {
      const bm = x.dataset.biome as Biome;
      this.biomeBtns.push([bm, x]);
      x.addEventListener('click', () => { this.bus.emit('journey:start-biome', { biome: bm }); this.save({ startBiome: bm }); this.kick(); });
    });
    el.querySelectorAll<HTMLSelectElement>('[data-dur]').forEach((s) => {
      const bm = s.dataset.dur as Biome;
      this.durSel[bm] = s;
      s.addEventListener('change', () => {
        const sec = Number(s.value);
        this.bus.emit('journey:durations', { [bm]: sec });
        const d = { ...this.state.journey.biomeDurationsSec };
        d[bm] = sec;
        this.save({ biomeDurationsSec: d });
        this.kick();
      });
    });
  }

  toggle(on = !this.open) {
    this.open = on;
    this.el.classList.toggle('ns-hidden', !on);
    this.el.setAttribute('aria-hidden', String(!on));
    this.btn.setAttribute('aria-expanded', String(on));
    if (on) this.kick();
  }

  /** Current target multiplier: the pending request until the director reflects it. */
  get speed(): number {
    const s = this.state.journey.trainSpeed;
    if (!Number.isNaN(this.wanted) && performance.now() - this.lastInput < 900) return this.wanted;
    return s;
  }

  setSpeed(v: number, save = true) {
    v = round(Math.min(MAX_SPEED, Math.max(0, v)));
    if (v > 0) this.resume = v;
    this.wanted = v;
    this.lastInput = performance.now();
    this.bus.emit('journey:speed', { trainSpeed: v });
    if (save) this.save({ trainSpeed: v });
    this.kick();
  }

  togglePause() {
    const paused = this.speed <= 0;
    this.setSpeed(paused ? this.resume || 1 : 0);
    this.toast(paused ? `Resumed · ${this.resume.toFixed(2)}×` : 'Paused');
  }

  /** Next sight / next tunnel: the director jumps (behind a dip to black) and reports where we landed. */
  skip(to: 'sight' | 'tunnel') {
    this.bus.emit('journey:skip', { to });
    this.kick();
  }

  nextChapter() {
    const j = this.state.journey;
    if (j.journeyMode === 'loop') { this.toast('Looping — switch to Continuous to travel on'); return; }
    const left = j.biomeDurationsSec[j.biome] - j.biomeElapsedSec;
    this.bus.emit('journey:advance', { seconds: Math.max(1, Math.ceil(left)) });
    this.toast('Next chapter — the portal approaches');
    this.kick();
  }

  private save(patch: Partial<Pick<WorldState['journey'], 'startBiome' | 'journeyMode' | 'trainSpeed' | 'biomeDurationsSec'>>) {
    const j = this.state.journey;
    saveJourneyPrefs({
      startBiome: patch.startBiome ?? j.startBiome, journeyMode: patch.journeyMode ?? j.journeyMode,
      trainSpeed: patch.trainSpeed ?? j.trainSpeed, biomeDurationsSec: patch.biomeDurationsSec ?? j.biomeDurationsSec,
    });
  }

  private toast(msg: string) {
    if (this.open && !msg.startsWith('Looping')) return; // the drawer already shows it
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('on');
    clearTimeout(this.toastT);
    this.toastT = window.setTimeout(() => this.toastEl.classList.remove('on'), 1400);
  }

  private kick() { this.last = -1e9; }

  private onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    const tag = t?.tagName ?? '';
    const typing = !!t && (t.isContentEditable || tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && (t as HTMLInputElement).type !== 'range'));
    if (typing) return;
    const k = e.key, code = e.code;
    if (k === ' ' || code === 'Space') {
      if (tag === 'BUTTON' || tag === 'INPUT') return; // let Space activate the focused control
      e.preventDefault();
      if (!e.repeat) this.togglePause();
    } else if (e.repeat) return;
    else if (k === 'j' || k === 'J') this.toggle();
    else if (k === 'p' || k === 'P') this.togglePause();
    else if (k === 'n' || k === 'N') this.nextChapter();
    else if (k === 'f' || k === 'F') this.skip('sight');
    else if (k === 't' || k === 'T') this.skip('tunnel');
    else if (k === '[' || k === ']' || code === 'BracketLeft' || code === 'BracketRight') {
      const up = k === ']' || (k !== '[' && code === 'BracketRight');
      const v = Math.min(MAX_SPEED, Math.max(0, Math.round((this.speed + (up ? 0.25 : -0.25)) * 4) / 4));
      this.setSpeed(v);
      this.toast(v ? `Speed ${v.toFixed(2)}×` : 'Paused');
    } else if (k === 'Escape' && this.open) this.toggle(false);
  };

  update(): void {
    if (!this.open) return;
    const now = performance.now();
    if (now - this.last < 100) return;
    this.last = now;
    const j = this.state.journey, c = this.c;
    const sp = this.speed;
    if (j.trainSpeed > 0 && Number.isNaN(this.wanted)) this.resume = j.trainSpeed;
    const tr = this.state.train;
    const kmh = Math.round(Math.max(0, tr.velocity) * 3.6);
    // at a platform the readout becomes the departure countdown
    const dwell = tr.stop === 'dwell' ? Math.max(0, Math.ceil(tr.dwellLeft)) : -1;
    const readout = dwell >= 0 ? -1000 - dwell : kmh;
    if (readout !== c.kmh || sp !== c.speed) {
      this.kmhEl.textContent = dwell >= 0 ? `${tr.stopName || 'Station'} · departs in ${dwell} s` : `${kmh} km/h · ${sp.toFixed(2)}×`;
      c.kmh = readout;
    }
    if (sp !== c.speed) {
      c.speed = sp;
      this.slider.style.setProperty('--p', `${(sp / MAX_SPEED) * 100}%`);
      this.slider.setAttribute('aria-valuetext', `${sp.toFixed(2)} times`);
      const paused = sp <= 0;
      this.pauseBtn.innerHTML = paused ? PLAY : PAUSE;
      this.pauseBtn.setAttribute('aria-pressed', String(paused));
      this.pauseBtn.setAttribute('aria-label', paused ? 'Resume the train' : 'Pause the train');
      this.pauseBtn.title = paused ? 'Resume (P / Space)' : 'Pause (P / Space)';
      for (const [v, x] of this.chips) x.setAttribute('aria-pressed', String(Math.abs(v - sp) < 0.01));
    }
    // the slider follows the target unless the person is dragging it
    if (!this.dragging && now - this.lastInput > 300 && Math.abs(this.slider.valueAsNumber - sp) > 0.001) this.slider.value = String(sp);
    if (j.biome !== c.biome) {
      c.biome = j.biome;
      this.nameEl.textContent = BIOME_NAMES[j.biome];
      this.el.dataset.biome = j.biome;
    }
    const dur = j.biomeDurationsSec[j.biome];
    const sec = Math.floor(j.biomeElapsedSec);
    const loop = j.journeyMode === 'loop';
    if (sec !== c.sec) { c.sec = sec; this.subEl.textContent = `${fmt(sec)} in this world`; }
    const inPortal = j.portalProgress > 0;
    const p = inPortal ? j.portalProgress : loop ? 1 : Math.min(1, j.biomeElapsedSec / Math.max(1, dur));
    const pr = Math.round(p * 500);
    if (pr !== c.prog) { c.prog = pr; (this.barEl.firstElementChild as HTMLElement).style.transform = `scaleX(${pr / 500})`; this.barEl.setAttribute('aria-valuenow', String(Math.round(p * 100))); }
    // progress caption: ∞ looping / entering portal / portal ahead in X km / elapsed of duration
    const ahead = Number.isFinite(j.portalStart) ? j.portalStart - this.state.train.trackDistance : Number.NaN;
    const key = inPortal ? 2 : loop ? 1 : ahead > 0 ? 3 : 0;
    const txtKey = key === 3 ? `p${Math.round(ahead / 100)}` : key === 0 ? `t${sec}/${dur}` : `k${key}`;
    if (txtKey !== c.txt) {
      c.txt = txtKey;
      this.progEl.textContent = key === 2 ? 'Entering portal…' : key === 1 ? '∞ looping' : key === 3 ? `portal in ${(ahead / 1000).toFixed(1)} km` : `${fmt(sec)} / ${fmt(dur)}`;
      this.el.dataset.loop = key === 1 ? '1' : '0';
      this.el.dataset.portal = key === 2 ? '1' : '0';
    }
    const nextState = loop ? 0 : Number.isFinite(j.portalStart) ? 1 : 2;
    if (nextState !== c.next) {
      c.next = nextState;
      this.nextBtn.disabled = nextState === 0;
      this.nextBtn.textContent = nextState === 1 ? 'Skip to portal ›' : 'Next chapter ›';
      this.nextBtn.title = nextState === 0 ? 'Looping this world (switch to Continuous to travel on)' : 'Jump to the next chapter (N)';
    }
    if (j.journeyMode !== c.mode) { c.mode = j.journeyMode; for (const [m, x] of this.modeBtns) x.setAttribute('aria-pressed', String(m === j.journeyMode)); }
    if (j.startBiome !== c.start) { c.start = j.startBiome; for (const [bm, x] of this.biomeBtns) x.setAttribute('aria-pressed', String(bm === j.startBiome)); }
    if (j.biomeDurationsSec.hokkaido !== c.durH) { c.durH = j.biomeDurationsSec.hokkaido; this.syncDur('hokkaido', c.durH); }
    if (j.biomeDurationsSec.tokyo4500 !== c.durT) { c.durT = j.biomeDurationsSec.tokyo4500; this.syncDur('tokyo4500', c.durT); }
    if (j.biomeDurationsSec.desert !== c.durD) { c.durD = j.biomeDurationsSec.desert; this.syncDur('desert', c.durD); }
  }

  private syncDur(bm: Biome, sec: number) {
    const s = this.durSel[bm];
    const v = String(Math.round(sec));
    if (![...s.options].some((o) => o.value === v)) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = durLabel(Math.round(sec));
      s.appendChild(o);
    }
    if (document.activeElement !== s) s.value = v;
  }
}
