# Northern Sleeper — STATE (compact; full history in docs/STATE-history.md)

## Status
- Phases 1–4 done (Hokkaido). **Phase 5 done:** journey director + portal tunnel → Tokyo 4500, pacing HUD, SSR. **Phase 6 done:** snowy Tokyo, 8 archetypes, neon.
- Verify: `tsc --noEmit`, `node scripts/build.mjs`, `verify/verify.py` (+`biome` scenarios), `verify/journey.py`, `verify/phase4.py`.

## File map (new / changed in Phase 5)
- `types/world.ts` — `JourneyState` (biome, biomeBlend, startBiome, journeyMode, trainSpeed, biomeDurationsSec, biomeElapsedSec, portalProgress, portalStart/End); Tokyo event kinds + `portal`.
- `core/EventBus.ts` — `journey:speed|mode|start-biome|durations|advance|biome`.
- `systems/journeyDirector.ts` — streamed schedule, portal planning, swap & crossfade.
- `worlds/tokyo4500.ts` + `worlds/tokyo/*` (16 modules) — instanced megacity (subagent).
- `systems/reflections.ts` (SSR + wet/puddle/ripple patch + history pass), `planarReflector.ts` (low tier), `cityEnv.ts` (cubemap).
- `shaders/common.glsl.ts` — shared hash/FBM (re-export), Fresnel, anchored noise, snow glints, neon light, aerial fog (re-export).
- `ui/journeyHud.ts`, `journeyHudStyles.ts`, `journeyPrefs.ts` (subagent); `ui/routeMap.ts` Tokyo telemetry.
- Touched: environment (schedule hand-off, biome visibility, extra lights), lighting (Tokyo sky/cloud deck), weather (snow in both worlds),
  cabin (glass only — interior untouched), patches (damp film, nsSnow/nsThaw), camera (street-level clamp in Tokyo), train (speed easing, wet panels).

## Journey constants
- Defaults: Hokkaido 300 s, Tokyo 600 s, continuous, speed 1.0 (0…2.5, pause = 0). Prefs: localStorage `ns.journey.v1`,
  URL `?biome=tokyo4500 &speed= &journey=loop &dur=300,600`.
- Schedule window: 9 km ahead / 3 km behind, chunk = f(seed, epoch, index) (mulberry32 ∘ hash2) → never repeats, no growth.
- Portal: 1250 m, constant curvature 1/520 (mouths invisible from the core). Planned only when its core would be reached at
  the deadline AND ≥ 3000 m ahead (beyond 100 % fog) AND ≤ 180 s before the deadline (slow trains arrive late, never early).
- Swap at the core (progress 0.5, tunnelFactor > 0.98); biomeBlend crossfades over progress 0.34–0.66 (all in darkness).
- "Next chapter": advance the clock; if the biome is spent → dip to black, cut to 260 m before the portal mouth.
- Loop mode: no planning; a far portal is re-planned away, a near one is ridden as a plain bore (no swap).
- Train: ≤ 3.0 m/s² up, 3.5 m/s² down, τ 1.25 s settle; sway/vibration k = (v/19)^0.7 ≤ 1.9; rail-joint cadence ∝ distance.

## Phase 6 — snowy Tokyo, archetypes, neon (3 specialists on contract `types/tokyoLighting.ts`)
- Contract: NeonZone / BuildingSocket / CityChunkExport (track space; nz = component along +u); hand-off via
  `worlds/tokyo4500/registry.ts` (publish/retire per chunk, uploadNearest → U.uNeonPos/uNeonCol, 8 nearest).
  GLSL hand-off globals in patches.ts: `nsSnow` (powder 0..1, set by surfaces) / `nsThaw` (slush/ice, read by SSR).
- Shared GLSL (common.glsl.ts): SNOW_GLSL (ns_iceGlint, ns_snowUp = smoothstep(0.55,0.85,N.y)), NEON_GLSL
  (ns_neonLight wrap-lit, ns_neonNear for particles/glass), ANCHORED, FRESNEL. RIPPLE_GLSL unused (rain removed).
- A (architecture, `worlds/tokyo4500/{archetypes,buildings,blocks,midfar,infra,kitbash,streets,surface,exports}`):
  archetypes deco-arcology, zakkyo-pencil, brutalist-mega, glass-monolith, energy-pylon, infrastructure,
  capsule-stack, temple-podium (+ far-field); 2 kitbash atlases (vents, AC, masts, dishes, cooling towers, tanks,
  elevator cores, pipes, skybridges); thermal streets: drifts on curbs/medians, slush/black ice (rough 0.035–0.3)
  on heated lanes / vents / storefronts. Windward rime kept faint (0.12, fine noise) — coarse noise read as camouflage.
- B (neon, `neon{System,Shaders,Atlas,Mount,Kinetic,Lights}.ts`, reflections, cityEnv, bloom): tube = SDF axis,
  core mix(glass, (1,.98,.95), .72)·exp(−5x²)·4.2, glass ×(1.4+2.2(1−cosθ)^5), halo t/(|d|+.5t) on backing only;
  flicker hum60 / buzz / pulse / steady by era (integer hashes); SDF atlas 2048² (1024² low); 3 draws total.
  Reflections ∝ nsThaw·(1−nsSnow) on streets, (1−nsSnow) on facades/panels; vertical stretch 5/4/3 taps.
  Bloom threshold 1.25, smoothing 0.55, intensity 0.85, radius 0.68, levels 7/5/4.
- C (weather, steam.ts, cabin glass, tests/verify-tokyo-snow.mjs): rain removed (U.uRain ≡ 0); same Hokkaido
  snow (world + near + bokeh + slipstream) in Tokyo, denser (≈0.8), column down to the street; flakes rim-lit by
  the 8 neon zones (forward-scatter phase); steam: 1 draw, 1024/704/448 quads, 32 emitters (manholes + roof vents);
  Tokyo fog exp² 0.00056 + 0.00038·snowfall. Glass keeps Hokkaido frost/melt in both worlds + neon-tinted sparkle.

## Phase 7 — moved to docs/STATE-history.md (neon calm-down, mega ads, train livery)

## Phase 8 — sign rendering fix, sign library, distribution (4 agents)
- Root cause (Agent 1): sign planes sat 4 mm in front of full steel case boxes; with near 0.03 m the depth step
  exceeds 4 mm beyond ~45 m → case won in patches (black triangles on blades) and shimmered with motion.
  Fix: open-rim cases closed by the sign face + polygonOffset on backing. Rules: docs/SIGN_RENDERING_RULES.md.
- Sign library (Agent 2, `signs/`): 49 original designs, 8 families, SDF tube atlas, one instanced box per sign
  (face = housing surface) + hardware, 1 draw call. Shader animations: powerup, buzz, chase, cycle, pulse, scroll, frames.
- Layout (Agent 3, `signs/layout.ts`, `megaClaims.ts`): aspect-matched slots, design de-dupe, palette balance,
  hero pieces rare; mega screens ~3/km, 13 campaigns (6 without characters). neonSystem wires layout → renderer;
  NeonMount.signsOff keeps only kinetic installations.

## Phase 9 — photoreal window glass (water, snow, haze, frost, reflection)
- Late layer (`systems/glassPass.ts`, LATE_LAYER 5): the glass + every see-through cabin piece in front of it (flame, halo,
  smoke, crystal / pendant glass) skip the main RenderPass. Composer: Render → History → LateGlassPass → Effects. The
  history copy is therefore glass-free and current; the pass copies colour + depth (gl_FragDepth) into the output buffer
  and draws the late layer on top (MSAA-safe). History is forced on while the cabin is in view (`forceHistory`).
  Post off: `perf.afterPlainRender` draws the late layer, glass falls back to an unrefracted tint (uBgOn = 0).
- Sim (`heritage/windowSim.ts` CPU, `windowSimGpu.ts` GPU), mm on the pane, 30 Hz: ≤ 2000 condensation / melt beads
  (power law, median 0.4 mm), flakes 1.5–4 mm (soft lobe clusters) melting into beads that join resting drops, ≤ 25
  sliders (2–5 mm): gravity + v²-coupled wind, per-drop wander, curl field, stick-slip (dirt, wet-track memory grid),
  coalescence (volume adds, surge), irregular micro-bead residue. Targets (half float): tDrops 2048² (R snow, GB analytic
  cap slope, A signed distance to the rim, MAX-blended) and tTrail half-res (R wiped haze, G wet film; uneven re-fog,
  slowest on the bottom rail). Stamps carry their age, so headless stepping keeps the trail history. +3 draws per tick.
- Glass (`heritage/glassMaterial.ts`, premultiplied over the copy): water = exact refraction through the cap with RGB
  dispersion into the glass-free HDR history (mip from slope derivatives), TIR rim mirrors the cabin darkly, warm candle
  glint with energy-conserving specular AA, faint cool rim; outline from the SDF with 1-px analytic AA. Haze blurs (mip
  3.5), 1 % centre → ~24 % at the frame, wiped by tracks. Frost: ridged crystals 2–7 cm on the bottom rail feathering
  into mist, runoff channels from the trail map, point ice glints. Cabin mirror sized to the viewport (0.7/0.55/0.4,
  capped, 4× MSAA on high/medium) + 4-tap soft read → no lampshade stair-steps.
- QA: `verify/glass/{shoot,ab,macro,dump}.py`; hooks `__NS.windowFocus/windowStats/dumpWindow` (`dev/windowQa.ts`).

## Phase 10 — ground snow (Hokkaido terrain only; falling snow untouched)
- `shaders/snowGround.glsl.ts` (ns_snowDrift / ns_snowGlints / ns_snowVelvet) patched into buildGroundMaterial
  (environment.ts, cache key ns-ground-v5). Drifts: domain-warped, patchy mounds ~6 × 16 m / ≤ 0.6 m with rounded
  crests and occasional wind-cut lips (a periodic dune profile read as mowed-lawn stripes) — normal only, the CPU
  terrain mirror is unchanged; scalloped sastrugi ~1.2 × 2.6 m, broken ripples ~12 cm; octaves fade by pixel footprint and return
  as roughness. Footprint = distance · U.uPxAngle / √cosθ (set per frame in main.ts) — fwidth of the varyings jumped
  at triangle edges and showed creases.
- Matte body: snow F0 ×0.3, roughness ≥ 0.9, clearcoat only on glacier ice; velvet = three sheen (medium/high) +
  wrap / forward-scatter rim; hollows: albedo → (0.74, 0.76, 0.98) and blue-violet sky fill, lit crests white.
- Glints: 60 / 18 / 5 crystals per metre blended by footprint, point spots, ~4° lobe (twinkle with the view) for the
  moon, our window light and lamp pools. QA: `verify/snow/shoot.py` (presets + close look + 4 cm twinkle pair).

## Phase 11 — winter vegetation (systems/vegetation/*, replaces the fir / birch TreeFields)
- species.ts (kit.ts geometry: parallel-transport tubes, snow pillows on limb tops, cards, ribbons; atlas.ts canvas
  2×2: bare twigs, hoarfrost, oak leaves, spruce spray): slim Ezo spruce (16 whorls of tented spray boughs, bare base;
  826 tris / mid 11 whorls ≈ 330 / far + needle core ≈ 150), gnarled birch 1–2 stems (1.1k / 1.9k, far 204), spreading
  focal oak (2.5k, staggered limbs, marcescent leaf cards low inside), rime larch (386 / 18) + rime shrubs (154).
- material.ts: one program for every tree; aMat = (kind, snow capacity). Snow = smoothstep(0.18, 0.62, N·up + breakup)
  × capacity, applied after vertex colours; spruce snow rides the bough ridge in clumps (dark needle fringe); hoarfrost
  rim sheen + moon glitter; leaf back-light; alpha-to-coverage on the high tier (4× MSAA), stochastic cut-out below.
  LOD crossfade = dither on the instance's |x| (uFade in/out).
- placement.ts: toroidal Bridson patterns (4 per band, 48 m tiles), stand noise × route context (ecoAt in
  environment.ts) × slope, ridge/valley from terrain curvature (22 m ring), species weights by habitat, saplings and
  shrubs on stand fringes, focal oak / lone spruce per 160 m segment with a 24 m clearing. grass.ts: 84-tri clumps at
  tree bases, along the pole line, on scoured open ground (density ×1 / 0.75 / 0.5 by tier).
- index.ts: 15 pools (near 0–51 m, mid 46–98 m, far 92–520 m, solo oak + grass), 8 m strips streamed (≤ 3 per frame,
  whole window on (re)start), packed instances (swap-remove, mesh.count = live), full pool → sibling → coarser band.
- Budgets (headless): vegetation tris high 0.8–1.8 M, low 0.29–0.62 M; draw calls exterior 56 (was 44), seated 122
  (budget 140); CPU ≈ 0.1 ms / step. QA: verify/veg/{shoot,scene}.py, build-preview.mjs; __NS.vegStats / vegFind.

## Tokyo viaduct lamps (Dec 2026)
- viaduct.ts strip unit is now 3 bays (VIADUCT_UNIT 75 m): catenary posts at every joint, lamps only one per side per
  75 m, staggered 37.5 m, each on its own post (bare catenary posts removed); lampPhases() drives both collectLights
  and the light zones in infra.ts, so no light falls where no lamp stands. Lamp pool k 1.4 → 0.6, r 14 → 11;
  lamp-head emissive (5, 3.6, 2.4) → (2.2, 1.6, 1.1). 3× fewer lamps, no blown-out snow on the deck.

## Phase 12 — culling, time of day + weather, station stops (Dec 2026)
- **Vegetation culling** (`vegetation/index.ts`): each pool keeps packed master matrices/colours; every rendered frame
  `cull()` copies only instances whose bounding sphere (world space, track bend applied) passes the camera frustum —
  and, when seated, the window portal (`cabin.portalPlanes(eye)`: 4 planes from the eye through the pane edges,
  +18 cm for refraction) — into the instance buffers (`mesh.count` = visible, mesh hidden at 0). A-B pixel diff
  culled vs unculled ≤ 6/255 (seated/bed/tracking/window). Seated desktop 2.16 → 0.60 M tris, tracking 2.0 → 0.45 M.
  Test hook `__NS.setCulling(on, portal)`. Other `frustumCulled=false` objects reviewed: bent track geometry, sky,
  ground/far ground, snow volumes, Tokyo street/water/clouds — all must stay (bend / always in view).
- **Sky director** (`systems/skyDirector.ts`, runs before lighting/weather): clock phase 0..1 (default 40 min cycle):
  dusk 0 → night 0.16 → pre-dawn 0.56 → dawn 0.74 → morning 0.88. Derives `twilight` + `dawn`. Lighting has a dawn
  palette `D` (lighter rose-grey sky, brighter cold key), `uDawnGlow` added in `ns_sky` (east, opposite the dusk
  afterglow, so fog takes it too), stars fade with dawn and cloud, moon disc dims under cloud. Weather is a seeded
  Markov walk clear/light/steady/heavy/blizzard with dwell times; multipliers `atmosphere.weather.{snow,wind,fog,cloud}`
  ease in 14–40 s and scale snowfall, wind, fog (Tokyo damped). Window glass flake/runner rate follows snowfall.
  URL `?time=dusk|night|predawn|dawn|morning|0..1` (freezes), `?cycle=s`, `?weather=phase|auto`; tests default to a
  locked 'steady'. API `__NS.setClock(t, run)`, `setWeather(p|null)`, `sky()`. `twilightRate = 0` still freezes.
- **Station stop** (`environment.stationStop`, `train.update`): braking on v = √(2·a·x) to a stop mark (platform
  centre + 1.8 m, nameboard just ahead of our window), brake 0.55 m/s² × max(1, speed), eased over the last 8 m;
  dwell 28 s (paused journeys wait), pull-out at 0.45 m/s² blending to normal over 150–500 m. `train.stop` =
  run/braking/dwell/departing, `dwellLeft`; HUD shows "Shirakaba · departs in N s". `?nostop`, `__NS.setStops`,
  `__NS.stopInfo()`. Verified at 1× and 2.5×: rests exactly on the mark.

## Window frame + seated glass edge (Dec 2026)
- `heritage/geo.ts`: `RoundRectX` (arc-length sampled rounded opening), `sweepX` (profile swept round it, analytic
  normals = profile normal ⊗ perimeter normal, seam at bottom centre), `RoundRectCurveX` (TubeGeometry path).
- `heritage/shell.ts`: square reveal liners removed. Room surround bevel now 4 segments. Reveal = one walnut sweep
  (`REVEAL_PROFILE`: flush with the bezel, 4 mm cove, 6 mm convex glazing bead, slope to the glass); EPDM gasket
  `TubeGeometry` (r 4.5 mm, inset 18 mm, `H.rubber` roughness 0.72); outside the pane a rubber lip + dark rounded
  body-skin reveal hide the square wall blocks. `OPEN`, `GASKET`, `GLASS_INSET` are shared with the shader.
- `heritage/glassMaterial.ts`: `uOpen` (visible glass half sizes + radius) → `edgeDist` (rounded-rect SDF, m).
  Contact shadow over the outer 1.5–3 cm, 2–5 mm green glass-thickness rim (wider at grazing angles), haze and frost
  measured along edgeDist (frost banks up in corners, thin rim on sides/top, thick bottom rail) and feathered into
  the seal. Draws: seated 121 → 123 (Hokkaido), 131 (Tokyo); budget 140.

## Exterior light through the window (Dec 2026)
- Interior shader patch (`cabin.ts`, program `ns-interior-v4-<tier>`):
  - **Area light:** the old point-approximation fill is replaced by the exact Lambert polygon form factor of the
    visible glass (`nsWinFF`), split at the shaded point's height. Below that height = snow / street radiance
    (`uWinSnow`), above = sky (`uWinSky`), so the vault gets snow bounce and floor/bed get sky; the recesses beside
    the window fall off naturally. Weak bounce floor `uWinBounce` (0.11 × window radiance).
  - **Beams:** `nsAperture` (rounded opening SDF, penumbra ∝ source size × distance behind the glass, frosted
    bottom band dimmer and softer, table + sill occlusion) masks the moon and, via `RE_Direct`, two practical lamps
    (`U.uWinSrc`, picked in `environment.writePools`) plus the nearest neon zones in Tokyo (`NS_NEON_N` = 8, 4 on
    low). Falloff r²/(r²+d²) faded by 4 radii — signs 25–35 m away still reach in.
- CPU (`cabin.update`): radiance from live sky / zenith / dawn glow / moon / cloud; Tokyo street = cool grey-blue +
  0.22 city glow (the colour comes from the neon beams); × (1 − tunnelFactor); dark-adaptation gain
  (1 + 2.6·twilight). `winGain` / `__NS.setWindowLight(k)`, `__NS.windowLight()` for QA.
- Tunnels: sparse sodium service lamps on the right wall every 52 m (one merged mesh + pool lights), the only
  light that sweeps through the compartment in the bore. Exposure for lighting 'off' 1.45 → 1.8.
- Draws unchanged (desktop seated 123, Tokyo max 131, mobile 110–115).

## Window light round 2 + roller blind (Dec 2026)
- Calm Tokyo light (`cabin.calmNeon`): only window-side zones, recoloured to two hues (cool cyan-blue / warm
  amber-rose, 15 % of the original kept), flicker dropped, each cross-fades in/out (~0.6 s τ) keyed to its place on
  the line, strongest 4 (2 on low) into `uCabNeonPos/Col`. Tokyo street base: cool grey-blue + 0.18 city glow.
- Lamp adaptation: window light × {off 1, candle 0.62, dim 0.4, bright 0.3} (eased); bounce floor 0.11 → 0.24 with
  every lamp out. Hokkaido lit modes are back near their old look; 'off' reads as moonlit blue.
- Roller blind: `state.cabin.blind` 0..1, `cabin:blind` event, HUD "Blind" Open/Half/Closed, key B, `?blind=`,
  `__NS.setBlind(v, instant)`. Separate fabric plane + brass bar (`buildBlind`, `BLIND` in shell.ts), eases at
  0.4 m/s, texture unrolls. Shader: area light only below the blind, the drawn part glows with 6 % transmitted
  light (`uBlindL`, also the fabric's emissive), beams through it ×0.05. Portal culling stops at the blind.
  Draws +2 (desktop seated 125, mobile 112).

## Hokkaido stations (Dec 2026)
- `systems/stations.ts`: three variants built per station event (seeded), disposed when it leaves the events list:
  **A** whistle-stop (short stone-faced platform, timber shelter, lamp, signboard; the train runs through),
  **B** staffed (clapboard house with corrugated gable roof, snow pillows + rolls + icicles, road-side gabled porch,
  glazed sliding doors with real mullions, fake-interior windows; freestanding gabled platform canopy with knee
  braces and lamps; benches, daruma stove, timetable, vending machine, tubular fence; house set back at x ≥ 12.4 so
  the Alongside camera (x 10.5) stays clear), **C** passing loop (B + raised siding at x −4.3 with buffer stops,
  mirrored far platform/shelter/lamp, covered footbridge, KiHa 40-style railcar with lit windows; poles hidden).
- 4 draws per station: vertex-coloured world material (bend, snow on up faces, pools), vertex-coloured HDR glow
  (`MeshBasicMaterial` patched for bend/fog, `beginnormal_vertex` injected), fake-interior windows, signboard canvas.
  Lights go into the shared pools (canopy lamps every other bay, lamp posts, vending machine, porch).
- Names: `STATION_NAMES` (16 fictional, hand-checked kanji/kana/romaji) in line order; JR Hokkaido-style signboard
  (big kana, kanji, green band with romaji, prev/next stations, H-number badge). Ordinal/variant/name registered in
  schedule order (`registerStations`); never the same variant twice running; first station always B.
- Schedule (`journeyDirector.chunk`): lowland stretch laid out by distance with a station every 2.5–4 km (none right
  after a tunnel, no tunnel right after one), plus a foothill/pass halt in the mountain section. Measured gaps
  3.3–5.1 km. Stops: B and C only (`stationStop` skips A); HUD countdown uses `train.stopName`.
- Draws at a platform, seated: desktop 122–127, low tier 119. QA: `__NS.stations()`, `__NS.schedule()`.

## Lights-off night mood (Dec 2026)
- (A berth night light was tried and removed at the user's request.)
- Window light at night: dark-adaptation boost 1 + 2.6·twilight → 1 + 1.0·twilight; snow light reaching
  downward-facing surfaces (the vault) × (1 − 0.55·max(0, −n.y)); lights-off "night vision": window light
  desaturates toward slate-indigo by up to 50 % × twilight. Exposure 'off' 1.8 → 1.5.
- Cabin env map (baked with a lit candle) scales to 6 % with everything off (was 25 %): no phantom candle in the
  varnish/brass. Dim / candle / bright unchanged (same numbers as before within noise).

## Outside light without popping shapes (Dec 2026)
- `cabin.outsideLight`: Tokyo signs (colour-calmed, faded on presence) only tint the soft window light — signs below
  the window add to `uWinSnow` (street), above to `uWinSky` (× 0.018 × biome) — no projected shapes.
- One key beam (`uKeyPos/uKeyCol[2]`): candidates = light pools (`U.uPool`, lamps everywhere) + faded signs, score =
  luminance × reach at the window × grazing `smoothstep(0.05, 0.35, dot(toLight, windowNormal))` × along-line fade
  (18–30 m). Sticky (rival must be 35 % stronger), ~0.8 s cross-fade in two slots; a light that leaves the lists keeps
  moving with the line while dimming. Beam penumbra clamped to an 8–14 cm soft edge; colour capped (lum ≤ 0.45).
  Replaces the 2 lamp + 4 sign beam loops (shader: 6 → 2 beams per pixel). `U.uWinSrc` is now unused by the cabin.
- Measured on a Tokyo pass, lights off, 1/30 s steps: max frame-to-frame mean-brightness change 1.4 (bed) / 3.0
  (seat, window content included) of 255.

## Woods rebalance (Dec 2026)
- `placement.choose`: rime larch weight cut (0.02 + 0.3·valley + …) × (far 1.7 / mid 0.7 / near 0.3); spruce weight
  up (0.14 + 1.25·stand, less suppressed in hollows); stand density ×(0.83 + 0.56·ridge) (≈ 10–15 % denser).
  Shares on a 4 km run: spruce 58 %, birch 34 %, larch 5.5 %, shrub 3 % (was 46 / 33 / 19 / 3).
- `species.buildLarch` far LOD: 7 tiers × 4 rime ribbons instead of 3 crossed cards (no bright edge-on line).
- `material.ts` rime: albedo × (0.5, 0.54, 0.62), rim pow 3 at a quarter of the old strength, base glow 0.008,
  glitter only within ~25–60 m.
- Caps: spruce00/10 600/440/300, birch_2 1050/700, low birch00/10 220/130 — no overflow on any tier.
- Draws unchanged (125 seated); verify.py triangles: seated 577k → 624k, tracking 588k → 672k, mobile tracking
  175k → 195k.

## Desert Sand Sea — third world (Dec 2026)
- Cycle Hokkaido → Desert → Tokyo → Hokkaido (`NEXT_BIOME`), all through the 1250 m portal. `?biome=desert`,
  `?dur=h,t,d` (desert default 420 s), journey HUD / route map / localStorage know it. `journey.desertBlend` (U.uDesert)
  crossfades in the bore like biomeBlend; `U.uSnowCover = 1 − desertBlend` gates every snowCap (patches.ts).
- Chunks (journeyDirector, seed +4421): erg / flats / pylons stretches; a `halt` every 2.5–4 km (first 0.7–1.9 km in).
- `worlds/desert/` (each < 300 lines):
  - `dunes.ts` ns_duneH GLSL + CPU mirror `duneHeight` (same PCG noise): transverse ridges λ 150 m, asymmetric profile
    (78 % back, brink, ~30° slip face), per-ridge height, crossing generation λ 46 m, swells, draa ridges on the
    horizon; flat interdune pan |x| < 7 m; zones (`uDzone`: flats 0.55, pylons 0.75, halts 0.12). Wind NS_DWIND (x,u)
    = (0.4, 0.92) → slip faces take the moon, backs fall into shade.
  - `sand.ts` banded lattice grid (3 / 12 / 48 m rows, 48 m snap: no swimming or popping), desert-local coordinates
    (u − origin, re-anchored on arrival) for float32 detail. Journey-style shading: per-pixel dune normal (sharp
    brinks), two ripple scales (slope / crest masked, anisotropic footprint fade), grain tilt, relief-contrast diffuse,
    faint warm grazing lift, micro-facet shimmer (ns_grainFacets 120/45 per m, ≤ 14 m, grazing-weighted, ~2° lobe),
    rim + backlit crest glow, deep matte lee / troughs.
    Portal hill over the bore (ns_dHill, uDTunnel) with the bore cut away.
  - `embankment.ts` ballast / cess / pitched sandstone slopes, sand drifts at the windward foot (1 draw).
  - `props.ts` 132 kV pylon line (x ≈ 66) in pylon stretches + conductors, guyed masts, slow red beacons (#ff2a1a,
    3 s fade, ≥ 3 px billboards), scrub in troughs / at the embankment foot, date palms (trunk + crown) at halts.
  - `palm.ts` date palm (modelled on a reference image): trunk with diamond leaf-base relief + slight lean, 24 V-folded
    alpha-tested fronds (canvas leaflet texture, mip-aware alpha) in rising / spreading / drooping rings + 5 dry fronds,
    leaf translucency from the sky, gentle sway. ~1.4k tris per crown, 2 instanced draws.
  - `halt.ts` oasis (stops: arcade house, lanterns, water tower, mud wall, benches) / whistle (passed: domed
    shelter); enamel nameboards, 16 fictional names. `environment.stationStop` handles `halt` via `haltInfo`.
  - `index.ts` DesertWorld (root / visible / update / collectLights / haltOf / builtHalts).
- Sky / light (lighting.ts DS/DD palettes): clear (cloud → 0), dusty rose horizon at dusk, moon ×2.2, hemi ×0.5.
  Weather: no snow and no airborne particles at all (every flake layer, the wake included, fades out with
  desertBlend and is hidden), wind 3–7.5 m/s across, dry haze exp² 0.00058–0.00086. Glass dry (frost / haze off, beads evaporate, no runners). Cabin: moonlit sand
  window light (warm bounce).
- Night sky (lighting.ts SKY_FRAG): stars (and everything sky-fixed) are computed in the SKY frame — the track
  heading undone (`uHeading`) exactly as the moon is placed, so on curves the stars turn with the moon and never
  slide with forward motion (all worlds; identical on straight track). Desert only (`uDesert`): a second faint
  layer to m 7.5 (`ns_starLayer`, 300 cells, crowding into the band), a faint Milky Way along a fixed tilted great
  circle (fbm glow, dark dust lanes, swallowed near the horizon), a slight airglow lift above the dunes.
- Draws (desktop high): seated ≈ 113–115, tracking ≈ 45–54 at a halt. QA: `verify/desert/cycle.py` (H→D→T→H, luma
  across each swap, exit + portal-mouth shots).

## Skip to next sight / next tunnel (Dec 2026)
- `journey:skip { to: 'sight' | 'tunnel' }` → JourneyDirector.skip: finds the next SIGHTS event (station, halt, gorge,
  pass, chalet, crossing, tunnel, portal, Tokyo landmarks, pylons) or the next tunnel / portal; lands 300 m (sight) /
  200 m (tunnel) before it behind a 1.2 s dip to black; never past a portal (lands at the portal instead); plans up to
  ~45 km further ahead if nothing is in the route yet; the skipped distance counts toward the chapter time, capped
  30 s short of its end. Reports `journey:skipped { kind | reason }` → HUD toast ("Next: Glacier Pass").
- Drawer: "Next sight ›" / "Next tunnel ›" under the chapter bar; keys F / T. `FEATURE_NAMES` exported from routeMap.

## Cabin photorealism round 1 (Dec 2026)
- Light: fabric shades transmit (linen sides 8 % → 42 %, pleated 28 % → 36 %), so sconces wash their own wall.
  `nsFixBounce` (lights.ts): one soft bounce per lit fixture (fc × (0.55 + 0.45 N·L) / (d² + 0.7) × 0.42), added to the
  indirect irradiance — Bright opens the room, far corners stay dim. `nsCabinAO` (cabin.ts, analytic, zero cost per
  frame beyond ALU): room-box corners, under the table, around the bed; indirect light only. Program key v5.
- Burl walnut (`burlTextures`): ~175 clustered knots, grain as contour lines of a knot potential + a finer chaotic
  figure, golden-brown palette, pores in the knot cores, normalScale 0.08, roughness 0.6 (grid-bucketed generation).
  Walnut tint #8a5c3e → #80604a (less red).
- Tone mapping ACES → AgX (natural roll-off of tungsten / candle light); `?tone=aces` for comparison.
- Draws / triangles unchanged.
- Lamps out ('off'): a genuinely dark compartment — window light into the room × OFF_DARK 0.22 (eased `darkK`),
  exposure 1.5 → 1.0 (no adaptation boost). Room luminance ≈ 3–6 / 255 (was ≈ 18). Blind fix: the cloth's front face
  now faces the room (reversed winding had flipped its normal toward the glass, so the rolled strip lit up), and it
  only glows with light behind it when drawn.
- Window sill + brass nosing removed (right above the candle its edge caught the flame as a hot streak); the
  candle / window-beam occluders no longer include it. The walnut surround closes the opening.

## Tunnel lamp rhythm (Dec 2026)
- `tunnelLampLayout(length, seed, portal)` (features.ts), deterministic per tunnel: service lamps every 52 m for most
  of the bore, and a triple cluster (11–15 m apart) near each end — 60–90 m after the entry and 60–90 m before the
  exit (dark from there to the mouth). Portals keep their middle ±80 m dark for the world swap. Cluster pools r 6.2.
- Cabin key beam in a bore (tunnelFactor > 0.5): handover always to the stronger lamp (no 35 % hysteresis), crossfade
  over ~3 m of travel instead of 0.8 s (a stopped train holds its light), tighter falloff (radius × 0.42) — the
  rhythm is purely spatial. QA `__NS.tunnelLamps()`. Measured: exit cluster gives three peaks with ~75 % dips, at
  identical track positions at 0.5× / 1× / 2×.

## Ground-truth calibration of the cabin light (Dec 2026)
- `verify/gt/`: export.py (page → cabin geometry, PBR params, textures, fixture / candle rig, window radiance, live
  LINEAR render via `__NS.exportCabin()` / `__NS.linearShot()`), render.py (Blender 5.3 Cycles, `pip install bpy`:
  same scene, lamps as point lights inside translucent shades, window = sky above / snow below at live radiance; units
  exact — calib.py: Cycles 4π W ≡ three intensity 1), compare.py (log2 live/GT heat maps + stats), terms.py +
  fit.py (per-term captures via `__NS.setTermK`, robust fit of the approximate light terms), heat.py.
- Findings → fixes: candle self-shadow (nsCandleSelf: the wax rim shades a soft pool ~15–18 cm round its base — was
  up to +4 stops too bright); fixture sphere floor 0.09 → 0.02 (halos beside shades); pendant opal globe uplight
  ×0.45; window light on the vault ×(1 − 0.85·down); fixture bounce broader (d² + 1.6). Fitted `uTermK` =
  [ambient 0, window bounce 0.10, candle bounce 11.4, fill 0, fixture bounce 0.51, window direct 1.5].
- Error vs Cycles (typical deviation | p90, stops), before → after: dim seated 0.61|1.94 → 0.58|1.85, candle seated
  0.65|2.01 → 0.59|1.75, off seated 1.21|3.39 → 0.84|2.99, dim bed 0.72|1.87 → 0.67|1.53, off bed 1.31|3.13 →
  0.60|2.28. Room brightness unchanged within 0.1 stop in candle / dim / bright; off 0.7–1.5 stops darker.
- Remaining: live renders seated views ~0.6 stop darker than the reference overall; the reading-light halo on the
  headboard and the window-side wall near the camera are too dark.

## Train ride dynamics (Dec 2026)
- **Cause of the "clip down":** `curvatureAt` blended shape parameters but not wavelength, so curvature (and the instant cant/roll derived from it) stepped at event boundaries — up to 8.3 mrad roll in one frame. Sway was clock-driven sines, not tied to the track.
- **track.ts:** `curvatureAt` is a partition of unity over neighbouring events (smoothstep over `TRANSITION` 220 m) — continuous everywhere, incl. route start and short crossings. `DESIGN_SPEED` 19 m/s, `cantAt(u)` = 75 % of equilibrium cant, clamped ±0.1 rad.
- **systems/rideDynamics.ts — `CarriageRide`:** per-carriage spring-damper body on two bogies (±7.3 m, two axles each ±1.25 m) fed by track-fixed irregularity (vertical profile, cross-level, alignment, 25 m rail joints). DOF heave 1.0 Hz, pitch 1.25, roll 0.75, sway 0.65, yaw 0.9 Hz (ζ 0.18–0.25). Roll/sway also respond to unbalanced lateral accel v²κ − g·cant; pitch to longitudinal accel. Fixed 1/240 substeps **along distance**, so motion is frame-rate independent (stutter vs regular dt: ≤0.012 mrad, ≤0.3 mm). Resets on jumps > 50 m (skip/jumpTo).
- **train.ts:** jerk-limited acceleration (J = 0.8·max(1, speed)). Station stop: √(2b(x−0.6)) braking curve into a 60 cm proportional creep (τ 2 s); rests on the mark (test: 2 mm, no overshoot, max decel 0.88 m/s², 62 s).
- QA: `/home/claude/qa/ride.py` (seated cam log), `stutter.py` (dt independence + stop). Results: max roll step/frame 0.04–0.06 mrad (was 8.3), roll range ~1–1.6°, heave 13–16 mm.
- verify/journey.py: HUD clicks use `no_wait_after` (the click landed but Playwright waited on navigation under the real loop); `HUD_ONLY=1` reruns that phase.

## Window light spill (Dec 2026) — shaders/chunks.ts SPILL_GLSL
- **Was:** a hand-shaped analytic mask per window (band widening with distance × exp(−0.4 d)), scalar, no receiver normal: hard-edged wedges reaching ~10 m with dark gaps between windows; our own compartment's window weighted 0.3–0.6 vs 1.0 for every other window, which left a dark trapezoid in front of "At the glass"; every window identical.
- **Now `ns_spill(p, n, wrap)` → RGB:** each window is a rectangular Lambertian area emitter; exact polygon form factor (LTC edge integral, no acos) evaluated with the receiver's world normal (wrap 0 = Lambert, 1 = omni for flakes). Mild downward-outward lobe (room lamp through the opening). Soft by construction: peak ~1.5–2.5 m from the wall, adjacent windows blend within a few metres, ≈ 20 % at 10 m, faded out by NS_SPILL_REACH (+4 m); points level with / behind the glass get nothing (no leaks through the body).
  - Per window, matching the glass (interiorWindow.ts hashes): occupied/dark, brightness, curtains narrow the opening, part-drawn blinds lower its top, ±~250 K tint spread. Corridor windows smaller and ×0.55. Neighbour windows across a carriage gap are included (loop over nearest + adjacent carriage), so no seam at the gaps.
  - Ours: `uOurSpill` = 0.15·candle + 0.3·linen + 0.35·pleat + 0.25·pendant + 0.12·fill (candle ≈ 0.27, dim ≈ 0.75, bright ≈ 1.4, off 0) and `uOurBlind` (cabin blindNow): the blind lowers the emitter top, its fabric passes 8 %. Others: `uOtherSpill` (blinds drawn in tunnels) unchanged. Scale 72 × uSpillStrength.
- Call sites: snow (environment.ts, with its detail normal; glints use the luminance), sand, granite tunnel walls (×0.75, relief normal), Tokyo snow, generic patched materials (platforms, railings, fences, trees: nsWorldNormal), snowflakes (omni, reach 6 m).
- QA scripts: /home/claude/qa/spill*.py (before/after shots, lighting × blind, swiftshader frame cost: +0–7 %).

## Present-day Tokyo, billboards, Blender near-field kits (Dec 2026)
- **Measured first** (qa/tk/baseline.py): Tokyo seated 133 calls desktop / 140 low (each city batch draws twice: scene + CITY_LAYER reflections), ~0.6 M tris; texture memory 30.6 MB desktop.
- **Experiments → decisions:** (a) Blender kit vs code for the parapet: kit wins (chamfers + face-weighted normals, real coping/drip/joints) at +1 draw; buildings stay code-built (they are ≥ 18 m away, where massing/depth matters, not bevels). (b) interior mapping already existed (tk_room); the flat look came from massing, so geometry depth won. (c) texel density: 256 px/m is enough at ≥ 2.9 m from the glass; 512 layers on high, 256 on low; KTX2 not possible here (running the downloaded toktx binary was blocked) → WebP, decoded once into DataArrayTextures.
- **Kits** (tools/blender/kitlib.py + tokyo_viaduct.py, rail_near.py; run with the bpy module): bmesh pieces, Bevel (harden normals) + Weighted Normal, material id per face → public/kit/<name>.json (geometry base64 inside: the artifact host serves no .bin). Materials: tools/textures/kitmaterials.py → kit-albedo/normal.webp, 14 tiling layers (concrete ×2, paint, galvanised, LED, lamp, rubber, tile, glass, alu, light paint, rust, tactile yellow with 75 mm domes, timber), 1 m tiles, seamless.
- **systems/kit.ts:** loadKit / loadKitTextures (async; callers keep their fallback), makeKitMaterial (triplanar sampler2DArray in object metres, detail normal via varyings — the fragment stage has no normalMatrix; re-applies the patch snow cap), placePieces (merges, flips winding for mirrored placements).
- **Tokyo viaduct:** near units (high [1–4], low [2,3]) swap their boxes for kit parapet panels (coping, drip groove, plinth, 2.5 m chamfered joints), cable troughs with loose lids, LED channels, marker housings, lamp poles; one extra mesh child of the strip. Low tier keeps plain troughs/LEDs.
- **Present-day archetypes** (archetypesTokyo.ts, code 11): batch 'mansion' (10/15-storey mansions: balconies, balustrades, party walls, AC per unit, wrap-round corner) and 'real' (12-storey office with spandrels + fins + lobby colonnade, kanban-kenchiku shophouse with false front + cornices + awning, 9-storey pencil with oriels + crown sign frame). Storeys baked in (H = N × fh), bays from instance scale. Facade styles in surface.ts (tile colours, balcony doors, ribbon glazing; new parts 24 balustrade, 25 fin, 26 awning; storefront scaled to the shop floor). Block mixes now lead with present-day types; far-future archetypes are accents. Low tier (CityCfg.lean): capsule→zakkyo, temple→deco, no beams/steam/holograms, lean mansions (end walls only, no condensers).
- **Billboards** (megaAds.ts, same instanced mesh/draw as the giant screens): new socket kinds 'billboard' (mansion / pencil / zakkyo roofs) and 'ledwall' (office fronts); the neon layout ignores both, so existing signs are unchanged. ~62 % of billboard sockets and 75 % of LED walls get a board; billboards are 70 % LED (slow push-in/pan, wipes on half) and 30 % printed posters lit from catwalk floodlights; scaffold (posts, rails, struts, catwalk, hand rail) and floodlights are rel+abs parts of the unit box (aMgA), collapsed on giant screens. Caps 96/72/44.
- **Hokkaido / desert near track:** stations (when the kit has loaded) use kit coping, tactile tiles, tubular fence bays, lamps, benches (mirrored far platforms keep winding); the gorge bridge gets kit railing bays; the desert grows sand fences (palm-board panels, 7–10 m out, −400…+1200 m around the train, one draw).
- **Budgets (verify):** desktop Tokyo seated 136 / window 111 / tracking 67 calls, ~1.0 M tris; mobile 112 / 96 / 66, ~0.4–0.47 M; desert 115/42 desktop; boot 11.8 s desktop / 6.9 s mobile; errors/warnings 0. Extra download ≈ 1.4 MB (kit JSON + WebP).
- Not done yet: skyline impostors / HLOD; desert halts keep their dressed-stone coping; new present-day ad campaigns (boards run the 13 existing fictional campaigns).
- QA: verify/tk/{baseline,shots,street,street2,boards,compare,meshes,tris}.py, qa near2.py.

## Caldera lake replaces the Glacier Pass; matte rock everywhere

- **Route**: `MOUNTAINS` = foothills → **caldera** (new `WorldEventKind`, 1800 m) → forest 280 m → tunnel → foothills → forest.
  The gorge + arch bridge and the second pass are no longer scheduled (their code remains: `gorge`, `pass`, bridge.ts).
  Hokkaido tunnels are a plateau-flagged mountain zone at amp 0.5, so the bore runs through a wooded ridge.
  Lake ellipse lengthened along the line (u semi-axis 950), centre 100 m behind mid-event.
- **Caldera (after Lake Mashū)**: `ns_caldera` / `calderaH` in TERRAIN_GLSL and terrain.ts (lockstep). Ellipse centre
  x = 790, semi-axes 660 (x) × 720 (u), centred 150 m behind mid-event (`calderaCentre`). Lake flat at y = −95; inner
  wall to an even rim (far rim +115…+210, near rim −14 so the line looks down over it), outer flank, ~200 m walls.
  Lava-dome island (`ns_calderaPeaks`) and a broad stratovolcano on the far rim. Shelf blend `smoothstep(12,45,x)`
  keeps the line and the left side untouched. Ring peaks are suppressed around the bowl (cr 2.6–5.2).
  `uCald` = (centre u, active); switched on within 5.2 km of the centre (well beyond fog).
- **Lake shading** (ground material, `nsCal` varying = lake flag + ellipse coords): wind-packed snow on the ice,
  swept grey ice (rough 0.32), pressure ridges, thin new ice and a dark open lead round the island (water rough
  0.06 + drifting ripples), mist pooled below the rim (mixed toward uFogColor after fog). Weather clears the air over
  the caldera like the gorge.
- **Ecology**: birch fringe on the lake side of the line, nothing on the ice, sparse woods on the far rim; walls get a
  painted snow-dusted forest tone + more bare rock bands.
- **Glacier removed**: no glacier ice/clearcoat/glints in the gorge; valley head rise 330 → 220 m; gorge depth 300 → 210;
  arch springings at 57 % of the gorge depth. Mountain walls smaller: left wall ~100–215 m (was 190–420), far ring
  380–720 m (was 520–1250).
- **Rock coordinates**: two lookups (x-plane and u-plane) blended by the face normal — blending the coordinates smeared
  into wood-grain stripes because u is ~10⁴ m.
- **Matte rock**: terrain rock albedo 0.085–0.155 (was 0.045–0.085), roughness 0.86–0.94 (0.55 only in seepage streaks;
  was 0.38 everywhere), footprint-widened (Toksvig-style), relief normal fades with footprint, dusty spec ×0.7. Rock
  coordinates are wall-aligned (`nsWc`) so faces turned to ±x no longer smear into vertical streaks. Tunnel/portal
  granite: dry 0.82–0.94, damp 0.42–0.54 (was 0.16–0.26).
- **Mesh**: corridor columns 20 m out to 1.9 km (was 55 m: saw-teeth on gorge/caldera walls); far mesh columns ≤ 110 m.
  Gorge rim noise slowed so the wall foot never jumps rows between columns.
- QA: `/home/claude/qa/cal.py`, `mtn.py`, `teeth.py`; `__NS.calderaInfo()` prints the height profile at the train.

## Window light: ledger, no popping (cabin.ts outsideLight)

- Cause found: only two beam slots (current + fading). A third hand-over overwrote the fading slot, so a light still
  on the ceiling vanished in one frame. Fades were also clock-based (0.27 / 0.5 s) instead of following the train.
- Now a **light ledger** (`Cabin.ledger`): every outside source (lamp pool or sign) keyed to its place on the line,
  kept until its weight is below visibility. Selection with hysteresis (×1.35 for incumbents; nearest lamp in a bore),
  K−1 chosen so a slot is always free for the light fading out. K = 4 desktop / 3 low (`beamSlots`, shader loop).
  Fades are spatial: rate = |v|·dt / 3 m (1 m in a bore) + dt / 0.6 s outside only, so a stopped train holds its light.
  Sources that leave the candidate lists keep moving with the line and dim by distance.
- Duplicate sign/lamp registrations at the same spot are merged (stronger kept).
- Brightness keeps its order: soft compression 0.75·l/(l+0.35), total held ≤ 0.8 (was a flat cap at 0.45).
- Signs throw their true colour (70 % true, 30 % toward the cool/warm pair; was 15 % true).
- Lamps now add a faint spatial glow to the window wash before / after their patch (Hokkaido too, ×0.6; ×0.3 in bores).
- Window edge softness scales with source size (0.025–0.12 m, was 0.04–0.07).
- Debug: `?lightdebug` overlay (slot, weight, lum, selected/live, id, position, radius, colour); `__NS.beamDebug()`.
- Checked: same ledger weights after 3 s at 30 / 60 / 120 Hz steps; interior brightness unchanged on the bed view.

## Desert crossing dunes redesign (Dec 2026) — dunes.ts ns_crossRidges / crossRidges (lockstep)
- Cause of the "lines from far": the crossing generation ns_ridges(λ 46, k 0.3) had a warp of only ~17 m over
  hundreds of metres → near-straight sharp brinks every 46 m. Ruled out on the way: vertex-normal facets (per-pixel
  normals change nothing at that height), value-noise C1 creases (quintic noise changes nothing), shadows (none),
  window spill (lights off identical), vertex-interpolated tone masks (per-pixel identical).
- New: λ 46 + slow phase stretch 4·(vnoise(p·0.0015) − 0.5) (spacing ~30–75 m), extra 45 m meander (0.3 λ),
  segments 85 m along the crest (warped), crescent horns −0.35·(2s − 1)² in phase, window sin²(πs) (C1: a plain
  sin left creases along the wind), per-segment height hash, ~20 % of segments empty.
- Never divide the absolute along-wind coordinate by a varying wavelength: tried first, it compressed ridges into
  cliffs (17 % of the sand steeper than 37°).
- Checks: lockstep max error 3.9 cm; no height jump > 6.7 cm per 5 cm on sand; slope percentiles equal to before.

## Desert geology round (Dec 2026) — worlds/desert/geology.ts, dunes.ts, sand.ts
- Inselbergs (ns_bergs / bergHeight, lockstep): one candidate per 1400 m cell and side (55 %), centre
  x = ±(150 + 1.9·R·el + 1300·h^1.5), R 120–420 m, elongation 1–1.8 along NS_DW, H 70–230 m × (0.7 in the deep
  erg → 1 on flats). Granite dome H·(1 − rr^2.2)^0.8 + joints; sandstone butte = terraced (9 m steps) flat top.
  Pediment skirt + `apron` 0..1 to rr 1.6. Ground = max(sand, rock); nsRockW = rock above sand, nsApronW, nsButte
  (globals set by ns_duneH; captured right after the main ns_dGround call).
- Shading (sand.ts, Journey terms kept): granite (0.44, 0.31, 0.22) with varnish streaks, sandstone strata by height;
  rock grain normal = nlerp toward a 3 m + 0.6 m noise direction; pebbles (7 cm cells, 65 % filled, varnish albedo,
  domed normals, 14/m glints) within ~8 cm footprint, their mean beyond; ripples and ocean sheen off on both;
  ground bounce from moonlit sand onto shaded rock.
- Desert haze ×0.7 (`?dshaze=`), haze height scale 150 m (`?dsH=`).
- Measured: CPU/GPU max error 3.5 cm over 4000 points (241 on rock, up to 212 m); no rock within 245 m of the line
  over 62 km; draw calls / triangles unchanged; driving past an inselberg: frame-to-frame steps identical to the
  previous build (1.65 / 0.91 max); verify.py PASS.

## Tokyo realism round — facades (Dec 2026) — worlds/tokyo4500/tkdetail.ts, spliced into surface.ts
- Age = per-building hash by era (Shōwa .65–1, Heisei .3–.75, future .05–.25, present-day .15–.9) × uTkFx.x.
  Drip below sills: exp(−dS/(0.8–3.2 m)) × (fine vertical lines + sill-end corners); roofline streaks (scaled
  archetypes only, H > 4 m); rust runs on ≤ 16 % × age of windows; tile repair patches (2 bays × 2 floors, ≤ 10 % ×
  age); fade toward grey × 0.35·age; splash zone < 1.1 m. Far: only the mean darkening (no moiré). The dirt also
  scales the under-window glow (× (1 − 0.7·dirt)) so streaks read at night.
- Variety (uTkFx.y): value ×0.78–1.22, warm/cool tint ±5 %, podium cladding (55 % of buildings, 1–3 floors, stone /
  light tile / brown tile; not on glass towers), window inset ×0.75–1.25 and head ±5 %, occupancy ×0.6–1.4 with 8 %
  near-vacant (×0.12).
- Interiors (uTkFx.z): tk_room's last parameter is now the room type (0 lived-in, 1 TV, 2 bare bulb, 3 kitchen,
  4 storage); 3 % LED-strip rooms; 14 % of windows have plant silhouettes on the sill.
- Board light (uTkFx.w = 1.6): NeonLights.uploadBoards picks the 11 nearest mega-ads zones with an area + facing
  within 220 m of the camera, keeps 10, fades each by smoothstep(0.6·cut, cut, dist) where cut = distance of the
  11th (or 220 m); reach max(60 m, 4 × radius), att (1 − d²/r²)²/(1 + 0.004 d²), one-sided (front only).
- Measured (SwiftShader): draw calls / triangles unchanged (desktop and low tier); 0 console / shader errors; Tokyo
  rear run frame-to-frame steps 16.2 max / 5.2 p95 vs 19.2 / 5.1 with `tkfx=0,0,0,0`. Effects are subtle at night by
  nature (walls are near-black); visible mainly on lit walls and under lit windows.

## Two-layer atmosphere (Dec 2026) — shaders/aerial.ts, weather.updateAtmosphere, ADR 0008
- Haze: exp² optical depth × mean of exp(−y/H) along the ray (closed form, clamped 0.3–1.8), H = 250 m (desert 300,
  Tokyo 260). Horizon guarantee and sky match unchanged; particles keep distance-only `ns_fogFactor`.
- Ground mist: ρ = M below the ceiling c (−2 m; Tokyo −6) down to c − 25 m, M·exp(−(y−c)/3 m) above (Tokyo 10 m);
  τ = L·(G(b) − G(a))/(b − a) exact; colour = ns_sky(low, along the view) × 0.9. Hokkaido M = 0.010 × 0.35 ×
  clock curve (dusk 0 → night .45 → pre-dawn/dawn 1 → morning .25) × clear/calm × (1 − tunnel) × (1 − caldera
  nearness 150–1000 m). Tokyo M = 0.0035. Desert 0.
- Tokyo neon in-scatter: 4 strongest of the 8 nearest zones, Σ C·(atan((L−tc)/h) − atan(−tc/h))/h, h floored at
  5 m, gain 0.006 (0.012 lifted the window view's black level from 1 to 8 /255).
- Measured (SwiftShader, same build `?atmo=off` vs on): draw calls / triangles unchanged; far-rim contrast 10.4 →
  11.0–11.5; frame-to-frame luminance steps unchanged (caldera approach 1.01→1.02, foothills 0.99→0.99, portal
  1.24→1.22, Tokyo 3.26→3.0); Tokyo mean +3–4 /255. Desert: no visible change (relief too low for a 300 m scale).
- Heights are post-bend world y: on a grade the mist datum drifts a few metres at 2–3 km (invisible under the haze).

## Hosting + CI (Dec 2026)
- Repo public; GitHub Pages deploys from Actions (`.github/workflows/deploy.yml`): npm ci → typecheck → build →
  verify.py (system Chrome on ubuntu-latest, SwiftShader) → deploy dist/ (main only). PRs run the same checks.
  Vite `base: './'` and relative `kit/` fetches make the /sleeper-train-simulator/ subpath work unchanged.

## Heritage interior (systems/heritage/*)
- layout.ts holds every cabin constant (XC, WALL_INNER_X, CEILING_BEAM_X, BAY_Z, BAY_CENTERS…); fixtures.ts derives all
  lamp anchors from it (pendants under the beams at rib crossings, pleated sconces + reading lights mirrored on the bed
  centreline, linen sconces in the ±1.44 window-wall bays). shell.ts / props.ts build geometry, textures.ts the maps.
- Modes candle | dim (default) | bright | off (HUD, L, ?light=): lights.ts eases 2000/2650/3150 K over ~0.6 s via
  RE_Direct in the interior patch (no extra scene lights); interior adds ~30 draws (max 121 desktop, budget 140).

## Metrics (headless SwiftShader; FPS on real GPUs not measurable here)
- Tokyo draw calls: desktop ≤ 85, mobile ≤ 85 — budget 140. Hokkaido unchanged (≤ 69 / ≤ 60).
- Interior (Phase 9): ≤ 129 desktop (Tokyo seated), ≤ 113 mobile; window sim ≈ 0.2 ms CPU per frame, 0 when outside.
- Tokyo tris: ≤ 615k high, ≤ 415k low. Signs: ~770 placements / ~2000 instances in 1 draw; kinetic + pieces 2 draws.
- Portal: 1 swap at tunnelFactor 1.0 / progress 0.503; snowfall ≥ 0.56 and flakes visible throughout.
- Errors / shader diagnostics / GL errors: 0 (tests/verify-tokyo-snow.mjs, verify/verify.py, verify/ui.py).

## Known limits / next
- environment.ts (1081) and cabin.ts (961, glass shader moved out) predate the <300-line rule; split them next.
- Window drops refract the on-screen frame only: at very narrow fovs (QA macro) deviated rays clamp to the screen edge.
- SSR is single-bounce from last frame (no temporal resolve): thin tubes can reflect dashed on high tier.
- Over 300 lines: environment, cabin, reflections (433), neonMount (341), archetypes, streets, surface.
- Large Tokyo pieces bend only at their corners (slight shear on tight curves).
- Bore mouths pick up sky light for ~40 m before tunnelFactor saturates (Phase-3 behaviour).
