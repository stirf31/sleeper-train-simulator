# ADR 0001 — Train fixed, world scrolls, bend at projection

Status: accepted (Phase 2)

## Context
The line runs for tens of kilometres and curves. Moving the camera along a curved spline would lose float32
precision far from the origin, make procedural placement depend on curve geometry, and tilt the cabin with the track.

## Decision
- The train and cabin stay at the origin. The world is authored in **straight track space** (x lateral, +x = window
  side, u along the line) and scrolls past (`z = d − u`), rebased every `ORIGIN_STEP` (1024 m) for float precision.
- Curvature, grade and cant are applied **at projection**: `BEND_GLSL` (core/track.ts) / `BEND_PROJECT` (patches.ts)
  offset every world vertex from a per-frame 64-sample table; carriages and exterior cameras use the same table.

## Consequences
- Placement code never deals with curves; everything is a function of (x, u).
- Every new material must include the bend patch, or it will not follow the line.
- Large meshes bend only at their vertices (KNOWN_ISSUES: Tokyo pieces shear slightly on tight curves).
- Sky-fixed things (moon, stars) must undo the heading (`uHeading`).
