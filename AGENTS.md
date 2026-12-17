# AGENTS.md — instructions for AI coding agents (Codex, Claude Code, Cursor, …)

This is the single source of agent rules for this repository. `CLAUDE.md` imports it.

## Project in one paragraph
Northern Sleeper is a three.js r187 / TypeScript (strict) / Vite real-time night journey seen from a heritage sleeper
compartment, through three procedural worlds (Hokkaido, Desert Sand Sea, Tokyo 4500) joined by portal tunnels. It is
a mood piece: read HANDOVER.md §10 ("Visual identity") before changing anything visible. Architecture: ARCHITECTURE.md.

## Setup and commands
```bash
npm ci                      # never `npm install <pkg>` without being asked; keep package-lock.json in sync
npm run typecheck           # must pass (tsc --noEmit, strict)
npm run build               # dist/ (Vite; scripts/build.mjs falls back to esbuild)
python3 verify/verify.py    # headless QA: must print PASS (0 errors, 0 shader diagnostics, budgets)
python3 verify/golden.py    # re-render docs/screenshots when the look changes on purpose
```
QA needs Python Playwright + Chrome (`$CHROME`), runs SwiftShader; absolute FPS from it is meaningless.

## Hard rules
1. **Budgets**: ≤ 140 draw calls in every view on every tier (`__NS.render().calls`). Report triangle and call
   changes for desktop (`?quality=high`) and mobile (`?quality=low`).
2. **CPU/GPU lockstep**: `src/core/terrain.ts` mirrors `TERRAIN_GLSL`/`NOISE_GLSL` in `src/shaders/chunks.ts`
   bit-for-bit (integer PCG hash); `worlds/desert/dunes.ts` likewise. Change both sides together, then check that
   trees/poles still sit on the ground.
3. **Coordinates**: work in straight track space (x lateral, u along; +x = our window side). Never key patterns to
   world position (floating origin rebases every 1024 m); use `nsXU` / anchored coordinates. The bend is applied only
   at projection (`BEND_GLSL`).
4. **Shared uniforms** live in `src/core/uniforms.ts` (`U`) and are passed by reference; add new ones there.
   Events only via `src/core/EventBus.ts` types. `WorldState` fields have one owner (see `src/types/world.ts`).
5. **Patched materials**: bump the `customProgramCacheKey` string when you change injected GLSL.
6. **No per-frame allocation** in `update()` paths. No new external assets (images, models, fonts) without approval;
   procedural first, and anything generated must come with its generator in `tools/`.
7. **Do not re-add removed features** (sound, gorge/bridge scheduling, glacier, second pass, berth night light,
   window sill) unless the owner asks. The code for gorge/bridge/pass is kept but unscheduled.
8. **Nothing may pop**: lights, LODs, streamed geometry and biome changes must fade spatially or happen out of view
   (portals swap in darkness). Window-light changes go through the ledger in `CabinSystem.outsideLight`.
9. Keep the cabin dark and warm, the exterior cold; no ambient lifts, no extra bloom.
10. Do not edit `dist/`, `node_modules/` or `verify/out/`. Do not commit secrets.

## Workflow the owner expects
- Measure before changing (a QA script or screenshot), change, then show before/after from the same camera, time
  and position (`__NS.jumpTo`, `setClock`, `setMode`).
- Record what you changed in `STATE.md` (new section above "## Heritage interior") and `CHANGELOG.md`
  ([Unreleased]); add an ADR in `docs/adr/` for decisions that change the look or architecture.
- Files over ~300 lines (`environment.ts`, `cabin.ts`, …) are known debt; split only in behaviour-preserving steps
  with screenshots before/after.

## Where things are
See HANDOVER.md §2 (directory map) and §7 (GLSL index). Test API: `window.__NS` with `?test` (main.ts `api`).
