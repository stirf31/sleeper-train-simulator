# ADR 0004 — Analytic lighting instead of dynamic lights and shadow maps

Status: accepted (Phase 2 onward)

## Context
Night scenes need dozens of practical lights (lamps, signs, station canopies, carriage windows) on mobile hardware.
three.js forward lights multiply shader cost per light and recompile programs when the count changes.

## Decision
- The scene has only a hemisphere light, the moon (directional) and the cabin candle/fixtures.
- Exterior lamps are **analytic pools**: the 12 strongest/nearest are written each frame to `U.uPool`; neon zones to
  `uNeonPos/uNeonCol` (8 nearest). Carriage windows light the world through `SPILL_GLSL` (exact polygon form factor).
- Cabin fixtures are injected via `RE_Direct` in the interior patch; occlusion is analytic (table, window aperture,
  candle self-shadow). Weights are calibrated against Blender Cycles (`verify/gt/`).

## Consequences
- Constant shader cost regardless of how many lamps exist; no program recompiles.
- No cast shadows from arbitrary geometry: occluders must be modelled analytically (see ROADMAP: curtains, bed).
