# Sign rendering rules (Tokyo 4500)

Why: the camera uses near = 0.03 m, far ≈ 3500 m, a 24-bit (or float [0,1]) depth buffer, standard (not
reversed) Z. Depth resolution is Δz ≈ z² / (near · 2²⁴):

| distance | 15 m | 45 m | 60 m | 150 m | 300 m | 1000 m |
|---|---|---|---|---|---|---|
| Δz (1 ulp) | 0.45 mm | 4 mm | 7 mm | 4.5 cm | 18 cm | 2 m |

Interpolation error adds 1–3 ulp, so a sign plane 4 mm in front of its steel case z-fights beyond ~25 m and a
2 cm stand-off beyond ~90 m. **No fixed separation is safe** at the distances signs are seen (to 1.4 km).
(The old blade construction — planes 4 mm outside a full steel box — produced the black patches / triangles.)

## 1. No layered surfaces (hard rule)
- A sign face must never have another surface directly behind it within 1 m. The case/backing behind a face
  must not have a face there: build cases as an **open rim** (sides/top/bottom only) whose open side is closed
  by the sign plane itself. In the neon system use `PIECE.caseRim` (both ±Z faces removed — double-faced blades,
  standees, hanging marquees) or `PIECE.caseBack` (front +Z face removed — single-faced wall/roof signs).
- The sign plane sits **exactly** on the rim's open face (same centre plane); the rim is 3 mm smaller than the
  plane in width and height so the plane's edge overlaps the rim edge (no crack, perpendicular contact only).
- Glass rails / stand-offs behind skeleton letters: ≥ 0.15 m behind the tubes, and they rely on rule 2.

## 2. Depth bias (safety net, distance-independent)
- Backing pieces (cases, rails, brackets) use `polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2`
  (pushed back in ulps, so ties always go to the sign at every distance). Sign faces use no offset.
- Never bias sign faces toward the camera; never rely on render order for opaque signs.

## 3. Depth write / transparency
- Sign faces are **opaque**, `depthWrite: true`, `depthTest: true`, `transparent: false`. Cut-outs (skeleton
  letters) use `discard`, never alpha blending.
- Only additive glow/hologram layers may be `transparent, depthWrite: false, AdditiveBlending`, with a fixed
  `renderOrder` > 0, and must be ≥ 0.3 m in front of any opaque face they cover (or be self-standing).

## 4. Double-sided blades
- Two single-sided planes (FrontSide), back to back, each on one open side of the rim, normals pointing out.
  Never `DoubleSide` for sign faces; never two planes facing the same way at the same place.
- Their separation is the case thickness (≥ 0.16 m), so one is always back-face culled — no mutual fight.

## 5. Narrow signs: AA, SDF, mips
- Glyph/tube width: widen the tube to ≥ 0.9 px (`max(rt, 0.9·px)`) and scale its radiance by rt/re (energy
  conserved) — never let a tube go sub-pixel; same for border tubes.
- Pixel footprint `px` from `fwidth` of the plane's metric coords (metres), not of UV (UV derivative on a
  W:H = 1:5 plane is anisotropic). Use `max(|dFdx|, |dFdy|)`-style isotropic footprint for AA.
- Atlas sampling: `textureGrad` with the derivatives of the **unclamped** fitted coords (never of clamped /
  fract'ed coords — that makes 2×2-quad mip spikes at the glyph-rect edge). Mipmaps on, trilinear,
  anisotropy ≥ 4 on high. SDF range ≥ 4 texels at the selected mip.
- Keep the glyph rect aspect: fit the atlas rect inside the plane (letterbox), never stretch.

## 6. Patches
- Sign faces: `patchWorldMaterial` without `snowCap` (snow only on rim tops via the piece material).
- Wet/SSR (`reflections.ts patchWet`) is for facades/streets only; never apply it to sign materials.
- Signs render in the planar reflector (CITY_LAYER) like any opaque mesh; the same rules make them clean there.

## 7. Animation
- Flicker is only in emissive intensity, never in geometry, discard masks or depth. Nothing per-frame may
  move a sign by less than a pixel back and forth.
