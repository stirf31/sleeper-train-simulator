"""
Tiling surface materials for the hard-surface kits (sampled triplanarly in metres by src/systems/kit.ts).

One layer per material id (tools/blender/kitlib.py MAT), each tile = TILE metres square, seamless in both
directions (all noise is built periodically in the frequency domain). Two images, layers stacked vertically:
  kit-albedo.webp: rgb albedo (sRGB), a = roughness
  kit-normal.webp: rg tangent-space normal (xy, 0.5 = flat), b = cavity / AO
usage: python3 tools/textures/kitmaterials.py [layer_px]
"""
import os
import sys

import numpy as np
from PIL import Image

N = int(sys.argv[1]) if len(sys.argv) > 1 else 512
TILE = 1.0  # metres per tile
OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'public', 'kit')
rng = np.random.default_rng(4500)
fx = np.fft.fftfreq(N)[None, :]
fy = np.fft.fftfreq(N)[:, None]
FR = np.sqrt(fx * fx + fy * fy) * N / TILE  # cycles per metre


def noise(lo, hi, slope=1.0, aniso=(1.0, 1.0)):
    """Periodic band-limited noise between lo..hi cycles/m with a 1/f^slope spectrum, normalised to 0..1."""
    f = np.sqrt((fx * aniso[0]) ** 2 + (fy * aniso[1]) ** 2) * N / TILE
    spec = (rng.standard_normal((N, N)) + 1j * rng.standard_normal((N, N)))
    w = np.where((f >= lo) & (f <= hi), 1.0 / np.maximum(f, 1e-3) ** slope, 0.0)
    x = np.real(np.fft.ifft2(spec * w))
    x -= x.min()
    return x / max(x.max(), 1e-9)


def blur(x, cyc):
    return np.real(np.fft.ifft2(np.fft.fft2(x) * np.exp(-(FR / cyc) ** 2)))


def pores(density, size_px, depth):
    """Sparse round pits (bug holes in concrete), periodic."""
    h = np.zeros((N, N))
    k = int(density * N * N)
    ys, xs = rng.integers(0, N, k), rng.integers(0, N, k)
    h[ys, xs] = 1.0
    h = blur(h, N / TILE / max(size_px, 0.5) * 0.5)
    h /= max(h.max(), 1e-9)
    return -h * depth


def voronoi_cells(cells):
    """Periodic Voronoi cell ids → random brightness per cell (galvanised spangle)."""
    pts = rng.random((cells, 2)) * N
    vals = rng.random(cells)
    yy, xx = np.mgrid[0:N, 0:N]
    best = np.full((N, N), 1e18)
    out = np.zeros((N, N))
    for (py, px), v in zip(pts, vals):
        dy = np.abs(yy - py); dy = np.minimum(dy, N - dy)
        dx = np.abs(xx - px); dx = np.minimum(dx, N - dx)
        d = dx * dx + dy * dy
        m = d < best
        best[m] = d[m]
        out[m] = v
    return out


def normal_from_height(h, strength):
    gy, gx = np.gradient(np.pad(h, 1, mode='wrap'))
    gx, gy = gx[1:-1, 1:-1], gy[1:-1, 1:-1]
    nx, ny = -gx * strength * N, gy * strength * N
    nz = np.ones_like(nx)
    l = np.sqrt(nx * nx + ny * ny + nz * nz)
    return nx / l, ny / l


def cavity(h):
    return np.clip(1.0 - np.maximum(0.0, blur(h, 6.0) - h) * 40.0, 0.0, 1.0)


def mat(base, var, rough, h, nstr, tint_noise=None, streaks=0.0):
    n1 = noise(0.5, 6) if tint_noise is None else tint_noise
    alb = np.array(base)[None, None, :] * (1.0 - var + 2 * var * n1[..., None])
    if streaks:
        st = noise(1, 30, 0.6, aniso=(1.0, 0.08))  # vertical run-off streaks
        alb *= (1.0 - streaks * np.clip((st - 0.55) * 4.0, 0, 1))[..., None]
    nx, ny = normal_from_height(h, nstr)
    return alb, rough, nx, ny, cavity(h), h


def build():
    L = []
    # 0 precast concrete: fine aggregate, bug holes, faint run-off streaks
    h = noise(20, 220, 0.8) * 0.002 + pores(0.0009, 1.6, 0.004)
    a, r, nx, ny, c, hh = mat((0.47, 0.465, 0.45), 0.16, 0.86 - 0.12 * noise(1, 8), h, 3.0, streaks=0.18)
    L.append((a, r, nx, ny, c, hh))
    # 1 darker cast concrete (troughs, plinths)
    h = noise(18, 200, 0.8) * 0.003 + pores(0.0015, 1.4, 0.004)
    L.append(mat((0.3, 0.295, 0.29), 0.2, 0.9 + 0 * h, h, 3.0, streaks=0.25))
    # 2 painted steel (dark grey-green), orange-peel and a few chips
    h = noise(30, 160, 1.0) * 0.0006
    chips = (noise(4, 60) > 0.86).astype(float)
    a, r, nx, ny, c, hh = mat((0.13, 0.15, 0.145), 0.06, 0.5 - 0.06 * noise(1, 6), h - chips * 0.0006, 3.0)
    a = a * (1 - chips[..., None]) + np.array([0.32, 0.3, 0.28])[None, None, :] * chips[..., None]
    L.append((a, r, nx, ny, c, hh))
    # 3 galvanised steel: zinc spangle cells, dull
    sp = voronoi_cells(90)
    a, r, nx, ny, c, hh = mat((0.42, 0.43, 0.44), 0.1, 0.42 + 0.12 * sp, noise(40, 200) * 0.0004, 2.0, tint_noise=0.35 + 0.3 * sp)
    L.append((a, r, nx, ny, c, hh))
    # 4 LED diffuser, 5 lamp lens: flat, the runtime makes them emissive
    for col in [(0.8, 0.9, 1.0), (1.0, 0.95, 0.85)]:
        L.append(mat(col, 0.02, 0.25 + 0 * FR, np.zeros((N, N)), 0.0))
    # 6 rubber / black plastic
    L.append(mat((0.035, 0.035, 0.037), 0.1, 0.88 + 0 * FR, noise(40, 200) * 0.0004, 2.0))
    # 7 ceramic facade tile (227 × 60 mm "nichō" tiles, 6 mm grout), slight tile-to-tile tone shifts
    yy, xx = np.mgrid[0:N, 0:N] / N * TILE
    row = np.floor(yy / 0.066)
    off = (row % 2) * 0.1165
    col = np.floor((xx + off) / 0.233)
    gx = np.abs(((xx + off) % 0.233) - 0.1165)
    gy = np.abs((yy % 0.066) - 0.033)
    grout = ((gx > 0.1135) | (gy > 0.03)).astype(float)
    tone = (np.sin(row * 12.9898 + col * 78.233) * 43758.5453) % 1.0
    h = -grout * 0.003 + noise(60, 240) * 0.0003
    a, r, nx, ny, c, hh = mat((0.52, 0.48, 0.42), 0.05, 0.35 + 0.4 * grout, h, 3.0, tint_noise=0.3 + 0.5 * tone)
    a = a * (1 - 0.45 * grout[..., None])
    L.append((a, r, nx, ny, c, hh))
    # 8 glass (dark, smooth)
    L.append(mat((0.02, 0.025, 0.03), 0.05, 0.06 + 0 * FR, np.zeros((N, N)), 0.0))
    # 9 brushed aluminium
    h = noise(80, 400, 0.6, aniso=(0.02, 1.0)) * 0.0002
    L.append(mat((0.55, 0.56, 0.58), 0.05, 0.32 + 0.1 * noise(2, 20, 1.0, aniso=(0.05, 1.0)), h, 2.0))
    # 10 light painted metal (signal boxes, panels)
    h = noise(30, 160, 1.0) * 0.0005
    L.append(mat((0.55, 0.55, 0.53), 0.05, 0.45 + 0 * FR, h, 3.0, streaks=0.12))
    # 11 rust / weathered steel
    h = noise(10, 200, 0.7) * 0.0015
    L.append(mat((0.25, 0.12, 0.06), 0.35, 0.8 + 0 * FR, h, 3.0))
    # 12 tactile-paving yellow (worn, grimy) with the warning domes on a 75 mm grid
    yy, xx = np.mgrid[0:N, 0:N] / N * TILE
    dd = np.hypot((xx % 0.075) - 0.0375, (yy % 0.075) - 0.0375)
    h = noise(30, 200, 0.9) * 0.0006 + np.clip(1.0 - dd / 0.017, 0, 1) ** 0.6 * 0.004
    L.append(mat((0.62, 0.45, 0.06), 0.12, 0.55 + 0.15 * noise(2, 20), h, 3.0, streaks=0.1))
    # 13 weathered timber: fibrous grain along the board (u), silvered
    grain = noise(2, 120, 0.7, aniso=(0.04, 1.0))
    h = grain * 0.002 + noise(40, 200) * 0.0004
    L.append(mat((0.3, 0.25, 0.19), 0.25, 0.85 + 0 * FR, h, 4.0, tint_noise=grain))
    return L


def save(layers):
    alb = np.concatenate([np.clip(np.dstack([a, np.broadcast_to(r, a.shape[:2])]), 0, 1) for a, r, *_ in layers], axis=0)
    # albedo to sRGB for 8-bit storage (the runtime decodes it)
    alb[..., :3] = np.where(alb[..., :3] <= 0.0031308, alb[..., :3] * 12.92, 1.055 * np.power(alb[..., :3], 1 / 2.4) - 0.055)
    nrm = np.concatenate([np.dstack([nx * 0.5 + 0.5, ny * 0.5 + 0.5, c]) for _, _, nx, ny, c, h in layers], axis=0)
    os.makedirs(OUT, exist_ok=True)
    # WebP (alpha kept): the browser decodes it once into the texture arrays
    Image.fromarray((alb * 255 + 0.5).astype(np.uint8), 'RGBA').save(os.path.join(OUT, 'kit-albedo.webp'), quality=90, alpha_quality=90, method=6)
    Image.fromarray((np.clip(nrm, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGB').save(os.path.join(OUT, 'kit-normal.webp'), quality=88, method=6)
    print('layers', len(layers), 'px', N, 'sizes', [os.path.getsize(os.path.join(OUT, f)) for f in ('kit-albedo.webp', 'kit-normal.webp')])


save(build())
