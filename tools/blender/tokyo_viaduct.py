"""
Tokyo 4500 viaduct near-field kit: the pieces right outside the compartment window.
Coordinates are the train's: x across the line (+ = the right-hand side), y up (rail head 0), z along the line,
each piece centred on z = 0. Right-hand pieces end in '_R', mirrored left ones in '_L'.

Modelled after JR-style precast elevated track: a parapet with an overhanging coping, drip groove and plinth,
2.5 m panels with chamfered joints; a concrete cable trough with loose lid slabs; an aluminium LED channel; a
tapered lamp pole with a cast base, bracket arm and a flat luminaire; a small signal-marker housing.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from kitlib import MAT, box, build, cylinder, prism, reset, write_kit  # noqa: E402

OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'public', 'kit', 'tokyo-viaduct')
PANEL = 2.5
X_PAR = 4.33


def mirror(fn):
    """Wrap a builder so it emits its mirror image (x → −x); bmesh winding is fixed by recalc in finish()."""
    def g(bm):
        fn(bm)
        for v in bm.verts:
            v.co.x = -v.co.x
    return g


def parapet(bm):
    x = X_PAR
    prof = [(0.17, -0.45), (0.17, 0.78), (0.24, 0.78), (0.24, 0.805), (0.26, 0.805), (0.26, 0.78), (0.30, 0.78),
            (0.30, 0.93), (-0.22, 0.955), (-0.22, 0.78), (-0.17, 0.78), (-0.17, -0.33), (-0.215, -0.33), (-0.215, -0.45)]
    prism(bm, [(x + a, b) for a, b in prof], -PANEL / 2 + 0.006, PANEL / 2 - 0.006, MAT['concrete'])


def trough(bm):
    # U-channel body (walls 6 cm) sitting on the deck, two loose lid slabs per panel with a lifting notch
    x0, x1, y0, y1 = 2.9, 3.52, -0.45, -0.02
    prism(bm, [(x0, y0), (x1, y0), (x1, y1), (x1 - 0.06, y1), (x1 - 0.06, y0 + 0.07), (x0 + 0.06, y0 + 0.07), (x0 + 0.06, y1), (x0, y1)],
          -PANEL / 2, PANEL / 2, MAT['concreteDark'])
    for k, (z0, z1) in enumerate([(-1.24, -0.012), (0.012, 1.24)]):
        lift = 0.004 * (k * 2 - 1)
        box(bm, (x0 - 0.005, y1, z0), (x1 + 0.005, y1 + 0.055 + lift, z1), MAT['concreteDark'])
        zm = (z0 + z1) / 2
        box(bm, (x0 + 0.27, y1 + 0.045 + lift, zm - 0.06), (x0 + 0.35, y1 + 0.056 + lift, zm + 0.06), MAT['rubber'])


def led(bm):
    # aluminium channel bolted to the outer face with a frosted diffuser
    x = X_PAR + 0.17
    box(bm, (x, 0.50, -PANEL / 2 + 0.01), (x + 0.045, 0.60, PANEL / 2 - 0.01), MAT['alu'])
    box(bm, (x + 0.045, 0.525, -PANEL / 2 + 0.01), (x + 0.055, 0.575, PANEL / 2 - 0.01), MAT['led'])


def lamp(bm):
    # stands on the coping: base plate + bolts, tapered pole, a bracket arm over the track, flat LED luminaire
    x, y = X_PAR + 0.02, 0.955
    box(bm, (x - 0.16, y, -0.16), (x + 0.16, y + 0.03, 0.16), MAT['galv'])
    for dx in (-0.11, 0.11):
        for dz in (-0.11, 0.11):
            cylinder(bm, (x + dx, dz), 0.016, 0.016, y + 0.03, y + 0.06, MAT['galv'], seg=6)
    cylinder(bm, (x, 0.0), 0.1, 0.1, y + 0.03, y + 0.55, MAT['galv'], seg=14)
    cylinder(bm, (x, 0.0), 0.085, 0.055, y + 0.55, y + 4.65, MAT['galv'], seg=14)
    # arm: a sloped square tube toward the track
    y_arm = y + 4.55
    box(bm, (x - 0.75, y_arm, -0.035), (x + 0.02, y_arm + 0.07, 0.035), MAT['galv'])
    box(bm, (x - 0.35, y_arm - 0.25, -0.02), (x - 0.31, y_arm, 0.02), MAT['galv'])
    # luminaire: a flat housing with a glowing lens underneath
    box(bm, (x - 1.15, y_arm - 0.06, -0.16), (x - 0.62, y_arm + 0.06, 0.16), MAT['paint'])
    box(bm, (x - 1.11, y_arm - 0.075, -0.12), (x - 0.66, y_arm - 0.06, 0.12), MAT['lamp'])


def marker(bm):
    # small signal-marker housing on the outer face with a magenta lens
    x = X_PAR + 0.17
    box(bm, (x, 0.0, -0.07), (x + 0.08, 0.28, 0.07), MAT['paint'])
    box(bm, (x + 0.08, 0.06, -0.045), (x + 0.095, 0.22, 0.045), MAT['led'])
    box(bm, (x + 0.06, 0.28, -0.09), (x + 0.12, 0.3, 0.09), MAT['paint'])


reset()
pieces = []
# (piece, builder, chamfer m, segments): one-segment chamfers on the repeated pieces keep a 75 m unit ≈ 18k tris/side
for name, fn, bev, seg in [('parapet', parapet, 0.015, 1), ('trough', trough, 0.01, 1), ('led', led, 0.0, 1),
                           ('lamp', lamp, 0.006, 2), ('marker', marker, 0.004, 1)]:
    pieces.append(build(name + '_R', fn, bevel=bev, segments=seg))
    pieces.append(build(name + '_L', mirror(fn), bevel=bev, segments=seg))
os.makedirs(os.path.dirname(OUT), exist_ok=True)
write_kit(OUT, pieces)
