import type { EventBus } from '../core/EventBus';
import type { CabinLighting, CameraMode, WorldState } from '../types/world';

const GROUPS: { label: string; modes: [CameraMode, string, string][] }[] = [
  { label: 'Compartment', modes: [['seated', 'Window seat', '1'], ['bed', 'Bed', '2'], ['window', 'At the glass', '3'], ['freelook', 'Look around', '4']] },
  { label: 'Outside', modes: [['tracking', 'Alongside', '5'], ['rear', 'Behind', '6'], ['wide', 'Valley', '7'], ['front34', 'Ahead', '8'], ['orbit', 'Orbit', '9']] },
];

const CSS = `
.ns-hud { position: fixed; inset: 0; pointer-events: none; z-index: 10; color: #efe6d6;
  font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif; }
.ns-title { position: absolute; top: max(18px, env(safe-area-inset-top)); left: 22px; letter-spacing: .32em;
  font-size: 12px; text-transform: uppercase; opacity: .82; text-shadow: 0 1px 8px rgba(0,0,0,.6); }
.ns-title small { display: block; letter-spacing: .14em; font-size: 11px; opacity: .6; margin-top: 6px; text-transform: none; font-style: italic; }
.ns-bar { position: absolute; left: 0; right: 0; bottom: max(14px, env(safe-area-inset-bottom)); display: flex; justify-content: center;
  pointer-events: none; padding: 0 12px; transition: opacity .6s ease; }
.ns-rail { pointer-events: auto; display: flex; gap: 14px; overflow-x: auto; scrollbar-width: none; max-width: 100%;
  padding: 8px 12px; border-radius: 14px; background: rgba(12,16,26,.42); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
  border: 1px solid rgba(255,230,190,.08); }
.ns-rail::-webkit-scrollbar { display: none; }
.ns-group { display: flex; align-items: center; gap: 4px; flex: none; }
.ns-group > span { font-size: 10px; letter-spacing: .2em; text-transform: uppercase; opacity: .45; margin-right: 6px; }
.ns-chip { font: inherit; font-size: 13px; color: inherit; background: transparent; border: 1px solid transparent; border-radius: 999px;
  padding: 7px 12px; cursor: pointer; opacity: .7; white-space: nowrap; transition: all .35s ease; }
.ns-chip:hover { opacity: 1; }
.ns-chip.on { opacity: 1; border-color: rgba(255,200,140,.35); background: rgba(255,180,110,.10); color: #ffe3c2; }
.ns-fade { position: fixed; inset: 0; background: #04060b; opacity: 0; pointer-events: none; z-index: 9; transition: opacity .45s ease; }
.ns-stats { position: absolute; top: 14px; right: 16px; font: 11px/1.4 ui-monospace, Menlo, monospace; opacity: .6; text-align: right; white-space: pre; }
.ns-hidden .ns-bar, .ns-hidden .ns-title { opacity: 0; }
@media (max-width: 560px) { .ns-chip { padding: 7px 10px; font-size: 12px; } .ns-title { font-size: 11px; left: 16px; } }
`;

export class Hud {
  private root = document.createElement('div');
  private fade = document.createElement('div');
  private chips = new Map<CameraMode, HTMLButtonElement>();
  private stats?: HTMLDivElement;
  private lightChips = new Map<CabinLighting, HTMLButtonElement>();
  private blindChips = new Map<number, HTMLButtonElement>();
  private autoChip!: HTMLButtonElement;
  private tiltChip?: HTMLButtonElement;

  constructor(bus: EventBus, private state: WorldState) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    this.root.className = 'ns-hud';
    this.root.innerHTML = `<div class="ns-title">Northern Sleeper<small>Compartment 7 · northbound through the snow</small></div>`;
    const sub = this.root.querySelector('small')!;
    const subFor = (b: string) => (b === 'tokyo4500' ? 'Compartment 7 · through the snow of Tokyo, Year 4500' : b === 'desert' ? 'Compartment 7 · across the Desert Sand Sea' : 'Compartment 7 · northbound through the snow');
    sub.textContent = subFor(state.journey.biome);
    bus.on('journey:biome', ({ biome }) => { sub.textContent = subFor(biome); });
    const bar = document.createElement('div');
    bar.className = 'ns-bar';
    const rail = document.createElement('div');
    rail.className = 'ns-rail';
    for (const g of GROUPS) {
      const el = document.createElement('div');
      el.className = 'ns-group';
      el.innerHTML = `<span>${g.label}</span>`;
      for (const [mode, label, key] of g.modes) {
        const b = document.createElement('button');
        b.className = 'ns-chip';
        b.textContent = label;
        b.title = `${label} (${key})`;
        b.addEventListener('click', () => bus.emit('camera:request', { mode }));
        this.chips.set(mode, b);
        el.appendChild(b);
      }
      rail.appendChild(el);
    }
    const lg = document.createElement('div');
    lg.className = 'ns-group';
    lg.innerHTML = '<span>Light</span>';
    // interior lighting: Candlelight / Dim / Bright (L cycles; clicking the active mode blows the candle out)
    for (const [mode, label] of [['candle', 'Candle'], ['dim', 'Dim'], ['bright', 'Bright']] as const) {
      const b = document.createElement('button');
      b.className = 'ns-chip';
      b.textContent = label;
      b.title = `${label} lighting (L cycles)`;
      b.addEventListener('click', () => bus.emit('cabin:lighting', { lighting: state.cabin.lighting === mode ? 'off' : mode }));
      this.lightChips.set(mode, b);
      lg.appendChild(b);
    }
    rail.appendChild(lg);
    // roller blind on the compartment window: up / half / down (B cycles)
    const bg = document.createElement('div');
    bg.className = 'ns-group';
    bg.innerHTML = '<span>Blind</span>';
    for (const [v, label] of [[0, 'Open'], [0.5, 'Half'], [1, 'Closed']] as const) {
      const b = document.createElement('button');
      b.className = 'ns-chip';
      b.textContent = label;
      b.title = `Window blind: ${label.toLowerCase()} (B cycles)`;
      b.addEventListener('click', () => bus.emit('cabin:blind', { blind: v }));
      this.blindChips.set(v, b);
      bg.appendChild(b);
    }
    rail.appendChild(bg);
    const lg2 = document.createElement('div');
    lg2.className = 'ns-group';
    // Auto-Cinematic (A) and, on phones with a gyroscope, tilt-to-look
    this.autoChip = document.createElement('button');
    this.autoChip.className = 'ns-chip';
    this.autoChip.textContent = 'Auto';
    this.autoChip.title = 'Auto-Cinematic: let the camera choose the shots (A)';
    this.autoChip.addEventListener('click', () => bus.emit('camera:auto', { enabled: !state.camera.autoCinematic }));
    lg2.appendChild(this.autoChip);
    if ('DeviceOrientationEvent' in window && matchMedia('(pointer: coarse)').matches) {
      this.tiltChip = document.createElement('button');
      this.tiltChip.className = 'ns-chip';
      this.tiltChip.textContent = 'Tilt';
      this.tiltChip.title = 'Look around by tilting the phone (inside the compartment)';
      this.tiltChip.addEventListener('click', () => bus.emit('gyro:toggle', {}));
      lg2.appendChild(this.tiltChip);
    }
    rail.appendChild(lg2);
    bar.appendChild(rail);
    this.root.appendChild(bar);
    this.fade.className = 'ns-fade';
    document.body.append(this.fade, this.root);
    if (new URLSearchParams(location.search).has('stats')) {
      this.stats = document.createElement('div');
      this.stats.className = 'ns-stats';
      this.root.appendChild(this.stats);
    }

    const keys: Record<string, CameraMode> = {};
    for (const g of GROUPS) for (const [m, , k] of g.modes) keys[k] = m;
    window.addEventListener('keydown', (e) => {
      if (keys[e.key]) bus.emit('camera:request', { mode: keys[e.key] });
      if (e.key === 'h' || e.key === 'H') this.root.classList.toggle('ns-hidden');
      if (e.key === 'b' || e.key === 'B') {
        const order = [0, 0.5, 1];
        const i = order.findIndex((v) => Math.abs(v - state.cabin.blind) < 0.01);
        bus.emit('cabin:blind', { blind: order[(i + 1) % order.length] });
      }
      if (e.key === 'l' || e.key === 'L') {
        const order: CabinLighting[] = ['candle', 'dim', 'bright'];
        const i = order.indexOf(state.cabin.lighting);
        bus.emit('cabin:lighting', { lighting: order[(i + 1) % order.length] });
      }
    });
    bus.on('camera:changed', ({ mode }) => this.select(mode));
    bus.on('camera:auto', ({ enabled }) => this.autoChip.classList.toggle('on', enabled));
    bus.on('gyro:state', ({ on }) => this.tiltChip?.classList.toggle('on', on));
    bus.on('cabin:blind', ({ blind }) => {
      for (const [v, b] of this.blindChips) {
        const on = Math.abs(v - blind) < 0.01;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      }
    });
    bus.on('cabin:lighting', ({ lighting }) => {
      for (const [m, b] of this.lightChips) {
        b.classList.toggle('on', lighting === m);
        b.setAttribute('aria-pressed', String(lighting === m));
      }
    });
    bus.on('fade:request', ({ durationMs, midpoint }) => {
      this.fade.style.transitionDuration = `${durationMs / 2}ms`;
      this.fade.style.opacity = '1';
      setTimeout(() => {
        midpoint();
        requestAnimationFrame(() => { this.fade.style.opacity = '0'; });
      }, durationMs / 2);
    });
    this.select(state.camera.mode);
  }

  select(mode: CameraMode) {
    for (const [m, b] of this.chips) b.classList.toggle('on', m === mode);
  }

  update() {
    if (!this.stats) return;
    const p = this.state.perf;
    this.stats.textContent = `${p.fps.toFixed(0)} fps · ${p.frameMs.toFixed(1)} ms\n${p.tier} · dpr ${p.dpr}\n${p.drawCalls} calls · ${(p.triangles / 1000).toFixed(0)}k tris`;
  }
}
