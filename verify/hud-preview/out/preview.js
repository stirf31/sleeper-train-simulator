// ../../src/core/EventBus.ts
var EventBus = class {
  handlers = /* @__PURE__ */ new Map();
  on(type, fn) {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, set = /* @__PURE__ */ new Set());
    set.add(fn);
    return () => set.delete(fn);
  }
  emit(type, payload) {
    const set = this.handlers.get(type);
    if (!set) return;
    for (const fn of set) fn(payload);
  }
};

// ../../src/types/world.ts
function createWorldState(seed = 1729) {
  return {
    time: 0,
    dt: 0,
    seed,
    train: { velocity: 0, cruiseVelocity: 19, trackDistance: 0, sway: 0, roll: 0, vibration: 0, curvature: 0, grade: 0, heading: 0 },
    atmosphere: {
      twilight: 0.18,
      twilightRate: 1 / 900,
      snowfall: 0.62,
      snowfallEffective: 0.62,
      wind: { x: 0.6, z: 0 },
      fogDensity: 85e-4,
      enclosure: 0,
      tunnelFactor: 0
    },
    camera: { mode: "seated", transitioning: false, autoCinematic: false, interior: true },
    perf: {
      tier: "high",
      isMobile: false,
      dpr: 1,
      maxDpr: 2,
      fps: 60,
      frameMs: 16.7,
      drawCalls: 0,
      triangles: 0,
      postprocessing: true
    },
    cabin: { lighting: "on" },
    events: [],
    journey: {
      biome: "hokkaido",
      biomeBlend: 0,
      startBiome: "hokkaido",
      journeyMode: "continuous",
      trainSpeed: 1,
      biomeDurationsSec: { hokkaido: 300, tokyo4500: 600 },
      biomeElapsedSec: 0,
      portalProgress: 0,
      portalStart: Number.NaN,
      portalEnd: Number.NaN
    }
  };
}

// ../../src/ui/hud.ts
var GROUPS = [
  { label: "Compartment", modes: [["seated", "Window seat", "1"], ["bed", "Bed", "2"], ["window", "At the glass", "3"], ["freelook", "Look around", "4"]] },
  { label: "Outside", modes: [["tracking", "Alongside", "5"], ["rear", "Behind", "6"], ["wide", "Valley", "7"], ["front34", "Ahead", "8"], ["orbit", "Orbit", "9"]] }
];
var CSS = `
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
var Hud = class {
  constructor(bus2, state2) {
    this.state = state2;
    const style = document.createElement("style");
    style.textContent = CSS;
    document.head.appendChild(style);
    this.root.className = "ns-hud";
    this.root.innerHTML = `<div class="ns-title">Northern Sleeper<small>Compartment 7 \xB7 northbound through the snow</small></div>`;
    const bar = document.createElement("div");
    bar.className = "ns-bar";
    const rail = document.createElement("div");
    rail.className = "ns-rail";
    for (const g of GROUPS) {
      const el = document.createElement("div");
      el.className = "ns-group";
      el.innerHTML = `<span>${g.label}</span>`;
      for (const [mode, label, key] of g.modes) {
        const b = document.createElement("button");
        b.className = "ns-chip";
        b.textContent = label;
        b.title = `${label} (${key})`;
        b.addEventListener("click", () => bus2.emit("camera:request", { mode }));
        this.chips.set(mode, b);
        el.appendChild(b);
      }
      rail.appendChild(el);
    }
    const lg = document.createElement("div");
    lg.className = "ns-group";
    lg.innerHTML = "<span>Light</span>";
    this.candleChip = document.createElement("button");
    this.candleChip.className = "ns-chip";
    this.candleChip.textContent = "Candle";
    this.candleChip.title = "Light / blow out the candle (L)";
    this.candleChip.addEventListener("click", () => bus2.emit("cabin:lighting", { lighting: state2.cabin.lighting === "on" ? "off" : "on" }));
    lg.appendChild(this.candleChip);
    this.autoChip = document.createElement("button");
    this.autoChip.className = "ns-chip";
    this.autoChip.textContent = "Auto";
    this.autoChip.title = "Auto-Cinematic: let the camera choose the shots (A)";
    this.autoChip.addEventListener("click", () => bus2.emit("camera:auto", { enabled: !state2.camera.autoCinematic }));
    lg.appendChild(this.autoChip);
    if ("DeviceOrientationEvent" in window && matchMedia("(pointer: coarse)").matches) {
      this.tiltChip = document.createElement("button");
      this.tiltChip.className = "ns-chip";
      this.tiltChip.textContent = "Tilt";
      this.tiltChip.title = "Look around by tilting the phone (inside the compartment)";
      this.tiltChip.addEventListener("click", () => bus2.emit("gyro:toggle", {}));
      lg.appendChild(this.tiltChip);
    }
    rail.appendChild(lg);
    bar.appendChild(rail);
    this.root.appendChild(bar);
    this.fade.className = "ns-fade";
    document.body.append(this.fade, this.root);
    if (new URLSearchParams(location.search).has("stats")) {
      this.stats = document.createElement("div");
      this.stats.className = "ns-stats";
      this.root.appendChild(this.stats);
    }
    const keys = {};
    for (const g of GROUPS) for (const [m, , k] of g.modes) keys[k] = m;
    window.addEventListener("keydown", (e) => {
      if (keys[e.key]) bus2.emit("camera:request", { mode: keys[e.key] });
      if (e.key === "h" || e.key === "H") this.root.classList.toggle("ns-hidden");
      if (e.key === "l" || e.key === "L") bus2.emit("cabin:lighting", { lighting: state2.cabin.lighting === "on" ? "off" : "on" });
    });
    bus2.on("camera:changed", ({ mode }) => this.select(mode));
    bus2.on("camera:auto", ({ enabled }) => this.autoChip.classList.toggle("on", enabled));
    bus2.on("gyro:state", ({ on }) => this.tiltChip?.classList.toggle("on", on));
    bus2.on("cabin:lighting", ({ lighting }) => {
      this.candleChip.classList.toggle("on", lighting === "on");
      this.candleChip.setAttribute("aria-pressed", String(lighting === "on"));
    });
    bus2.on("fade:request", ({ durationMs, midpoint }) => {
      this.fade.style.transitionDuration = `${durationMs / 2}ms`;
      this.fade.style.opacity = "1";
      setTimeout(() => {
        midpoint();
        requestAnimationFrame(() => {
          this.fade.style.opacity = "0";
        });
      }, durationMs / 2);
    });
    this.select(state2.camera.mode);
  }
  state;
  root = document.createElement("div");
  fade = document.createElement("div");
  chips = /* @__PURE__ */ new Map();
  stats;
  candleChip;
  autoChip;
  tiltChip;
  select(mode) {
    for (const [m, b] of this.chips) b.classList.toggle("on", m === mode);
  }
  update() {
    if (!this.stats) return;
    const p = this.state.perf;
    this.stats.textContent = `${p.fps.toFixed(0)} fps \xB7 ${p.frameMs.toFixed(1)} ms
${p.tier} \xB7 dpr ${p.dpr}
${p.drawCalls} calls \xB7 ${(p.triangles / 1e3).toFixed(0)}k tris`;
  }
};

// ../../src/ui/journeyPrefs.ts
var BIOME_NAMES = { hokkaido: "Hokkaido Winter", tokyo4500: "Tokyo 4500" };
var formatClock = (s) => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
  return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(x).padStart(2, "0")}`;
};
var JOURNEY_PREFS_KEY = "ns.journey.v1";
var DUR_MIN = 30;
var DUR_MAX = 4 * 3600;
var isBiome = (v) => v === "hokkaido" || v === "tokyo4500";
var isMode = (v) => v === "continuous" || v === "loop";
var num = (v, lo, hi) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : void 0;
};
function readStored() {
  const out = {};
  let raw = null;
  try {
    raw = window.localStorage.getItem(JOURNEY_PREFS_KEY);
  } catch {
    return out;
  }
  if (!raw) return out;
  let o;
  try {
    o = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!o || typeof o !== "object") return out;
  if (isBiome(o.startBiome)) out.startBiome = o.startBiome;
  if (isMode(o.journeyMode)) out.journeyMode = o.journeyMode;
  const sp = num(o.trainSpeed, 0.05, 2.5);
  if (sp !== void 0) out.trainSpeed = sp;
  const d = o.biomeDurationsSec;
  if (d && typeof d === "object") {
    const h = num(d.hokkaido, DUR_MIN, DUR_MAX), t = num(d.tokyo4500, DUR_MIN, DUR_MAX);
    if (h !== void 0 && t !== void 0) out.biomeDurationsSec = { hokkaido: h, tokyo4500: t };
  }
  return out;
}
function loadJourneyPrefs(search = location.search) {
  const out = readStored();
  let q;
  try {
    q = new URLSearchParams(search);
  } catch {
    return out;
  }
  const b = q.get("biome");
  if (isBiome(b)) out.startBiome = b;
  const j2 = q.get("journey");
  if (isMode(j2)) out.journeyMode = j2;
  const sp = q.get("speed");
  if (sp !== null && sp.trim() !== "") {
    const v = num(sp, 0.25, 2.5);
    if (v !== void 0) out.trainSpeed = v;
  }
  const dur = q.get("dur");
  if (dur) {
    const [a, c] = dur.split(",");
    const base = out.biomeDurationsSec ?? { hokkaido: 300, tokyo4500: 600 };
    const h = a !== void 0 && a.trim() !== "" ? num(a, DUR_MIN, DUR_MAX) : void 0;
    const t = c !== void 0 && c.trim() !== "" ? num(c, DUR_MIN, DUR_MAX) : void 0;
    if (h !== void 0 || t !== void 0) out.biomeDurationsSec = { hokkaido: h ?? base.hokkaido, tokyo4500: t ?? base.tokyo4500 };
  }
  return out;
}
function saveJourneyPrefs(j2) {
  try {
    const prev = readStored();
    const speed = j2.trainSpeed >= 0.05 ? Math.min(2.5, j2.trainSpeed) : prev.trainSpeed ?? 1;
    const data = {
      startBiome: j2.startBiome,
      journeyMode: j2.journeyMode,
      trainSpeed: Math.round(speed * 100) / 100,
      biomeDurationsSec: { hokkaido: j2.biomeDurationsSec.hokkaido, tokyo4500: j2.biomeDurationsSec.tokyo4500 }
    };
    window.localStorage.setItem(JOURNEY_PREFS_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

// ../../src/ui/routeMap.ts
var NAMES = {
  pass: "Glacier Pass",
  forest: "Forest Corridor",
  tunnel: "Tunnel",
  gorge: "Bridge",
  chalet: "Chalet",
  station: "Rural Station",
  crossing: "Level Crossing",
  canyon: "Shinjuku Canyon",
  shuto: "Shuto Arches",
  avenue: "Yurakucho Avenue",
  canal: "Sumida Canal",
  arcology: "Arcology Gate",
  bay: "Tokyo Bay Tethers",
  portal: "Portal"
};
var TINT = {
  forest: "#8fae8a",
  open: "#d8cdb8",
  chalet: "#e8b77c",
  station: "#f0c27a",
  crossing: "#d98b6e",
  tunnel: "#6d6a72",
  foothills: "#a9b4c4",
  pass: "#b9cde6",
  gorge: "#9fd2ee",
  // Tokyo 4500: neon cyan / violet / magenta; the portal is granite
  avenue: "#6fd8ff",
  canyon: "#9d8cff",
  shuto: "#ff5fd2",
  canal: "#4fe3d4",
  arcology: "#c48bff",
  bay: "#5aa8ff",
  portal: "#8e8882"
};
var DASH = { tunnel: [3, 3], portal: [7, 4] };
var NO_DASH = [];
var FONT = ' "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
var CSS2 = `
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
var ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<path d="M3.5 6.5 9 4.5l6 2 5.5-2v13l-5.5 2-6-2-5.5 2z"/><path d="M9 4.5v13M15 6.5v13" opacity=".55"/></svg>`;
var BEHIND = 4e3;
var AHEAD = 1e4;
var STEP = 40;
var N = (BEHIND + AHEAD) / STEP + 1;
var RouteMap = class {
  constructor(bus2, state2, schedule2, opts) {
    this.state = state2;
    this.schedule = schedule2;
    this.opts = opts;
    void bus2;
    if (!document.getElementById("ns-map-css")) {
      const st = document.createElement("style");
      st.id = "ns-map-css";
      st.textContent = CSS2;
      document.head.appendChild(st);
    }
    if (new URLSearchParams(location.search).has("stats")) document.documentElement.style.setProperty("--ns-map-off", "58px");
    this.btn = document.createElement("button");
    this.btn.type = "button";
    this.btn.className = "ns-map-btn";
    this.btn.title = "Route map (M)";
    this.btn.setAttribute("aria-label", "Route map");
    this.btn.setAttribute("aria-pressed", "false");
    this.btn.innerHTML = ICON;
    this.btn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggle();
    });
    this.btn.addEventListener("pointerdown", (e) => e.stopPropagation());
    this.panel = document.createElement("div");
    this.panel.className = "ns-map ns-hidden";
    this.panel.setAttribute("aria-hidden", "true");
    this.panel.innerHTML = "<h3>Route</h3>";
    this.canvas = document.createElement("canvas");
    this.panel.appendChild(this.canvas);
    this.ctx = this.canvas.getContext("2d");
    document.body.append(this.btn, this.panel);
    window.addEventListener("keydown", (e) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.key === "m" || e.key === "M") this.toggle();
    });
  }
  state;
  schedule;
  opts;
  visible = false;
  btn;
  panel;
  canvas;
  ctx;
  acc = 1;
  xs = new Float32Array(N);
  ys = new Float32Array(N);
  cssW = 0;
  cssH = 0;
  portalEv = { kind: "portal", start: Number.NaN, end: Number.NaN, seed: 0 };
  toggle(on = !this.visible) {
    this.visible = on;
    this.panel.classList.toggle("ns-hidden", !on);
    this.panel.setAttribute("aria-hidden", String(!on));
    this.btn.setAttribute("aria-pressed", String(on));
    if (on) this.acc = 1;
  }
  update(dt) {
    if (!this.visible) return;
    this.acc += dt;
    if (this.acc < 0.1 && dt > 0) return;
    this.acc = 0;
    this.draw();
  }
  eventAt(u) {
    const s = this.schedule;
    let lo = 0, hi = s.length - 1, best = -1;
    while (lo <= hi) {
      const m = lo + hi >> 1;
      if (s[m].start <= u) {
        best = m;
        lo = m + 1;
      } else hi = m - 1;
    }
    const e = best >= 0 ? s[best] : void 0;
    if (e && u <= e.end) return e;
    const j2 = this.state.journey;
    if (u >= j2.portalStart && u <= j2.portalEnd) {
      this.portalEv.start = j2.portalStart;
      this.portalEv.end = j2.portalEnd;
      return this.portalEv;
    }
    return void 0;
  }
  /** The world on the far side of the portal (before its core: the other one; past it: the one we're in). */
  portalTarget(e) {
    const b = this.state.journey.biome;
    const other = b === "hokkaido" ? "tokyo4500" : "hokkaido";
    return this.state.train.trackDistance < (e.start + e.end) / 2 && !(this.state.journey.portalProgress > 0.5) ? other : b;
  }
  draw() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.panel.clientWidth, h = this.panel.clientHeight;
    if (!w || !h) return;
    if (w !== this.cssW || h !== this.cssH || this.canvas.width !== Math.round(w * dpr)) {
      this.cssW = w;
      this.cssH = h;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    const c = this.ctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const d = this.state.train.trackDistance;
    const i0 = BEHIND / STEP;
    const xs = this.xs, ys = this.ys;
    xs[i0] = 0;
    ys[i0] = 0;
    let th = 0;
    for (let i2 = i0 + 1; i2 < N; i2++) {
      const u = d + (i2 - i0 - 0.5) * STEP;
      th += this.opts.curvatureAt(u) * STEP;
      xs[i2] = xs[i2 - 1] + Math.sin(th) * STEP;
      ys[i2] = ys[i2 - 1] - Math.cos(th) * STEP;
    }
    th = 0;
    for (let i2 = i0 - 1; i2 >= 0; i2--) {
      const u = d + (i2 - i0 + 0.5) * STEP;
      th -= this.opts.curvatureAt(u) * STEP;
      xs[i2] = xs[i2 + 1] - Math.sin(th) * STEP;
      ys[i2] = ys[i2 + 1] + Math.cos(th) * STEP;
    }
    let minX = 0, maxX = 0, minY = 0, maxY = 0;
    for (let i2 = 0; i2 < N; i2++) {
      minX = Math.min(minX, xs[i2]);
      maxX = Math.max(maxX, xs[i2]);
      minY = Math.min(minY, ys[i2]);
      maxY = Math.max(maxY, ys[i2]);
    }
    const padT = 30, padB = 34, padX = 18;
    const sc = Math.min((w - 2 * padX) / Math.max(400, maxX - minX), (h - padT - padB) / Math.max(400, maxY - minY));
    const ox = w / 2 - (minX + maxX) / 2 * sc;
    const oy = padT + (h - padT - padB) / 2 - (minY + maxY) / 2 * sc;
    const X = (i2) => ox + xs[i2] * sc, Y = (i2) => oy + ys[i2] * sc;
    c.lineCap = "round";
    c.lineJoin = "round";
    c.strokeStyle = "rgba(0,0,0,.35)";
    c.lineWidth = 4;
    c.beginPath();
    for (let i2 = 0; i2 < N; i2++) i2 ? c.lineTo(X(i2), Y(i2)) : c.moveTo(X(i2), Y(i2));
    c.stroke();
    c.lineWidth = 2;
    let i = 0;
    while (i < N - 1) {
      const e = this.eventAt(d + (i - i0) * STEP);
      const col = e && TINT[e.kind] || "#cfc4b0";
      const past = i < i0;
      let j2 = i + 1;
      while (j2 < N - 1 && j2 < i0 === past && this.eventAt(d + (j2 - i0) * STEP) === e) j2++;
      c.globalAlpha = past ? 0.32 : 0.85;
      c.strokeStyle = col;
      c.setLineDash(e && DASH[e.kind] || NO_DASH);
      c.lineWidth = e?.kind === "portal" ? 3.2 : 2;
      c.beginPath();
      c.moveTo(X(i), Y(i));
      for (let k = i + 1; k <= j2; k++) c.lineTo(X(k), Y(k));
      c.stroke();
      i = j2;
    }
    c.setLineDash([]);
    c.globalAlpha = 1;
    c.lineWidth = 2;
    c.font = (w < 220 ? "10px" : "11px") + FONT;
    c.textBaseline = "middle";
    let shown = 0;
    let lastY = Infinity;
    for (const e of this.schedule) {
      if (shown >= 4) break;
      const base = NAMES[e.kind];
      if (!base || e.end < d) continue;
      const name = e.kind === "portal" ? `Portal \u2192 ${BIOME_NAMES[this.portalTarget(e)]}` : base;
      const dist = e.start - d;
      if (dist > AHEAD) break;
      const k = Math.max(i0, Math.min(N - 1, Math.round(i0 + Math.max(0, dist) / STEP)));
      const px = X(k), py = Y(k);
      if (Math.abs(py - lastY) < 15) continue;
      lastY = py;
      shown++;
      c.fillStyle = TINT[e.kind] ?? "#efe6d6";
      c.beginPath();
      c.arc(px, py, 2.6, 0, Math.PI * 2);
      c.fill();
      const label = `${name} \xB7 ${dist <= 0 ? "now" : dist < 1e3 ? `${Math.round(dist / 10) * 10} m` : `${(dist / 1e3).toFixed(1)} km`}`;
      const tw = c.measureText(label).width;
      const left = px + 8 + tw > w - 6;
      const tx = Math.max(5, Math.min(w - tw - 5, left ? px - 8 - tw : px + 8));
      c.fillStyle = "rgba(8,10,16,.55)";
      c.fillRect(tx - 3, py - 7, tw + 6, 14);
      c.fillStyle = shown === 1 ? "#ffe3c2" : "rgba(239,230,214,.78)";
      c.fillText(label, tx, py);
    }
    const tx0 = X(i0), ty0 = Y(i0);
    const g = c.createRadialGradient(tx0, ty0, 0, tx0, ty0, 13);
    g.addColorStop(0, "rgba(255,200,130,.75)");
    g.addColorStop(1, "rgba(255,170,90,0)");
    c.fillStyle = g;
    c.beginPath();
    c.arc(tx0, ty0, 13, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#ffe9cc";
    c.beginPath();
    c.moveTo(tx0, ty0 - 5.5);
    c.lineTo(tx0 + 3.6, ty0 + 3.5);
    c.lineTo(tx0 - 3.6, ty0 + 3.5);
    c.closePath();
    c.fill();
    this.footer(c, w, h, d);
  }
  /** One-line telemetry: world · speed · time in world / duration · portal distance (drops parts that don't fit). */
  footer(c, w, h, d) {
    const j2 = this.state.journey;
    const kmh = Math.round(Math.max(0, this.state.train.velocity) * 3.6);
    const loop = j2.journeyMode === "loop";
    const dur = loop ? "\u221E" : formatClock(j2.biomeDurationsSec[j2.biome]);
    const ahead = j2.portalStart - d;
    const portal = j2.portalProgress > 0 ? "in the portal" : Number.isFinite(ahead) && ahead > 0 ? `portal in ${(ahead / 1e3).toFixed(1)} km` : "";
    const speed = j2.trainSpeed <= 0 ? "paused" : `${kmh} km/h ${j2.trainSpeed.toFixed(2)}\xD7`;
    const name = BIOME_NAMES[j2.biome], time = `${formatClock(j2.biomeElapsedSec)} / ${dur}`;
    c.font = (w < 220 ? "9.5px" : "10.5px") + FONT;
    c.textBaseline = "middle";
    const tries = [[name, speed, time, portal], [name, time, portal], [name, portal || time], [portal || name]];
    let line = "";
    for (const t of tries) {
      line = t.filter(Boolean).join(" \xB7 ");
      if (c.measureText(line).width <= w - 20) break;
    }
    c.fillStyle = "rgba(255,230,190,.08)";
    c.fillRect(10, h - 24, w - 20, 1);
    c.fillStyle = j2.biome === "tokyo4500" ? "rgba(190,225,255,.78)" : "rgba(255,227,194,.75)";
    c.fillText(line, 10, h - 12);
  }
};

// ../../src/ui/journeyHudStyles.ts
var JOURNEY_CSS = `
.ns-jr-btn { position: fixed; z-index: 11; right: calc(max(14px, env(safe-area-inset-right)) + 46px); top: calc(max(14px, env(safe-area-inset-top)) + var(--ns-map-off, 0px));
  width: 38px; height: 38px; border-radius: 12px; padding: 0; display: grid; place-items: center; cursor: pointer; color: #efe6d6;
  background: rgba(12,16,26,.42); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); border: 1px solid rgba(255,230,190,.10);
  opacity: .62; transition: opacity .25s ease, border-color .25s ease, background .25s ease; pointer-events: auto; -webkit-tap-highlight-color: transparent; }
.ns-jr-btn:hover, .ns-jr-btn:focus-visible { opacity: .95; outline: none; border-color: rgba(255,200,140,.35); }
.ns-jr-btn[aria-expanded="true"] { opacity: 1; border-color: rgba(255,200,140,.35); background: rgba(255,180,110,.12); color: #ffe3c2; }
.ns-jr-btn svg { width: 19px; height: 19px; }
.ns-jr, .ns-jr-toast { position: fixed; z-index: 11; color: #efe6d6; font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
  background: rgba(12,16,26,.52); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); border: 1px solid rgba(255,230,190,.09); }
.ns-jr { right: calc(max(14px, env(safe-area-inset-right)) + 46px); top: calc(max(14px, env(safe-area-inset-top)) + var(--ns-map-off, 0px) + 46px);
  width: 286px; max-height: calc(100vh - 150px); overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; border-radius: 14px;
  padding: 12px 14px 14px; box-sizing: border-box; pointer-events: auto; box-shadow: 0 12px 40px rgba(0,0,0,.35);
  opacity: 1; transform: translateY(0); transition: opacity .35s ease, transform .35s ease, right .35s ease, visibility 0s linear 0s; }
.ns-jr.ns-hidden { opacity: 0; transform: translateY(-8px); visibility: hidden; pointer-events: none; transition: opacity .3s ease, transform .3s ease, visibility 0s linear .3s; }
.ns-map:not(.ns-hidden) ~ .ns-jr { right: calc(max(14px, env(safe-area-inset-right)) + 250px); }
.ns-jr header { display: flex; align-items: baseline; gap: 8px; margin-bottom: 4px; }
.ns-jr-name { font-size: 15px; letter-spacing: .04em; color: #ffe3c2; flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ns-jr-name::before { content: ""; display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin: 0 8px 1px 1px; background: #e9c79a; box-shadow: 0 0 8px currentColor; }
.ns-jr[data-biome="tokyo4500"] .ns-jr-name::before { background: #7fe3ff; color: #c58bff; }
.ns-jr-sub { font-size: 11px; opacity: .55; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ns-jr h4 { margin: 12px 0 6px; font-weight: normal; font-size: 10px; letter-spacing: .22em; text-transform: uppercase; opacity: .5; display: flex; justify-content: space-between; gap: 8px; }
.ns-jr h4 b { font-weight: normal; letter-spacing: .06em; text-transform: none; opacity: 1; font-size: 11px; color: #ffe3c2; font-variant-numeric: tabular-nums; }
.ns-jr-row { display: flex; align-items: center; gap: 8px; }
.ns-jr button:focus-visible, .ns-jr select:focus-visible { outline: 1px solid rgba(255,200,140,.6); outline-offset: 1px; }
.ns-jr button { font: inherit; color: inherit; cursor: pointer; -webkit-tap-highlight-color: transparent; }
.ns-jr-ic { flex: none; width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; padding: 0;
  background: rgba(255,180,110,.06); border: 1px solid rgba(255,230,190,.12); transition: all .25s ease; }
.ns-jr-ic svg { width: 15px; height: 15px; }
.ns-jr-ic[aria-pressed="true"] { border-color: rgba(255,200,140,.45); background: rgba(255,180,110,.16); color: #ffe3c2; }
.ns-jr input[type=range] { flex: 1; min-width: 0; height: 36px; margin: 0; background: transparent; -webkit-appearance: none; appearance: none; cursor: pointer; touch-action: pan-y; }
.ns-jr input[type=range]::-webkit-slider-runnable-track { height: 3px; border-radius: 2px; background: linear-gradient(90deg, rgba(255,200,140,.55) var(--p, 40%), rgba(255,230,190,.14) var(--p, 40%)); }
.ns-jr input[type=range]::-moz-range-track { height: 3px; border-radius: 2px; background: rgba(255,230,190,.14); }
.ns-jr input[type=range]::-moz-range-progress { height: 3px; background: rgba(255,200,140,.55); }
.ns-jr input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 16px; height: 16px; margin-top: -6.5px; border-radius: 50%; background: #ffe3c2; box-shadow: 0 0 10px rgba(255,190,120,.6); border: 0; }
.ns-jr input[type=range]::-moz-range-thumb { width: 16px; height: 16px; border-radius: 50%; background: #ffe3c2; border: 0; }
.ns-jr-chips, .ns-jr-seg { display: flex; gap: 4px; margin-top: 4px; }
.ns-jr-seg { padding: 3px; border-radius: 12px; background: rgba(0,0,0,.18); border: 1px solid rgba(255,230,190,.07); }
.ns-jr-chips button, .ns-jr-seg button { flex: 1; min-height: 36px; padding: 4px 6px; font-size: 12px; line-height: 1.15; border-radius: 9px; opacity: .72;
  background: transparent; border: 1px solid transparent; transition: all .3s ease; }
.ns-jr-chips button { border-color: rgba(255,230,190,.10); border-radius: 999px; }
.ns-jr-chips button small { opacity: .6; margin-left: 3px; }
.ns-jr-chips button:hover, .ns-jr-seg button:hover { opacity: 1; }
.ns-jr-chips button[aria-pressed="true"], .ns-jr-seg button[aria-pressed="true"] { opacity: 1; color: #ffe3c2; border-color: rgba(255,200,140,.38); background: rgba(255,180,110,.12); }
.ns-jr-bar { position: relative; flex: 1; height: 3px; border-radius: 2px; background: rgba(255,230,190,.12); overflow: hidden; }
.ns-jr-bar i { position: absolute; inset: 0; transform-origin: 0 50%; transform: scaleX(0); background: linear-gradient(90deg, rgba(255,190,120,.35), rgba(255,215,170,.9)); transition: transform .3s linear; }
.ns-jr[data-loop="1"] .ns-jr-bar i { transform: scaleX(1) !important; background: repeating-linear-gradient(90deg, rgba(255,200,140,.4) 0 6px, transparent 6px 10px); }
.ns-jr[data-portal="1"] .ns-jr-bar i { background: linear-gradient(90deg, #6f6a66, #c58bff); }
.ns-jr .ns-jr-next { flex: none; min-height: 36px; padding: 0 12px; font-size: 12px; border-radius: 999px; background: rgba(255,180,110,.08); border: 1px solid rgba(255,200,140,.25); }
.ns-jr .ns-jr-next:disabled { opacity: .35; cursor: default; }
.ns-jr-durs { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.ns-jr-durs label { display: flex; flex-direction: column; gap: 3px; font-size: 11px; opacity: .8; }
.ns-jr select { font: inherit; font-size: 13px; color: #efe6d6; min-height: 36px; padding: 0 8px; border-radius: 9px; background: rgba(0,0,0,.25); border: 1px solid rgba(255,230,190,.14); }
.ns-jr select option { background: #141824; }
.ns-jr-keys { margin-top: 12px; font-size: 10px; letter-spacing: .06em; opacity: .38; line-height: 1.5; }
.ns-jr-keys kbd { font: 10px ui-monospace, Menlo, monospace; padding: 0 3px; border: 1px solid rgba(255,230,190,.25); border-radius: 3px; }
.ns-jr-toast { right: calc(max(14px, env(safe-area-inset-right)) + 92px); top: calc(max(14px, env(safe-area-inset-top)) + var(--ns-map-off, 0px) + 4px);
  padding: 7px 12px; border-radius: 10px; font-size: 12px; letter-spacing: .06em; pointer-events: none; opacity: 0; transition: opacity .3s ease; }
.ns-jr-toast.on { opacity: 1; }
@media (max-width: 560px) {
  .ns-jr { left: 8px; right: 8px !important; width: auto; top: auto; bottom: calc(max(14px, env(safe-area-inset-bottom)) + 62px); max-height: 46vh; padding: 10px 12px 12px; }
  .ns-jr.ns-hidden { transform: translateY(12px); }
  .ns-jr-keys { display: none; }
  .ns-jr h4 { margin: 9px 0 4px; }
  .ns-jr-name { font-size: 14px; }
}
@media (max-width: 400px) { .ns-jr-btn { width: 34px; height: 34px; right: calc(max(14px, env(safe-area-inset-right)) + 42px); } .ns-jr-toast { right: calc(max(14px, env(safe-area-inset-right)) + 84px); } }
`;
var ICON2 = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<circle cx="12" cy="12" r="8.5"/><path d="m15.2 8.8-2 4.4-4.4 2 2-4.4z"/><path d="M12 2.5v1.6M12 19.9v1.6M2.5 12h1.6M19.9 12h1.6" opacity=".55"/></svg>`;
var PAUSE = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3.5" y="2.5" width="3" height="11" rx="1"/><rect x="9.5" y="2.5" width="3" height="11" rx="1"/></svg>';
var PLAY = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 2.6v10.8a.6.6 0 0 0 .9.5l8.6-5.4a.6.6 0 0 0 0-1L5.4 2.1a.6.6 0 0 0-.9.5z"/></svg>';

// ../../src/ui/journeyHud.ts
var DURATIONS = [120, 300, 600, 900, 1800];
var PRESETS = [[0.25, "Slow"], [1, "Cruise"], [2, "Fast"]];
var MAX_SPEED = 2.5;
var durLabel = (s) => s % 60 === 0 ? `${s / 60} min` : `${(s / 60).toFixed(1)} min`;
var round = (v) => Math.round(v * 100) / 100;
var JourneyHud = class {
  constructor(bus2, state2) {
    this.bus = bus2;
    this.state = state2;
    if (!document.getElementById("ns-jr-css")) {
      const st = document.createElement("style");
      st.id = "ns-jr-css";
      st.textContent = JOURNEY_CSS;
      document.head.appendChild(st);
    }
    const b = this.btn;
    b.type = "button";
    b.className = "ns-jr-btn";
    b.title = "Journey (J)";
    b.setAttribute("aria-label", "Journey settings");
    b.setAttribute("aria-expanded", "false");
    b.setAttribute("aria-controls", "ns-journey");
    b.innerHTML = ICON2;
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggle();
    });
    b.addEventListener("pointerdown", (e) => e.stopPropagation());
    this.toastEl.className = "ns-jr-toast";
    this.toastEl.setAttribute("role", "status");
    this.build();
    document.body.append(b, this.el, this.toastEl);
    window.addEventListener("keydown", this.onKey);
    bus2.on("journey:biome", () => {
      this.last = -1e9;
    });
    if (state2.journey.trainSpeed > 0) this.resume = state2.journey.trainSpeed;
  }
  bus;
  state;
  open = false;
  btn = document.createElement("button");
  el = document.createElement("div");
  toastEl = document.createElement("div");
  q = (sel) => this.el.querySelector(sel);
  nameEl;
  subEl;
  kmhEl;
  progEl;
  barEl;
  slider;
  pauseBtn;
  nextBtn;
  chips = [];
  modeBtns = [];
  biomeBtns = [];
  durSel = {};
  last = -1e9;
  lastInput = -1e9;
  resume = 1;
  dragging = false;
  /** Requested speed (shown until the director echoes it in state). */
  wanted = Number.NaN;
  c = { kmh: -1, speed: -1, biome: "", sec: -1, prog: -1, txt: "", mode: "", start: "", durH: -1, durT: -1, next: -1 };
  toastT = 0;
  build() {
    const el = this.el;
    el.id = "ns-journey";
    el.className = "ns-jr ns-hidden";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "Journey");
    el.setAttribute("aria-hidden", "true");
    const seg = (items, attr) => items.map(([v, l]) => `<button type="button" data-${attr}="${v}" aria-pressed="false">${l}</button>`).join("");
    const opts = DURATIONS.map((s) => `<option value="${s}">${s / 60} min</option>`).join("");
    el.innerHTML = `<header><span class="ns-jr-name"></span><span class="ns-jr-sub"></span></header>
<h4>Train speed<b class="ns-jr-kmh"></b></h4>
<div class="ns-jr-row"><button type="button" class="ns-jr-ic ns-jr-pause" aria-pressed="false"></button>
<input type="range" min="0" max="${MAX_SPEED}" step="0.05" aria-label="Train speed multiplier"></div>
<div class="ns-jr-chips">${PRESETS.map(([v, l]) => `<button type="button" data-speed="${v}" aria-pressed="false" aria-label="${l} speed ${v}\xD7">${v === 0.25 ? "0.25" : v.toFixed(1)}\xD7<small>${l}</small></button>`).join("")}</div>
<h4>Next tunnel<b class="ns-jr-prog"></b></h4>
<div class="ns-jr-row"><div class="ns-jr-bar" role="progressbar" aria-label="Progress toward the next portal tunnel" aria-valuemin="0" aria-valuemax="100"><i></i></div>
<button type="button" class="ns-jr-next" aria-label="Next chapter: travel on to the next portal tunnel">Next chapter \u203A</button></div>
<h4>Journey</h4><div class="ns-jr-seg">${seg([["continuous", "Continuous Journey"], ["loop", "Loop Current Biome"]], "mode")}</div>
<h4>Start in</h4><div class="ns-jr-seg">${seg([["hokkaido", BIOME_NAMES.hokkaido], ["tokyo4500", BIOME_NAMES.tokyo4500]], "biome")}</div>
<h4>Time in each world</h4><div class="ns-jr-durs"><label>${BIOME_NAMES.hokkaido}<select data-dur="hokkaido" aria-label="Hokkaido duration">${opts}</select></label>
<label>${BIOME_NAMES.tokyo4500}<select data-dur="tokyo4500" aria-label="Tokyo 4500 duration">${opts}</select></label></div>
<div class="ns-jr-keys"><kbd>J</kbd> drawer \xB7 <kbd>[</kbd> <kbd>]</kbd> speed \xB7 <kbd>P</kbd>/<kbd>Space</kbd> pause \xB7 <kbd>N</kbd> next chapter</div>`;
    this.nameEl = this.q(".ns-jr-name");
    this.subEl = this.q(".ns-jr-sub");
    this.kmhEl = this.q(".ns-jr-kmh");
    this.progEl = this.q(".ns-jr-prog");
    this.barEl = this.q(".ns-jr-bar");
    this.slider = this.q("input");
    this.pauseBtn = this.q(".ns-jr-pause");
    this.nextBtn = this.q(".ns-jr-next");
    for (const t of ["pointerdown", "wheel", "touchstart"]) el.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
    el.addEventListener("click", (e) => {
      if (e.detail > 0) e.target.closest("button")?.blur();
    });
    this.slider.addEventListener("input", () => this.setSpeed(Number(this.slider.value), false));
    this.slider.addEventListener("pointerdown", () => {
      this.dragging = true;
    });
    window.addEventListener("pointerup", () => {
      this.dragging = false;
    });
    window.addEventListener("pointercancel", () => {
      this.dragging = false;
    });
    this.slider.addEventListener("change", () => this.setSpeed(Number(this.slider.value)));
    this.pauseBtn.addEventListener("click", () => this.togglePause());
    this.nextBtn.addEventListener("click", () => this.nextChapter());
    el.querySelectorAll("[data-speed]").forEach((x) => {
      const v = Number(x.dataset.speed);
      this.chips.push([v, x]);
      x.addEventListener("click", () => this.setSpeed(v));
    });
    el.querySelectorAll("[data-mode]").forEach((x) => {
      const m = x.dataset.mode;
      this.modeBtns.push([m, x]);
      x.addEventListener("click", () => {
        this.bus.emit("journey:mode", { mode: m });
        this.save({ journeyMode: m });
        this.kick();
      });
    });
    el.querySelectorAll("[data-biome]").forEach((x) => {
      const bm = x.dataset.biome;
      this.biomeBtns.push([bm, x]);
      x.addEventListener("click", () => {
        this.bus.emit("journey:start-biome", { biome: bm });
        this.save({ startBiome: bm });
        this.kick();
      });
    });
    el.querySelectorAll("[data-dur]").forEach((s) => {
      const bm = s.dataset.dur;
      this.durSel[bm] = s;
      s.addEventListener("change", () => {
        const sec = Number(s.value);
        this.bus.emit("journey:durations", { [bm]: sec });
        const d = { ...this.state.journey.biomeDurationsSec };
        d[bm] = sec;
        this.save({ biomeDurationsSec: d });
        this.kick();
      });
    });
  }
  toggle(on = !this.open) {
    this.open = on;
    this.el.classList.toggle("ns-hidden", !on);
    this.el.setAttribute("aria-hidden", String(!on));
    this.btn.setAttribute("aria-expanded", String(on));
    if (on) this.kick();
  }
  /** Current target multiplier: the pending request until the director reflects it. */
  get speed() {
    const s = this.state.journey.trainSpeed;
    if (!Number.isNaN(this.wanted) && performance.now() - this.lastInput < 900) return this.wanted;
    return s;
  }
  setSpeed(v, save = true) {
    v = round(Math.min(MAX_SPEED, Math.max(0, v)));
    if (v > 0) this.resume = v;
    this.wanted = v;
    this.lastInput = performance.now();
    this.bus.emit("journey:speed", { trainSpeed: v });
    if (save) this.save({ trainSpeed: v });
    this.kick();
  }
  togglePause() {
    const paused = this.speed <= 0;
    this.setSpeed(paused ? this.resume || 1 : 0);
    this.toast(paused ? `Resumed \xB7 ${this.resume.toFixed(2)}\xD7` : "Paused");
  }
  nextChapter() {
    const j2 = this.state.journey;
    if (j2.journeyMode === "loop") {
      this.toast("Looping \u2014 switch to Continuous to travel on");
      return;
    }
    const left = j2.biomeDurationsSec[j2.biome] - j2.biomeElapsedSec;
    this.bus.emit("journey:advance", { seconds: Math.max(1, Math.ceil(left)) });
    this.toast("Next chapter \u2014 the portal approaches");
    this.kick();
  }
  save(patch) {
    const j2 = this.state.journey;
    saveJourneyPrefs({
      startBiome: patch.startBiome ?? j2.startBiome,
      journeyMode: patch.journeyMode ?? j2.journeyMode,
      trainSpeed: patch.trainSpeed ?? j2.trainSpeed,
      biomeDurationsSec: patch.biomeDurationsSec ?? j2.biomeDurationsSec
    });
  }
  toast(msg) {
    if (this.open && !msg.startsWith("Looping")) return;
    this.toastEl.textContent = msg;
    this.toastEl.classList.add("on");
    clearTimeout(this.toastT);
    this.toastT = window.setTimeout(() => this.toastEl.classList.remove("on"), 1400);
  }
  kick() {
    this.last = -1e9;
  }
  onKey = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    const tag = t?.tagName ?? "";
    const typing = !!t && (t.isContentEditable || tag === "TEXTAREA" || tag === "SELECT" || tag === "INPUT" && t.type !== "range");
    if (typing) return;
    const k = e.key, code = e.code;
    if (k === " " || code === "Space") {
      if (tag === "BUTTON" || tag === "INPUT") return;
      e.preventDefault();
      if (!e.repeat) this.togglePause();
    } else if (e.repeat) return;
    else if (k === "j" || k === "J") this.toggle();
    else if (k === "p" || k === "P") this.togglePause();
    else if (k === "n" || k === "N") this.nextChapter();
    else if (k === "[" || k === "]" || code === "BracketLeft" || code === "BracketRight") {
      const up = k === "]" || k !== "[" && code === "BracketRight";
      const v = Math.min(MAX_SPEED, Math.max(0, Math.round((this.speed + (up ? 0.25 : -0.25)) * 4) / 4));
      this.setSpeed(v);
      this.toast(v ? `Speed ${v.toFixed(2)}\xD7` : "Paused");
    } else if (k === "Escape" && this.open) this.toggle(false);
  };
  update() {
    if (!this.open) return;
    const now = performance.now();
    if (now - this.last < 100) return;
    this.last = now;
    const j2 = this.state.journey, c = this.c;
    const sp = this.speed;
    if (j2.trainSpeed > 0 && Number.isNaN(this.wanted)) this.resume = j2.trainSpeed;
    const kmh = Math.round(Math.max(0, this.state.train.velocity) * 3.6);
    if (kmh !== c.kmh || sp !== c.speed) {
      this.kmhEl.textContent = `${kmh} km/h \xB7 ${sp.toFixed(2)}\xD7`;
      c.kmh = kmh;
    }
    if (sp !== c.speed) {
      c.speed = sp;
      this.slider.style.setProperty("--p", `${sp / MAX_SPEED * 100}%`);
      this.slider.setAttribute("aria-valuetext", `${sp.toFixed(2)} times`);
      const paused = sp <= 0;
      this.pauseBtn.innerHTML = paused ? PLAY : PAUSE;
      this.pauseBtn.setAttribute("aria-pressed", String(paused));
      this.pauseBtn.setAttribute("aria-label", paused ? "Resume the train" : "Pause the train");
      this.pauseBtn.title = paused ? "Resume (P / Space)" : "Pause (P / Space)";
      for (const [v, x] of this.chips) x.setAttribute("aria-pressed", String(Math.abs(v - sp) < 0.01));
    }
    if (!this.dragging && now - this.lastInput > 300 && Math.abs(this.slider.valueAsNumber - sp) > 1e-3) this.slider.value = String(sp);
    if (j2.biome !== c.biome) {
      c.biome = j2.biome;
      this.nameEl.textContent = BIOME_NAMES[j2.biome];
      this.el.dataset.biome = j2.biome;
    }
    const dur = j2.biomeDurationsSec[j2.biome];
    const sec = Math.floor(j2.biomeElapsedSec);
    const loop = j2.journeyMode === "loop";
    if (sec !== c.sec) {
      c.sec = sec;
      this.subEl.textContent = `${formatClock(sec)} in this world`;
    }
    const inPortal = j2.portalProgress > 0;
    const p = inPortal ? j2.portalProgress : loop ? 1 : Math.min(1, j2.biomeElapsedSec / Math.max(1, dur));
    const pr = Math.round(p * 500);
    if (pr !== c.prog) {
      c.prog = pr;
      this.barEl.firstElementChild.style.transform = `scaleX(${pr / 500})`;
      this.barEl.setAttribute("aria-valuenow", String(Math.round(p * 100)));
    }
    const ahead = Number.isFinite(j2.portalStart) ? j2.portalStart - this.state.train.trackDistance : Number.NaN;
    const key = inPortal ? 2 : loop ? 1 : ahead > 0 ? 3 : 0;
    const txtKey = key === 3 ? `p${Math.round(ahead / 100)}` : key === 0 ? `t${sec}/${dur}` : `k${key}`;
    if (txtKey !== c.txt) {
      c.txt = txtKey;
      this.progEl.textContent = key === 2 ? "Entering portal\u2026" : key === 1 ? "\u221E looping" : key === 3 ? `portal in ${(ahead / 1e3).toFixed(1)} km` : `${formatClock(sec)} / ${formatClock(dur)}`;
      this.el.dataset.loop = key === 1 ? "1" : "0";
      this.el.dataset.portal = key === 2 ? "1" : "0";
    }
    const nextState = loop ? 0 : Number.isFinite(j2.portalStart) ? 1 : 2;
    if (nextState !== c.next) {
      c.next = nextState;
      this.nextBtn.disabled = nextState !== 2;
      this.nextBtn.textContent = nextState === 1 ? "Portal ahead" : "Next chapter \u203A";
      this.nextBtn.title = nextState === 0 ? "Looping this world (switch to Continuous to travel on)" : "Jump to the next chapter (N)";
    }
    if (j2.journeyMode !== c.mode) {
      c.mode = j2.journeyMode;
      for (const [m, x] of this.modeBtns) x.setAttribute("aria-pressed", String(m === j2.journeyMode));
    }
    if (j2.startBiome !== c.start) {
      c.start = j2.startBiome;
      for (const [bm, x] of this.biomeBtns) x.setAttribute("aria-pressed", String(bm === j2.startBiome));
    }
    if (j2.biomeDurationsSec.hokkaido !== c.durH) {
      c.durH = j2.biomeDurationsSec.hokkaido;
      this.syncDur("hokkaido", c.durH);
    }
    if (j2.biomeDurationsSec.tokyo4500 !== c.durT) {
      c.durT = j2.biomeDurationsSec.tokyo4500;
      this.syncDur("tokyo4500", c.durT);
    }
  }
  syncDur(bm, sec) {
    const s = this.durSel[bm];
    const v = String(Math.round(sec));
    if (![...s.options].some((o) => o.value === v)) {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = durLabel(Math.round(sec));
      s.appendChild(o);
    }
    if (document.activeElement !== s) s.value = v;
  }
};

// preview.ts
var state = createWorldState();
var bus = new EventBus();
var j = state.journey;
var prefs = loadJourneyPrefs();
Object.assign(j, prefs);
if (prefs.startBiome) {
  j.biome = prefs.startBiome;
  j.biomeBlend = j.biome === "tokyo4500" ? 1 : 0;
}
var schedule = [];
var TK = ["avenue", "canyon", "shuto", "canyon", "canal", "avenue", "arcology", "bay"];
var HK = ["forest", "open", "station", "forest", "tunnel", "chalet", "pass", "gorge"];
var tail = 0;
var idx = 0;
function fill() {
  const d = state.train.trackDistance;
  while (tail < d + 11e3) {
    const ks = j.biome === "tokyo4500" ? TK : HK;
    const k = ks[idx++ % ks.length];
    const len = 400 + idx * 977 % 900;
    schedule.push({ kind: k, start: tail, end: tail + len, seed: idx });
    tail += len;
  }
  while (schedule.length > 1 && schedule[0].end < d - 4e3) schedule.shift();
}
bus.on("journey:speed", ({ trainSpeed }) => {
  j.trainSpeed = trainSpeed;
});
bus.on("journey:mode", ({ mode }) => {
  j.journeyMode = mode;
});
bus.on("journey:durations", (d) => {
  if (d.hokkaido) j.biomeDurationsSec.hokkaido = d.hokkaido;
  if (d.tokyo4500) j.biomeDurationsSec.tokyo4500 = d.tokyo4500;
});
bus.on("journey:advance", ({ seconds }) => {
  j.biomeElapsedSec += seconds;
});
bus.on("journey:start-biome", ({ biome }) => {
  j.startBiome = biome;
  bus.emit("fade:request", { durationMs: 800, midpoint: () => {
    j.biome = biome;
    j.biomeElapsedSec = 0;
    schedule.length = 0;
    tail = state.train.trackDistance - 3e3;
    fill();
    bus.emit("journey:biome", { biome });
  } });
});
state.camera.autoCinematic = true;
new Hud(bus, state);
var map = new RouteMap(bus, state, schedule, { curvatureAt: (u) => 6e-4 * Math.sin(u / 900) });
var jh = new JourneyHud(bus, state);
document.getElementById("app").addEventListener("pointerdown", () => {
  state.camera.autoCinematic = false;
});
var last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1e3);
  last = now;
  state.dt = dt;
  state.time += dt;
  const tr = state.train;
  tr.velocity += (tr.cruiseVelocity * j.trainSpeed - tr.velocity) * (1 - Math.exp(-0.5 * dt));
  tr.trackDistance += tr.velocity * dt;
  if (tr.velocity > 0.5) j.biomeElapsedSec += dt;
  const left = j.biomeDurationsSec[j.biome] - j.biomeElapsedSec;
  if (j.journeyMode === "continuous" && !Number.isFinite(j.portalStart) && left < 160) {
    const at = tr.trackDistance + 3e3;
    const i = schedule.findIndex((e) => e.end > at);
    schedule.length = i + 1;
    schedule[i].end = at;
    tail = at;
    schedule.push({ kind: "portal", start: at, end: at + 1250, seed: 1 });
    tail = at + 1250;
    j.portalStart = at;
    j.portalEnd = at + 1250;
  }
  if (Number.isFinite(j.portalStart)) {
    j.portalProgress = Math.max(0, Math.min(1, (tr.trackDistance - j.portalStart) / 1250));
    if (tr.trackDistance > j.portalEnd + 50) {
      j.portalStart = j.portalEnd = NaN;
      j.portalProgress = 0;
      j.biome = j.biome === "hokkaido" ? "tokyo4500" : "hokkaido";
      j.biomeElapsedSec = 0;
      idx = 0;
    }
  }
  fill();
  jh.update();
  map.update(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.__P = { state, bus, jh, map };
