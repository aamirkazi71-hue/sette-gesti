"""
Re-encode a surface bake's saved heightfields without re-baking.

  blender -b --factory-startup --python sim/surface_clean.py -- <bake_dir> <out_dir> [--lim 0.12]

Packed floating ice traps small air pockets the ice mask can't see, and the
pour's impact cavity can briefly go very deep; both show as isolated pits
or spikes far outside the ±few-mm ripples and slosh that the web liquid
displaces by. Cells beyond ±lim are treated as outliers and refilled from
the surrounding open liquid, then a 3×3 median and the usual encoding.
"""
import numpy as np, json, os, sys, math
import bpy

a = sys.argv[sys.argv.index('--') + 1:]
src, dst = a[0], a[1]
LIM = float(a[a.index('--lim') + 1]) if '--lim' in a else 0.12
os.makedirs(dst, exist_ok=True)
H = np.load(os.path.join(src, '_heights.npy'))
meta = json.load(open(os.path.join(src, 'surface.json')))
HF = H.shape[1]
IN_RT = meta['extent']
u = (np.arange(HF) + 0.5) / HF * 2 - 1
WX, WZ = np.meshgrid(u * IN_RT, u * IN_RT)
inside = np.hypot(WX, WZ) <= IN_RT

out = []
n_fixed = 0
for k in range(H.shape[0]):
    h = H[k].astype(np.float64).copy()
    bad = inside & (np.abs(h) > LIM)
    n_fixed += int(bad.sum())
    h[bad] = np.nan
    for _ in range(24):
        nanm = np.isnan(h) & inside
        if not nanm.any():
            break
        pad = np.pad(h, 1, constant_values=np.nan)
        nb = np.stack([pad[:-2, 1:-1], pad[2:, 1:-1], pad[1:-1, :-2], pad[1:-1, 2:]])
        with np.errstate(all='ignore'):
            fill = np.nanmean(nb, 0)
        h = np.where(nanm & np.isfinite(fill), fill, h)
    h = np.where(np.isfinite(h), h, 0.0)
    pad = np.pad(h, 1, mode='edge')
    st = np.stack([pad[1 + dy:HF + 1 + dy, 1 + dx:HF + 1 + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1)])
    out.append(np.where(inside, np.median(st, 0), 0.0))
H = np.stack(out).astype(np.float32)
np.save(os.path.join(dst, '_heights.npy'), H)
R = max(0.01, float(np.percentile(np.abs(H[:, inside]), 99.8)))
enc = np.clip(H / R * 0.5 + 0.5, 0, 1)
per = meta['perRow']
N = H.shape[0]
rows = math.ceil(N / per)
img = np.zeros((rows * HF, per * HF, 4), np.float32)
img[..., 3] = 1
for k in range(N):
    r, c = divmod(k, per)
    for ch in range(3):
        img[r * HF:(r + 1) * HF, c * HF:(c + 1) * HF, ch] = enc[k]
im = bpy.data.images.new('s', per * HF, rows * HF, alpha=False)
im.colorspace_settings.name = 'Non-Color'
im.pixels.foreach_set(img.ravel())
p = os.path.join(dst, 'surface.webp')
im.filepath_raw = p
im.file_format = 'WEBP'
im.save(filepath=p, quality=100)
meta['range'] = R
meta['outlierLimit'] = LIM
json.dump(meta, open(os.path.join(dst, 'surface.json'), 'w'))
print(f'[clean] {n_fixed} outlier cells refilled ({n_fixed / (N * inside.sum()) * 100:.2f}%), range ±{R:.3f}, dev [{H[:, inside].min():.3f}, {H[:, inside].max():.3f}]')
