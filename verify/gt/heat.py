"""Heat maps for given term multipliers, from the captured term images (no browser). usage: heat.py DIR k0..k5 OUT"""
import sys, json, base64, numpy as np, bpy
from PIL import Image, ImageDraw
D = sys.argv[1]; k = [float(x) for x in sys.argv[2:8]]; outp = sys.argv[8]
def dec(s): return np.frombuffer(base64.b64decode(s), np.float32).reshape(180, 320, 3)[::-1]
lum = lambda a: a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722
rows = []
for tag in ['dim-seated', 'dim-bed', 'candle-seated', 'off-bed']:
    V = json.load(open(f'{D}/view-{tag}.json')); T = json.load(open(f'{D}/terms-{tag}.json'))
    B = dec(T['base']); L = B + sum(k[i] * (dec(T[f't{i}']) - B) for i in range(6))
    img = bpy.data.images.load(f'{D}/gt-{tag}.exr'); G = np.array(img.pixels[:], np.float32).reshape(180, 320, 4)[::-1, :, :3]
    W = np.array([0.2126, 0.7152, 0.0722]); sky, snow = np.array(V['rig']['winSky']), np.array(V['rig']['winSnow'])
    Lg, Ll = lum(G), lum(L)
    m = ~(np.isclose(Lg, sky @ W, rtol=0.02) | np.isclose(Lg, snow @ W, rtol=0.02)) & (Lg > 1e-4)
    r = np.log2((Ll + 1e-4) / (Lg + 1e-4))
    kx = 0.5 / max(np.percentile(Lg[m], 75), 1e-5)
    disp = lambda a: (np.clip((a * kx) / (1 + a * kx), 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)
    rr = np.clip(r / 2, -1, 1); hm = np.zeros(r.shape + (3,)); hm[..., 0] = np.clip(rr, 0, 1); hm[..., 2] = np.clip(-rr, 0, 1); hm[..., 1] = 1 - np.abs(rr)
    hm = (hm * 0.85 + 0.15); hm[~m] = 0.1
    row = np.concatenate([disp(L), disp(G), (hm * 255).astype(np.uint8)], 1)
    im = Image.fromarray(row); ImageDraw.Draw(im).text((4, 2), f'{tag}  med|e| {np.median(np.abs(r[m])):.2f}', fill=(255, 255, 255))
    rows.append(np.array(im))
Image.fromarray(np.concatenate(rows, 0)).resize((960 * 2, 720 * 2), Image.NEAREST).save(outp)
