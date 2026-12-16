"""
Near-track kit for Hokkaido and the desert: the pieces that pass within a few metres of the compartment window.
Coordinates: x across the line (+ away from the track for side pieces: they are mirrored at runtime by flipping
x and the winding), y up, z along the line; pieces are centred on z = 0 unless noted.

  coping       platform edge coping, 2.5 m: chamfered nose toward the track, drip rebate, joint chamfers
               (x = 0 is the track-side face, the slab runs to x = 0.3; top at y = 1.03)
  tactile      2.4 m of 300 mm warning tiles (domes in the material) on the platform at y = 1.0
  fence        2.4 m bay of tubular platform fence: one post at z = −1.2 with a base plate, two rails with clamps
  fenceEnd     the closing post
  lamp         station lamp: tapered round pole, swan-neck arm, conical shade with a lens (base at y = 1.0)
  bench        1.8 m slatted bench on cast legs (base at y = 1.02)
  bridgeRail   3 m bay of bridge railing: hollow square post at z = −1.5, round top and mid rails, toe plate (deck y = 0)
  sandFence    3 m sand fence for the desert: round timber posts, two battens, irregular palm-board slats (ground y = 0)
"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(__file__))
from kitlib import MAT, box, build, cylinder, prism, reset, write_kit  # noqa: E402

OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'public', 'kit', 'rail-near')


def coping(bm):
    prof = [(0.0, 0.93), (0.3, 0.93), (0.3, 1.03), (0.025, 1.03), (0.0, 1.005), (0.0, 0.965), (0.02, 0.96), (0.02, 0.945)]
    prism(bm, prof, -1.245, 1.245, MAT['concrete'])


def tactile(bm):
    for k in range(8):
        z0 = -1.2 + k * 0.3
        # the domes come from the yellow material's normal map (75 mm pitch); modelled they cost ~9k tris per piece
        box(bm, (0.003, 1.0, z0 + 0.003), (0.297, 1.033, z0 + 0.297), MAT['yellow'])


def fence(bm):
    box(bm, (-0.07, 0.98, -1.27), (0.07, 0.995, -1.13), MAT['galv'])
    cylinder(bm, (0.0, -1.2), 0.032, 0.032, 0.995, 2.06, MAT['paint'], seg=10)
    cylinder(bm, (0.0, -1.2), 0.036, 0.036, 2.06, 2.075, MAT['paint'], seg=10)
    for y in (1.45, 2.0):
        cylinder(bm, (0.0, y), 0.024, 0.024, -1.2, 1.2, MAT['paint'], seg=8, axis='z')
        box(bm, (-0.04, y - 0.035, -1.235), (0.04, y + 0.035, -1.165), MAT['galv'])


def fence_end(bm):
    box(bm, (-0.07, 0.98, -0.07), (0.07, 0.995, 0.07), MAT['galv'])
    cylinder(bm, (0.0, 0.0), 0.032, 0.032, 0.995, 2.06, MAT['paint'], seg=10)
    cylinder(bm, (0.0, 0.0), 0.036, 0.036, 2.06, 2.075, MAT['paint'], seg=10)


def lamp(bm):
    box(bm, (-0.13, 1.0, -0.13), (0.13, 1.03, 0.13), MAT['galv'])
    cylinder(bm, (0.0, 0.0), 0.075, 0.075, 1.03, 1.5, MAT['paint'], seg=12)
    cylinder(bm, (0.0, 0.0), 0.06, 0.042, 1.5, 4.35, MAT['paint'], seg=12)
    # swan-neck: a few tilted segments curving toward the track (−x)
    pts = [(0.0, 4.35), (-0.06, 4.55), (-0.2, 4.68), (-0.42, 4.72), (-0.66, 4.7)]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        dx, dy = x1 - x0, y1 - y0
        L = math.hypot(dx, dy)
        n = 8
        ring0, ring1 = [], []
        ax = (-dy / L, dx / L)
        for k in range(n):
            t = 2 * math.pi * k / n
            o = (0.03 * math.cos(t) * ax[0], 0.03 * math.cos(t) * ax[1], 0.03 * math.sin(t))
            ring0.append(bm.verts.new((x0 + o[0], y0 + o[1], o[2])))
            ring1.append(bm.verts.new((x1 + o[0], y1 + o[1], o[2])))
        for k in range(n):
            j = (k + 1) % n
            bm.faces.new([ring0[k], ring0[j], ring1[j], ring1[k]]).material_index = MAT['paint']
    # conical shade and its lens
    cylinder(bm, (-0.72, 0.0), 0.05, 0.05, 4.62, 4.74, MAT['paint'], seg=10)
    cylinder(bm, (-0.72, 0.0), 0.26, 0.05, 4.5, 4.64, MAT['paint'], seg=16)
    cylinder(bm, (-0.72, 0.0), 0.2, 0.2, 4.48, 4.5, MAT['lamp'], seg=16)


def bench(bm):
    for dz in (-0.75, 0.75):
        box(bm, (-0.22, 1.02, dz - 0.03), (0.2, 1.05, dz + 0.03), MAT['paint'])
        box(bm, (-0.18, 1.05, dz - 0.025), (-0.14, 1.42, dz + 0.025), MAT['paint'])
        box(bm, (0.12, 1.05, dz - 0.025), (0.16, 1.42, dz + 0.025), MAT['paint'])
        box(bm, (0.14, 1.42, dz - 0.025), (0.19, 1.88, dz + 0.025), MAT['paint'])
    for i in range(4):
        x0 = -0.2 + i * 0.1
        box(bm, (x0, 1.42, -0.9), (x0 + 0.085, 1.46, 0.9), MAT['wood'])
    for i in range(3):
        y0 = 1.52 + i * 0.12
        box(bm, (0.19, y0, -0.9), (0.215, y0 + 0.09, 0.9), MAT['wood'])


def bridge_rail(bm):
    # hollow square post with a cap, base plate and two bolts
    box(bm, (-0.1, 0.0, -1.6), (0.1, 0.02, -1.4), MAT['galv'])
    box(bm, (-0.045, 0.02, -1.545), (0.045, 1.0, -1.455), MAT['paint'])
    box(bm, (-0.055, 1.0, -1.555), (0.055, 1.02, -1.445), MAT['paint'])
    for y in (0.98, 0.52):
        cylinder(bm, (0.0, y), 0.032, 0.032, -1.5, 1.5, MAT['paint'], seg=10, axis='z')
    box(bm, (-0.006, 0.02, -1.5), (0.006, 0.17, 1.5), MAT['paint'])


def sand_fence(bm):
    rnd = random.Random(7)
    for z in (-1.5,):
        cylinder(bm, (0.0, z), 0.06, 0.05, -0.3, 1.6, MAT['wood'], seg=7)
    for y in (0.35, 1.15):
        box(bm, (0.06, y, -1.5), (0.1, y + 0.07, 1.5), MAT['wood'])
    z = -1.45
    while z < 1.45:
        w = 0.07 + rnd.random() * 0.05
        top = 1.25 + rnd.random() * 0.35
        lean = (rnd.random() - 0.5) * 0.05
        x0 = 0.1 + rnd.random() * 0.01
        v = [bm.verts.new(p) for p in [(x0, -0.1, z), (x0, -0.1, z + w), (x0 + lean, top, z + w), (x0 + lean, top - 0.04, z),
                                       (x0 + 0.018, -0.1, z), (x0 + 0.018, -0.1, z + w), (x0 + 0.018 + lean, top, z + w), (x0 + 0.018 + lean, top - 0.04, z)]]
        for f in [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (1, 2, 6, 5), (0, 4, 7, 3)]:
            bm.faces.new([v[i] for i in f]).material_index = MAT['wood']
        z += w + 0.025 + rnd.random() * 0.03


reset()
pieces = []
for name, fn, bev, seg in [('coping', coping, 0.012, 1), ('tactile', tactile, 0.004, 1), ('fence', fence, 0.004, 1),
                           ('fenceEnd', fence_end, 0.004, 1), ('lamp', lamp, 0.005, 1), ('bench', bench, 0.006, 1),
                           ('bridgeRail', bridge_rail, 0.005, 1), ('sandFence', sand_fence, 0.0, 1)]:
    pieces.append(build(name, fn, bevel=bev, segments=seg))
os.makedirs(os.path.dirname(OUT), exist_ok=True)
info = write_kit(OUT, pieces)
for k, v in info['pieces'].items():
    print(f'  {k:11s} {v["in"] // 3:5d} tris')
