"""Fit the approximate light-term multipliers to the Cycles ground truth (all modes, both cameras).
usage: python3 fit.py DIR   (needs DIR/view-*.json, DIR/gt-*.exr, DIR/terms-*.json)"""
import sys, json, base64, glob, os
import numpy as np, bpy
from scipy.optimize import lsq_linear

D = sys.argv[1]
NAMES = ['ambient', 'winBounce', 'candleBounce', 'fill', 'fixBounce', 'winFF']
lum = lambda a: a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722
def dec(s, w=320, h=180): return np.frombuffer(base64.b64decode(s), np.float32).reshape(h, w, 3)[::-1]
rows, views = [], []
for vp in sorted(glob.glob(f'{D}/view-*.json')):
    tag = os.path.basename(vp)[5:-5]
    V = json.load(open(vp)); T = json.load(open(f'{D}/terms-{tag}.json'))
    img = bpy.data.images.load(f'{D}/gt-{tag}.exr'); gw, gh = img.size
    G = lum(np.array(img.pixels[:], np.float32).reshape(gh, gw, 4)[::-1, :, :3])
    sky, snow = np.array(V['rig']['winSky']), np.array(V['rig']['winSnow'])
    W = [0.2126, 0.7152, 0.0722]
    mask = ~(np.isclose(G, sky @ W, rtol=0.02) | np.isclose(G, snow @ W, rtol=0.02)) & (G > 1e-4)
    B = lum(dec(T['base'])); Ts = [lum(dec(T[f't{i}'])) - B for i in range(6)]; F = lum(dec(T['full']))   # each term shot = base + that term
    # the window region in the live shots sees the exterior world: also drop pixels the live render shows as exterior
    mask &= np.isfinite(B)
    sel = mask[::2, ::2]
    g = G[::2, ::2][sel]; wgt = 1 / (g + 0.003)
    A = np.stack([t[::2, ::2][sel] for t in Ts], 1) * wgt[:, None]
    y = (g - B[::2, ::2][sel]) * wgt
    rows.append((A, y)); views.append((tag, G, B, Ts, F, mask))
A = np.concatenate([r[0] for r in rows]).astype(np.float64); y = np.concatenate([r[1] for r in rows]).astype(np.float64)
fit = lsq_linear(A, y, bounds=(0, 6))
k = fit.x
def err(kv):
    out = {}
    for tag, G, B, Ts, F, m in views:
        L = B + sum(kv[i] * Ts[i] for i in range(6))
        r = np.log2((L[m] + 1e-4) / (G[m] + 1e-4))
        out[tag] = (round(float(np.median(r)), 2), round(float(np.median(np.abs(r))), 2), round(float(np.percentile(np.abs(r), 90)), 2))
    return out
print('fitted k:', {n: round(float(v), 3) for n, v in zip(NAMES, k)})
e1, e0 = err(np.ones(6)), err(k)
print('view            current (median, median|e|, p90|e|)  ->  fitted')
for t in e1: print(f'{t:15s} {e1[t]}  ->  {e0[t]}')
json.dump({'k': k.tolist(), 'before': e1, 'after': e0}, open(f'{D}/fit.json', 'w'))

# robust fit: minimise the mean |log2 error| (clipped at 3 stops) over all views, by Powell search in log-k
from scipy.optimize import minimize
sub = [(G[m][::4], B[m][::4], [t[m][::4] for t in Ts]) for _, G, B, Ts, F, m in views]
def loss(lk):
    kv = np.exp(lk); tot = 0
    for g, b, ts in sub:
        L = b + sum(kv[i] * ts[i] for i in range(6))
        tot += np.mean(np.minimum(np.abs(np.log2((L + 1e-4) / (g + 1e-4))), 3))
    return tot / len(sub)
r = minimize(loss, np.zeros(6), method='Powell', options={'maxiter': 4000, 'xtol': 1e-3, 'ftol': 1e-5})
k2 = np.exp(r.x)
print('robust k:', {n: round(float(v), 3) for n, v in zip(NAMES, k2)}, 'loss', round(loss(np.zeros(6)), 3), '->', round(r.fun, 3))
e2 = err(k2)
for t in e2: print(f'{t:15s} {e1[t]}  ->  {e2[t]}')
json.dump({'k': k2.tolist(), 'before': e1, 'after': e2}, open(f'{D}/fit-robust.json', 'w'))
