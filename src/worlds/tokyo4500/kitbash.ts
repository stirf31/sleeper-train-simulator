import type * as THREE from 'three';
import { GB, PART, ngon, p2, pt, type P2 } from './geom';

/**
 * GPU kitbash greebles: two instanced atlases sharing the city surface material (one draw each).
 *  small (unit ≈ 1 m): roof vents, AC clusters, antenna masts with beacons, comms dishes
 *  large: cooling towers (steam rises from them), water tanks on stilts, external elevator cores,
 *         horizontal pipe runs, cantilevered skybridges.
 * Each instance selects its module (aJ.w); the vertex shader collapses the other modules to a point.
 * Placement uses the instance scale (W, H, D) in metres; modules are authored in a unit box (base at y = 0).
 */
export const KS = { VENT: 0, AC: 1, ANTENNA: 2, DISH: 3 } as const;
export const KL = { COOLING: 0, TANK: 1, LIFT: 2, PIPE: 3, BRIDGE: 4 } as const;
export const KIT_SMALL_CODE = 9, KIT_LARGE_CODE = 10;
const P = PART;

export function kitSmallGeo(): THREE.BufferGeometry {
  const g = new GB([3, 3, 3]);
  g.module = KS.VENT;
  g.box(pt(-0.5, 0, -0.5), pt(0.5, 0.55, 0.5), P.METAL, '-y', { '+y': P.ROOF });
  g.box(pt(-0.4, 0.55, -0.4), pt(0.4, 0.8, 0.4), P.AC, '-y', { '+y': P.ROOF });
  g.module = KS.AC;
  for (const [x, z] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]]) g.box(pt(x - 0.22, 0, z - 0.2), pt(x + 0.22, 0.7, z + 0.2), P.AC, '-y', { '+y': P.ROOF });
  g.module = KS.ANTENNA;
  g.loft(ngon(4, 0.05, 0, 0, 0, 0, 0, Math.PI / 4), [0, 0], ngon(4, 0.008, 0, 0, 0, 0, 0, Math.PI / 4), [0.97, 0], P.METAL, {});
  g.box(pt(-0.3, 0.55, -0.015), pt(0.3, 0.562, 0.015), P.METAL, '-y');
  g.box(pt(-0.02, 0.97, -0.02), pt(0.02, 1.0, 0.02), P.BEACON, '');
  g.module = KS.DISH;
  g.box(pt(-0.08, 0, -0.08), pt(0.08, 0.45, 0.08), P.METAL, '-y');
  const rim: P2[] = ngon(8, 0.45).map((q) => p2(q.rx * 0.6 + 0.15, q.rz));
  g.fan(rim, [0.75, 0], p2(-0.05, 0), P.STAIR, -1, [0.42, 0]);
  g.fan(rim, [0.75, 0], p2(0.15, 0), P.ROOF, 1);
  return g.build();
}

export function kitLargeGeo(): THREE.BufferGeometry {
  const g = new GB([10, 10, 10]);
  g.module = KL.COOLING; // hyperboloid shell, warm fan deck
  g.loft(ngon(8, 0.5), [0, 0], ngon(8, 0.34), [0.6, 0], P.SOLID, {});
  g.loft(ngon(8, 0.34), [0.6, 0], ngon(8, 0.41), [1, 0], P.SOLID, {});
  g.fan(ngon(8, 0.41), [0.95, 0], p2(0, 0), P.GRILLE, 1);
  g.module = KL.TANK;
  g.prism(ngon(6, 0.5), [0.35, 0], [0.95, 0], P.PIPE, {});
  g.fan(ngon(6, 0.5), [0.95, 0], p2(0, 0), P.ROOF, 1, [1.0, 0]);
  g.box(pt(-0.42, 0, -0.04), pt(0.42, 0.35, 0.04), P.STAIR, '-y');
  g.box(pt(-0.04, 0, -0.42), pt(0.04, 0.35, 0.42), P.STAIR, '-y');
  g.module = KL.LIFT; // glass shaft with steel rails; mounted on a facade (+x out)
  g.box(pt(-0.5, 0, -0.5), pt(0.5, 1, 0.5), P.GLASS, '-y-x', { '+y': P.ROOF });
  for (const z of [-0.5, 0.5]) g.box(pt(0.38, 0, z - 0.06), pt(0.56, 1.02, z + 0.06), P.METAL, '-y');
  g.module = KL.PIPE; // runs along local z, centred at y = 0.5
  tubeZ(g, 6, 0.5, -0.5, 0.5, P.PIPE);
  g.module = KL.BRIDGE; // spans local x, deck at y = 0, glazed tube to y = 1
  g.box(pt(-0.5, 0.12, -0.5), pt(0.5, 1, 0.5), P.GLASS, '-x+x', { '+y': P.ROOF });
  g.box(pt(-0.5, 0, -0.42), pt(0.5, 0.12, 0.42), P.TRUSS, '-x+x');
  g.box(pt(-0.5, 0.0, -0.5), pt(0.5, 0.0, 0.5, 0, 0.25, 0), P.GLOW, '-x+x+y');
  return g.build();
}

/** Octagonal tube along z (radius r in units, centred at x = 0, y = 0.5). */
function tubeZ(g: GB, n: number, r: number, z0: number, z1: number, part: number, caps = true) {
  const ring = Array.from({ length: n }, (_, i) => {
    const t = (i / n) * Math.PI * 2 + Math.PI / n;
    return [Math.cos(t) * r * 0.5, 0.5 + Math.sin(t) * r * 0.5] as const;
  });
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [xa, ya] = ring[i], [xb, yb] = ring[j];
    g.face([pt(xa, ya, z0), pt(xb, yb, z0), pt(xb, yb, z1), pt(xa, ya, z1)], part, [(xa + xb) / 2, (ya + yb) / 2 - 0.5, 0]);
  }
  if (caps) for (const [z, dir] of [[z0, -1], [z1, 1]] as const) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      g.face([pt(ring[i][0], ring[i][1], z), pt(ring[j][0], ring[j][1], z), pt(0, 0.5, z)], part, [0, 0, dir]);
    }
  }
}
