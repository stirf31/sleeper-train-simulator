# Known issues

Each item has a reproduction. Run the dev server (`npm run dev`) and open the URL shown; add `?test` to stop the
render loop and use the `window.__NS` hooks from the browser console.

## Visual

1. **Low tier fogs the far caldera rim.** Fog reaches 100 % at 0.85 × chunk radius (1900 m on low), so the far rim
   (~1.4–1.6 km) is mostly fogged.
   Repro: `?quality=low&test`, then `__NS.jumpTo('caldera', 0)` and switch to the At-the-glass camera (key 3).
   Accepted for now; desktop and medium are fine.
2. **Window light is not occluded by curtains, bed or mullions** — only by the table and the window opening.
   Repro: Tokyo at night, lights off, bed view (key 2): beams cross the bed where the frame would block them.
3. **Slight serration on the gorge rim** (unscheduled set piece). Repro: only via code, since the gorge is no longer
   on the route (see #8).
4. **Cabin ~0.6 stop darker than the Cycles reference** in seated views; headboard reading-light halo and the
   window-side wall near the camera are too dark. Repro: `verify/gt/` (needs `pip install bpy`).
5. **SSR reflects thin neon tubes dashed** on the high tier (single bounce from last frame, no temporal resolve).
   Repro: Tokyo, tracking camera (key 5), look at wet street under tube signs.
6. **Large Tokyo pieces bend only at their corners** — slight shear on tight curves.
7. **Bore mouths pick up sky light for ~40 m** before the tunnel factor saturates.
   Repro: `__NS.jumpTo('tunnel', -60)` and step forward.
8. **Window drops refract only the on-screen frame**: at very narrow fields of view the deviated rays clamp to the
   screen edge. Repro: `verify/glass/macro.py`.

9a. **Inselberg bases facet slightly** at 0.5–1 km: the dome's steep base is steeper than the 12 m terrain
    columns there. Repro: `verify/session/desert.py` shot `window-berg-dome`.
9b. **(Fixed Dec 2026)** ~~Desert ranges barely separate more~~ with the new atmosphere: the relief is only tens of metres, so the
    height-weighted haze has almost no effect there. More separation would need a low dust haze, which the owner
    ruled out (desert air stays clean). Repro: `verify/session/atmo.py` shots `ds-*` with and without `atmo=off`.
9c. **Mist heights use world y after the track bend**: on long grades the mist ceiling drifts a few metres at
    2–3 km. Not visible under the haze so far.

## Code

9. **Unscheduled gorge / pass / bridge code** is still compiled and partly wired: `routeMap.ts` labels `gorge` as
   "Bridge", `director.ts` keeps a gorge vista shot that can no longer trigger, `bridge.ts` (535 lines) and the
   gorge terrain still exist. Decide: remove, or reinstate (owner removed it on purpose — ask first).
10. **Stale comment**: `src/systems/performance.ts` line 13 still says "ACES filmic tone mapping"; the code uses AgX
    (ACES only with `?tone=aces`).
11. **`U.uWinSrc` / `uWinSrcCol`** are still written by `environment.ts` and read by a cabin debug dump, but no shader
    uses them since the ledger replaced the two-lamp beams. Safe to remove with the debug field.
12. **Files over 300 lines** (project rule is < 300): cabin.ts 1443, environment.ts 1145, stations.ts 585,
    signs/layout.ts 546, surface.ts 545, bridge.ts 535, reflections.ts 437, features.ts 414, main.ts 411,
    weather.ts 401 and nine more up to 389. See ROADMAP P1.
13. **Debug hook `__NS.calderaInfo()`** is QA-only and exposed under `?test`; harmless, but not product code.

## Tooling and assets

14. **QA needs Chrome with SwiftShader** (headless, Linux tested). Real-GPU FPS has never been measured; all
    performance numbers are from a CPU rasteriser.
15. **Kit textures are WebP, not KTX2**: the downloaded `toktx` binary could not be run in the build environment.
    Costs GPU memory and upload time, not looks.
16. **The artifact host serves no `.bin`**, so kit geometry is base64 inside JSON (`public/kit/*.json`), ~33 % larger.
