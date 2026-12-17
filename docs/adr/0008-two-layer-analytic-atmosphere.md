# ADR 0008 — Two-layer analytic atmosphere

Status: accepted (Dec 2026)

## Context
Fog depended only on distance (exp² + a hard horizon), so mist could not settle in valleys and mountain ridges did
not step back in layers. Froxel volumetrics would solve this but cost extra passes and frame time; Tokyo seated is
already at 136 of 140 draw calls.

## Decision
Keep fog in the shared fog chunk (`shaders/aerial.ts`) and make it height-aware with closed-form integrals:
- haze optical depth × the mean of an exponential height density along the view ray;
- a ground-mist layer with a ceiling and limited depth, integrated exactly (Beer–Lambert) and lit like the low sky;
- in Tokyo, single scattering from the four nearest neon zones (atan form).
Profiles per biome are data set each frame by `weather.updateAtmosphere`: Hokkaido mist behaves as radiation fog
(clear, calm nights; builds overnight; burns off after dawn); the desert stays clean; `?atmo=off` keeps the old
fog for comparison.

## Consequences
- 0 extra draw calls, a few dozen ALU per fogged pixel; no volumetric shadows or light shafts outside.
- The horizon guarantee and the sky match are kept, so nothing pops at the chunk edge.
- Mist cannot be keyed to world xz (floating origin); it follows terrain height only.
- Set pieces with deep bowls (the caldera) fade the global mist out and keep their own.
