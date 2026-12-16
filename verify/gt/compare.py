"""Compare live linear render vs Cycles ground truth.
usage: python3 compare.py VIEW.json GT.exr OUT.png [label]
Writes [live | ground truth | log2 ratio live/GT] (same display transform: exposure k, x/(1+x), sRGB) and prints
error stats over the interior (the window opening, where the live shot sees the exterior world, is masked)."""
import sys, json, base64
import numpy as np
import bpy
from PIL import Image, ImageDraw

view_p, gt_p, out_p = sys.argv[1:4]
V = json.load(open(view_p))
lin = V['linear']; w, h = lin['w'], lin['h']
live = np.frombuffer(base64.b64decode(lin['rgb']), np.float32).reshape(h, w, 3)[::-1]   # bottom-up -> top-down
img = bpy.data.images.load(gt_p)
gw, gh = img.size
gt = np.array(img.pixels[:], np.float32).reshape(gh, gw, 4)[::-1, :, :3]
if (gw, gh) != (w, h):
    from PIL import Image as I
    gt = np.stack([np.array(I.fromarray(gt[:, :, k]).resize((w, h), I.BILINEAR)) for k in range(3)], 2)
lum = lambda a: a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722
Ll, Lg = lum(live), lum(gt)
# interior mask: GT pixels that see the world directly are the window (world radiance is exact there) -> exclude by
# a luminance/colour test is fragile; use where the live and GT both look 'inside': GT < 0.9*max(world)
sky = np.array(V['rig']['winSky']); snow = np.array(V['rig']['winSnow'])
wl = max(lum(sky[None]), lum(snow[None]))[0] if False else max(sky @ [0.2126, 0.7152, 0.0722], snow @ [0.2126, 0.7152, 0.0722])
mask = ~(np.isclose(Lg, sky @ [0.2126, 0.7152, 0.0722], rtol=0.02) | np.isclose(Lg, snow @ [0.2126, 0.7152, 0.0722], rtol=0.02))
eps = 1e-4
ratio = np.log2((Ll + eps) / (Lg + eps))
valid = mask & (Lg > 1e-4)
med = float(np.median(ratio[valid])); mad = float(np.median(np.abs(ratio[valid] - med)))
p90 = float(np.percentile(np.abs(ratio[valid]), 90))
k = 0.5 / max(np.percentile(Lg[valid], 75), 1e-5)            # one exposure for both (GT-based)
def disp(a):
    x = a * k; x = x / (1 + x); return (np.clip(x, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)
def heat(r):
    r = np.clip(r / 2, -1, 1); o = np.zeros(r.shape + (3,), np.float32)
    o[..., 0] = np.clip(r, 0, 1); o[..., 2] = np.clip(-r, 0, 1); o[..., 1] = 1 - np.abs(r)
    o = o * 0.85 + 0.15; o[~valid] = 0.1; return (o * 255).astype(np.uint8)
S = 2
row = np.concatenate([disp(live), disp(gt), heat(ratio)], 1)
im = Image.fromarray(row).resize((row.shape[1] * S, row.shape[0] * S), Image.NEAREST)
d = ImageDraw.Draw(im)
lab = sys.argv[4] if len(sys.argv) > 4 else ''
d.text((6, 4), f'LIVE {lab}', fill=(255, 255, 255)); d.text((w * S + 6, 4), 'CYCLES (ground truth)', fill=(255, 255, 255))
d.text((2 * w * S + 6, 4), f'log2 live/GT  red=too bright blue=too dark  median {med:+.2f} MAD {mad:.2f} p90|e| {p90:.2f}', fill=(0, 0, 0))
im.save(out_p)
# region stats: thirds of the frame (left / middle / right) x (top / bottom)
reg = {}
for name, ys, xs in [('top', slice(0, h // 3), slice(None)), ('bottom', slice(2 * h // 3, None), slice(None)),
                     ('left', slice(None), slice(0, w // 3)), ('right', slice(None), slice(2 * w // 3, None))]:
    v = valid[ys, xs]; reg[name] = round(float(np.median(ratio[ys, xs][v])), 2) if v.any() else None
print(json.dumps({'median_log2': round(med, 3), 'mad': round(mad, 3), 'p90_abs': round(p90, 3), 'regions': reg,
                  'gt_p75': float(np.percentile(Lg[valid], 75)), 'live_p75': float(np.percentile(Ll[valid], 75))}))
