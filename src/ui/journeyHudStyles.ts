/** Styles + icons for the journey drawer (src/ui/journeyHud.ts). Matches hud.ts / routeMap.ts: dark glass, amber accents. */
export const JOURNEY_CSS = `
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
.ns-jr[data-biome="desert"] .ns-jr-name::before { background: #f0c47a; color: #e08a4a; }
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
.ns-jr-skips { display: flex; gap: 8px; margin-top: 8px; }
.ns-jr-skips .ns-jr-next { flex: 1; }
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

export const ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<circle cx="12" cy="12" r="8.5"/><path d="m15.2 8.8-2 4.4-4.4 2 2-4.4z"/><path d="M12 2.5v1.6M12 19.9v1.6M2.5 12h1.6M19.9 12h1.6" opacity=".55"/></svg>`;
export const PAUSE = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3.5" y="2.5" width="3" height="11" rx="1"/><rect x="9.5" y="2.5" width="3" height="11" rx="1"/></svg>';
export const PLAY = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 2.6v10.8a.6.6 0 0 0 .9.5l8.6-5.4a.6.6 0 0 0 0-1L5.4 2.1a.6.6 0 0 0-.9.5z"/></svg>';
