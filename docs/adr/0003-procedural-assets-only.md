# ADR 0003 — Procedural assets only

Status: accepted (Phase 1; Blender kits added Dec 2026)

## Context
A sleeper-train scene usually leans on bought models and photo textures. That brings licensing risk, a large
download and a look that is hard to tune.

## Decision
All geometry and textures are generated: in TypeScript at runtime, or by Python scripts in `tools/` (Blender `bpy`
kits, texture layers) whose output is committed to `public/kit/`. No third-party art, fonts or sounds.

## Consequences
- Download stays small (kit JSON + WebP ≈ 1.4 MB).
- Assets are regenerable and tweakable from source; see ASSETS.md.
- Visual fidelity depends on shader work rather than scanned detail.
