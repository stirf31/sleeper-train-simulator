# Changelog

All notable changes to Northern Sleeper. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [Semantic Versioning](https://semver.org/). Dates are UTC.

Detailed notes per phase live in `STATE.md` (recent) and `docs/STATE-history.md` (Phases 1–7). This file is the
summary; where the two disagree, the code and `STATE.md` win.

## [Unreleased]

### Fixed — desert "ruled lines" from far
- The small crossing dunes (46 m) had near-straight, evenly spaced sharp crests that read as long ruled lines and
  corrugation from high views. They now meander, vary in spacing (30–75 m) and break into crescent segments whose
  height fades in and out (smooth at the breaks); slope distribution unchanged (>37°: 1.30 % vs 1.23 %).

### Added — Desert geology round (`worlds/desert/geology.ts`), 0 extra draw calls
- Inselbergs: granite domes and terraced sandstone buttes, 70–230 m tall, elongated along the wind, never closer
  than 245 m to the line; part of the ground height (GPU and CPU in lockstep), so sand banks against their feet.
- Gravel plains (reg): varnished pebbles over sand on flats stretches and on the aprons round each inselberg.
- Shaded with the same Journey-style terms as the sand (contrast diffuse, grain normal, rim, glitter); ripples and
  the ocean sheen are off on rock and gravel; shaded rock catches light bounced from the moonlit sand.
- Thinner desert haze (×0.7) with a 150 m height scale, so tall forms rise out of it and distant ranges separate.
- `tests/desert/lockstep.py` (GPU vs CPU ground, also run by the GitHub check), `verify/session/desert.py`,
  `__NS.desertInfo()` / `__NS.desertGo(u)`.

### Added — Tokyo realism round (facades), 0 extra draw calls (`worlds/tokyo4500/tkdetail.ts`)
- Weathering from a per-building age (Shōwa oldest): dirt streaks under sills and from the roofline, rust runs under
  some windows, repaired tile patches, sun-faded paint, a darker splash zone at street level. At night the dirt also
  dims the window-light glow on the wall, which is where streaks show.
- Less repetition: per-building tone and tint, podium cladding on some buildings, varied window proportions,
  buildings from near-vacant to busy.
- Interiors: kitchens, bare-bulb rooms, LED-lit rooms, storage rooms, plant silhouettes on sills.
- Billboards and screens light the facades that face them: the 10 nearest the camera as one-sided rectangular
  lights, faded by distance against the next-nearest, so none pops.
- `?tkfx=age,variety,interiors,boardGain` (`0,0,0,0` = previous look); `verify/session/tokyo.py`; `__NS.boards()`.

### Added — atmosphere
- Two-layer analytic atmosphere in the shared fog (`shaders/aerial.ts`), 0 extra draw calls:
  - haze weighted by air density along the view ray (exponential in height, closed form): valleys thicken, peaks
    clear — far caldera rim contrast +5–10 %;
  - ground mist (radiation fog) in Hokkaido: forms on clear, calm nights, thickest before dawn, burns off after
    sunrise, absent in snow, in tunnels and near the caldera; lit like the low sky (moon corona, dawn);
  - Tokyo: thin humid haze plus light from the four nearest neon zones scattered into the air;
  - Desert: haze weighting only; the air stays clean.
- `?atmo=off` shows the previous fog; `verify/session/atmo.py` (fixed shots) and `atmo_motion.py` (popping check).

### Added
- Live demo on GitHub Pages (https://stirf31.github.io/sleeper-train-simulator/).
- GitHub Actions workflow `.github/workflows/deploy.yml`: every pull request and push runs `npm ci`, typecheck,
  build and `verify/verify.py` (headless Chrome, SwiftShader); pushes to `main` deploy `dist/` only if all pass.
  QA screenshots are kept as a run artifact.

## [0.1.0] — 2026-12-17

First tagged baseline. Everything below was built during December 2026 and is included in this version.

### Added — handover (2026-12-17)
- README, HANDOVER, ARCHITECTURE, AGENTS, CLAUDE, CHANGELOG, ROADMAP, KNOWN_ISSUES, ASSETS, LICENSE
  (all rights reserved) and seven architecture decision records in `docs/adr/`.
- `verify/golden.py`: 17 reference screenshots across Hokkaido, Desert and Tokyo → `docs/screenshots/`.
- `verify/session/`: QA scripts for the caldera, mountains and window-light ledger.
- QA scripts run from any checkout: repository root from `NS_ROOT` (default: two levels up), Chrome from `CHROME`.

### Changed — window light without popping
- Exterior light in the cabin is tracked in a **light ledger**: every lamp or sign keyed to its place on the line and
  kept until it fades below visibility. Four beam slots on desktop, three on low; one slot is always kept free for the
  light that is fading out (the old two-slot scheme overwrote a still-visible light in one frame).
- Fades follow distance travelled, so a stopped train holds its light.
- Brightness uses soft compression `0.75·l/(l+0.35)` with a total cap of 0.8 instead of a flat cap at 0.45.
- Signs throw 70 % of their true colour (was 15 %).
- Lamps add a faint glow to the window wash before and after their patch.
- Debug: `?lightdebug` overlay and `__NS.beamDebug()`.

### Changed — caldera lake replaces the Glacier Pass; matte rock
- New `caldera` route event modelled on Lake Mashū: frozen lake below an even rim, lava-dome island, stratovolcano on
  the far rim, open water lead, pressure ridges, mist under the rim. CPU (`core/terrain.ts`) and GPU
  (`shaders/chunks.ts`) heights in lockstep.
- Mountain section is now foothills → caldera → forest → tunnel → foothills → forest.
- Terrain rock is matte (albedo 0.085–0.155, roughness 0.86–0.94; was 0.045–0.085 / 0.38). Tunnel granite dry
  roughness 0.82–0.94.
- Corridor terrain columns 20 m out to 1.9 km; far columns ≤ 110 m.

### Removed
- Gorge + arch bridge set piece and the second mountain pass are no longer scheduled (code kept, see KNOWN_ISSUES).
- Glacier tongue and icefall.
- Train sound module (added and then removed at the owner's request).
- Berth night light; window sill and brass nosing (it caught the candle as a hot streak).

### Added — present-day Tokyo, billboards, Blender kits
- Present-day archetypes (mansions, office, kanban-kenchiku shophouse, pencil building); far-future types become accents.
- Rooftop billboards and LED walls (70 % LED, 30 % floodlit posters) on the existing mega-ad draw.
- Blender-generated near-field kits (viaduct parapets, troughs, lamps; station coping, fences, benches; desert sand
  fences) with 14 tiling WebP material layers. See ASSETS.md.

### Added — window light spill
- Each carriage window is a Lambertian area emitter (exact polygon form factor) lighting snow, sand, granite,
  platforms, trees and snowflakes; per-window occupancy, curtains, blinds and colour spread.

### Fixed — train ride
- Curvature now blends continuously between route events (it stepped and caused a one-frame "clip down" of up to
  8.3 mrad roll).
- New per-carriage spring-damper ride on two bogies with track-fixed irregularity, independent of frame rate.
- Jerk-limited acceleration; station stops rest on the mark without overshoot.

### Added — cabin
- Ground-truth calibration against Blender Cycles (`verify/gt/`); candle self-shadow, fitted light-term weights.
- Cabin photorealism round 1: transmitting lamp shades, fixture bounce, analytic AO, burl walnut.
- Tone mapping ACES → AgX (`?tone=aces` keeps the old curve).
- Lights-off mode is genuinely dark (room ≈ 3–6/255).
- Roller blind (key B, HUD, `?blind=`).
- Exterior light through the window as an area light (sky above, snow/street below) plus moving key beams.
- Rounded window frame, gasket and glass edge (contact shadow, glass-thickness rim).

### Added — Desert Sand Sea (third world)
- Cycle Hokkaido → Desert → Tokyo → Hokkaido through the 1250 m portal.
- Transverse dunes with slip faces, ripples and grain glints; pylon line; date palms; oasis and whistle-stop halts.
- Desert night sky: denser star field and Milky Way. Stars are fixed to the sky frame in every world.

### Added — journey
- Skip to next sight / next tunnel (keys F / T, drawer buttons).
- Hokkaido stations in three variants (whistle-stop, staffed, passing loop) with 16 fictional names.
- Tunnel lamp rhythm: single sodium lamps with a triple cluster near each end.
- Time of day (dusk → night → pre-dawn → dawn → morning) and Markov weather.
- Station stops with braking curve and dwell.
- Vegetation and window-portal culling (seated 2.16 → 0.60 M triangles).

### Added — Phases 8–11
- Phase 11: winter vegetation (Ezo spruce, birch, oak, rime larch, shrubs, grass) with LOD crossfade and streaming.
- Phase 10: ground snow with drifts, sastrugi, ripples and footprint-aware glints.
- Phase 9: photoreal window glass (simulated beads, melt runners, haze, frost; refraction through drops).
- Phase 8: sign rendering fix (z-fighting) and a library of 49 original neon sign designs.

### Added — Phases 1–7
- Phase 7: calmer neon flicker, mega-ad screens with original mascots, carriage livery and detail.
- Phase 6: snowy Tokyo with eight archetypes, neon system, steam, SSR on slush.
- Phase 5: journey director, portal tunnel to Tokyo 4500, journey HUD.
- Phase 4: ridged mountains, physical sky, snow glints, window glass, granite tunnel, route map.
- Phase 3: Auto-Cinematic director, anchored shots, observation-lounge nose, mobile framing.
- Phase 2: event schedule (forest, chalets, station, crossing, tunnel), light pools, interior windows.
- Phase 1: visual prototype — warm cabin, cold exterior, falling snow.

[Unreleased]: https://github.com/stirf31/sleeper-train-simulator/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/stirf31/sleeper-train-simulator/releases/tag/v0.1.0
