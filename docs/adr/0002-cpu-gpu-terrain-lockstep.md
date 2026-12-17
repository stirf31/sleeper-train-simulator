# ADR 0002 — Bit-identical CPU/GPU terrain

Status: accepted (Phase 2, extended by Phase 4 and the caldera)

## Context
Terrain height is computed in the vertex shader, but trees, houses, stations and halts are placed on the CPU.
Any mismatch shows as floating or buried objects.

## Decision
`core/terrain.ts` (CPU) and `TERRAIN_GLSL` in `shaders/chunks.ts` (GPU) implement the same functions with the same
integer PCG hash and the same constants. Every change to one is mirrored in the other in the same commit
(mountains, hills over bores, gorge, caldera, dunes in `worlds/desert/dunes.ts`).

## Consequences
- No float-hash noise (`fract(sin(…))`): it differs between CPU and GPU.
- New terrain features cost two implementations; review both side by side.
- Detail that never carries objects (snow drifts, ripples) may be normal-only and GPU-only.
