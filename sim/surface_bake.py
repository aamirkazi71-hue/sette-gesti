"""
Sette Gesti — free-surface pour simulation (Blender Mantaflow FLIP, headless).

Run:
  blender -b --factory-startup --python sim/surface_bake.py -- --res 72 --out public/sim/surface

A FLIP liquid fills the glass in three pours: milk into the empty glass
(through the ice), then matcha, then espresso. Each stream is a real
volume inflow sized so the level follows the web scene's level exactly:
each phase delivers its layer's volume minus the ice it newly submerges.
The ice cubes are collision objects with the render mesh, keyed every
frame from the rigid-body track (sim/ice_bake.mjs): they fall, float, bob
and get shoved aside exactly as on the web. The matcha and espresso
streams land where the track's plunge path says (the gap between cubes).

Exported per frame: the liquid's free-surface height over the glass
cross-section (relative to that frame's mean level) and the mean level
itself. The web liquid displaces its surface and the top of its wall by
this field, so impact cavities, rings, run-up against the glass and ice,
and the slosh that dies away after each pour are the simulation's own.

Coordinates follow three.js (Y up), 1 web unit = 0.055 m.
"""
import bpy, bmesh, sys, os, json, math, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ice_track
import numpy as np
from mathutils import Matrix, Euler, Vector

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
def arg(name, default, cast=str):
    return cast(argv[argv.index(name) + 1]) if name in argv else default

RES = arg('--res', 72, int)
OUT = os.path.abspath(arg('--out', 'public/sim/surface'))
TEST = '--test' in argv
HF = arg('--hf', 64, int)                 # heightfield samples across the glass
os.makedirs(OUT, exist_ok=True)

S = 0.055
GLASS = dict(H=2.2, rB=0.6, rT=0.68, wall=0.042, base=0.24)
IN_H = GLASS['H'] - GLASS['base']
IN_RB = GLASS['rB'] - GLASS['wall']
IN_RT = GLASS['rT'] - GLASS['wall']
def r_in(h):
    return IN_RB + (IN_RT - IN_RB) * (h / IN_H)
LAYERS = dict(milk=0.98, matcha=0.12, espresso=0.38)
Y_MAX = 1.8
STREAM_XZ = (0.0, -0.26)
SWIRL_R = arg('--swr', 0.1, float)
SWIRL_REV = arg('--swv', 1.25, float)

# Phases: (name, volume in web-units of height, stream radius (web), speed m/s, frames)
F_SCALE = 0.35 if TEST else 1.0
PHASES = [
    dict(name='milk', dh=LAYERS['milk'], r=0.062, v=1.0, pour=int(110 * F_SCALE), total=int(160 * F_SCALE)),
    dict(name='matcha', dh=LAYERS['matcha'], r=0.03, v=0.9, pour=int(62 * F_SCALE), total=int(150 * F_SCALE), swirl=True),
    dict(name='espresso', dh=LAYERS['espresso'], r=0.04, v=0.8, pour=int(62 * F_SCALE), total=int(150 * F_SCALE)),
]
f0 = 1
for ph in PHASES:
    ph['f0'] = f0
    f0 += ph['total']
TOTAL = f0 - 1
TOTAL = min(TOTAL, arg('--frames', TOTAL, int))   # calibration runs bake a prefix
NOICE = '--noice' in argv
TRACK = ice_track.load()
# Every stream leaves a spout-sized disc (ER, ≈4 cells: big enough that its
# voxel footprint is stable) and the flux is set by the exit speed, which is
# linear. Mantaflow's voxelised disc still emits more than its nominal
# area; QSCALE (on the speed) is measured once with
#   --noice --frames 125 --calib
# and keeps the level on the web's curve for every phase.
ER = arg('--er', 5.5, float) / 1000.0
# Measured delivery of that spout (web³ per frame) at the bake resolution,
# from `--noice --frames 100 --vexit 0.3 --er 3` (level slope f60..f100 ×
# glass area). Each phase's volume is then set by its duty cycle: the
# inflow is on for an evenly spread fraction of its pour frames, which is
# linear in the delivered volume whatever Mantaflow's emission law is.
RATE = arg('--rate', 0.0, float)
BOOST = [float(x) for x in arg('--boost', '1,1,1', str).split(',')]
V_EXIT = arg('--vexit', 0.3, float)
QSCALE = arg('--qscale', 1.0, float)

def w2b(x, y, z):
    return Vector((x * S, -z * S, y * S))
C = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0)))

def smooth(t):
    t = min(1, max(0, t))
    return t * t * (3 - 2 * t)

def fill_frac(f, ph):
    """Fraction of a phase's volume delivered by frame f (linear while pouring)."""
    return min(1, max(0, (f - ph['f0']) / ph['pour']))

bpy.ops.wm.read_factory_settings(use_empty=True)
scn = bpy.context.scene
scn.render.fps = 24
scn.frame_start, scn.frame_end = 1, TOTAL
scn.gravity = (0, 0, -9.81)

def link(o):
    scn.collection.objects.link(o)
    return o
def mesh_obj(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return link(bpy.data.objects.new(name, me))
def revolve(name, profile, segs=128):
    bm = bmesh.new()
    vs = [bm.verts.new((r, 0, z)) for r, z in profile]
    es = [bm.edges.new((vs[i], vs[(i + 1) % len(vs)])) for i in range(len(vs))]
    bmesh.ops.spin(bm, geom=vs + es, cent=(0, 0, 0), axis=(0, 0, 1), angle=2 * math.pi, steps=segs, use_duplicate=False)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-7)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh_obj(name, bm)

R_BOX = (IN_RT + 0.04) * S
H_BOX = Y_MAX * S
bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0)
dom = mesh_obj('Domain', bm)
dom.scale = (2 * R_BOX, 2 * R_BOX, H_BOX)
dom.location = (0, 0, H_BOX / 2)
bpy.context.view_layer.update()
with bpy.context.temp_override(object=dom, active_object=dom, selected_objects=[dom]):
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
md = dom.modifiers.new('Fluid', 'FLUID'); md.fluid_type = 'DOMAIN'
ds = md.domain_settings
ds.domain_type = 'LIQUID'
ds.resolution_max = RES
for side in ('front', 'back', 'left', 'right', 'top', 'bottom'):
    setattr(ds, f'use_collision_border_{side}', True)
ds.use_flip_particles = True
ds.flip_ratio = 0.97
ds.particle_radius = 1.0
ds.particle_randomness = 0.1
# A fixed number of substeps per frame. Mantaflow refills an inflow on
# every substep, so with adaptive stepping a vigorous pour (more substeps)
# emits far more per frame than a thin one; fixed stepping makes each
# on-frame deliver the same volume, which the duty cycle then scales.
ds.use_adaptive_timesteps = True
ds.cfl_condition = 4.0
ds.timesteps_min = arg('--substeps', 6, int)
ds.timesteps_max = arg('--substeps', 6, int)
ds.cache_type = 'ALL'
ds.cache_data_format = 'OPENVDB'
ds.cache_directory = os.path.join(OUT, '_cache')
ds.cache_frame_start, ds.cache_frame_end = 1, TOTAL
ds.use_mesh = True                 # the liquid surface mesh is what we sample
ds.mesh_scale = 1
ds.mesh_smoothen_pos = 1
ds.mesh_smoothen_neg = 1
ds.mesh_concave_upper = 3.5
ds.mesh_concave_lower = 0.4
ds.use_spray_particles = False
try:
    ds.use_diffusion = True
    ds.surface_tension = arg('--st', 0.6, float)   # small-scale smoothing of the interface
except Exception as e:
    print('[warn] no surface tension:', e)

R_OUT = R_BOX * 1.6
prof = [(r_in(-0.2) * S, -0.02), (R_OUT, -0.02), (R_OUT, H_BOX + 0.02), (r_in(Y_MAX + 0.36) * S, H_BOX + 0.02)]
wall = revolve('GlassWall', prof)
e = wall.modifiers.new('Fluid', 'FLUID'); e.fluid_type = 'EFFECTOR'
e.effector_settings.effector_type = 'COLLISION'

# ice: the rigid-body track, keyed every frame with the render mesh
if not NOICE:
    # Proxies a touch smaller than the cubes: resting cubes touch the floor,
    # the wall and each other, and a liquid pocket sealed in by obstacles
    # makes the pressure solve singular (the CG solver diverges).
    ice_track.make_ice_obstacles(TRACK, link, list(range(1, TOTAL + 1)), lambda f: f, shrink=arg('--iceshrink', 0.9, float))

# inflows: liquid streams sized to deliver each phase's volume over its pour
def stream_at(ph, f):
    # milk is poured onto the ice; matcha and espresso into the gap the
    # track found (the same point the web stream and the dye bake use)
    if ph['name'] in ('matcha', 'espresso'):
        return ice_track.plunge(TRACK, ph['name'], min(max(f - ph['f0'], 0), ph['pour'] - 1))
    return STREAM_XZ

def level_after(dh_before):
    return dh_before

lvl = 0.0
vsub = TRACK['pour']['vsub']
for ph in PHASES:
    area_glass = math.pi * (r_in(lvl + ph['dh'] / 2) * S) ** 2
    vol = area_glass * ph['dh'] * S                         # m³ to raise the level by dh
    if not NOICE:
        # ...less the ice this phase pushes under (the track's submerged volume)
        e = min(len(vsub), ph['f0'] + ph['total'] - 1) - 1
        b = max(0, ph['f0'] - 2)
        vol -= (vsub[e] - (vsub[b] if ph['f0'] > 1 else 0.0)) * S ** 3
    dur = ph['pour'] / 24.0
    q = vol / dur                                           # m³/s
    r = ER
    v_exit = q / (math.pi * r * r) * QSCALE                 # spout exit speed for that flux
    ph['duty'] = 1.0
    if '--vexit' in argv or RATE > 0:
        v_exit = V_EXIT
    if RATE > 0:
        need = vol / (S ** 3) / ph['pour']                   # web³ per pour frame
        # Moving collision objects delete the liquid in the cells they move
        # into, so cubes rising with the level steal volume. BOOST (per
        # phase, from one measured bake) puts it back; above 100% duty the
        # spout widens instead (delivery is ~linear in its radius).
        need *= BOOST[PHASES.index(ph)]
        duty = need / RATE
        if duty > 1.0:
            r = ER * duty
            duty = 1.0
        ph['duty'] = duty
        print(f"[duty] {ph['name']}: need {need:.5f} web³/frame of {RATE:.5f} -> duty {ph['duty']:.3f}, spout {r*1000:.2f} mm", flush=True)
    ph['r_eff_web'] = math.sqrt(q / (math.pi * ph['v'])) / S  # the stream's radius where it lands
    print(f"[phase] {ph['name']}: {vol*1e6:.0f} ml over {dur:.2f}s -> spout r {r*1000:.1f} mm, exit {v_exit:.3f} m/s (qscale {QSCALE})", flush=True)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=20, radius1=r, radius2=r, depth=0.006)
    ob = mesh_obj('In_' + ph['name'], bm)
    fm = ob.modifiers.new('Fluid', 'FLUID'); fm.fluid_type = 'FLOW'
    fs = fm.flow_settings
    fs.flow_type = 'LIQUID'
    fs.flow_behavior = 'INFLOW'
    fs.flow_source = 'MESH'
    fs.use_initial_velocity = True
    fs.velocity_factor = 0.0
    fs.velocity_coord = (0, 0, -v_exit)
    fs.subframes = 2
    fs.surface_distance = 0.0        # emit from the mesh volume only (default 1.5 cells adds a band ≈ 2.5× the area)
    for f in range(1, TOTAL + 1):
        on = ph['f0'] <= f < ph['f0'] + ph['pour']
        if on and ph['duty'] < 1.0:
            k_ = f - ph['f0']                               # Bresenham spread of the on-frames
            on = math.floor((k_ + 1) * ph['duty']) > math.floor(k_ * ph['duty'])
        fs.use_inflow = on
        fs.keyframe_insert('use_inflow', frame=f)
        sx, sz = stream_at(ph, f)
        ob.location = w2b(sx, Y_MAX - 0.12, sz)
        ob.scale = (1, 1, 1) if on else (1e-4, 1e-4, 1e-4)
        ob.keyframe_insert('location', frame=f)
        ob.keyframe_insert('scale', frame=f)
    lvl += ph['dh']

for ob in bpy.data.objects:
    ad = ob.animation_data
    if ad and ad.action:
        for fc in getattr(ad.action, 'fcurves', []):
            for kp in fc.keyframe_points:
                kp.interpolation = 'CONSTANT' if ('use_' in fc.data_path or fc.data_path == 'scale') else 'LINEAR'

t0 = time.time()
if '--nobake' not in argv:
    with bpy.context.temp_override(scene=scn, object=dom, active_object=dom, selected_objects=[dom]):
        r = bpy.ops.fluid.bake_all()
    print(f'[bake] {r} in {time.time() - t0:.0f}s', flush=True)

# ───────────────────────── extract heightfields ─────────────────────────
# The liquid's surface mesh per frame (Mantaflow's mesh cache, evaluated on
# the domain). Each column of the heightfield takes the highest UP-FACING
# vertex: the falling stream (sideways normals), the glass-side walls and
# the underside of the liquid are ignored, so the cavity under the stream
# is measured, not the stream itself. Stray droplets far above are culled.
u = (np.arange(HF) + 0.5) / HF * 2 - 1
cell = 2 * IN_RT / HF
WX, WZ = np.meshgrid(u * IN_RT, u * IN_RT)                 # [z, x]
inside = np.hypot(WX, WZ) <= IN_RT
heights, means = [], []
dg = bpy.context.evaluated_depsgraph_get()
for f in range(1, TOTAL + 1):
    scn.frame_set(f)
    dg = bpy.context.evaluated_depsgraph_get()
    ev = dom.evaluated_get(dg)
    me = ev.to_mesh()
    n = len(me.vertices)
    h = np.full((HF, HF), np.nan, np.float32)
    if n:
        co = np.empty(n * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
        no = np.empty(n * 3, np.float32); me.vertices.foreach_get('normal', no); no = no.reshape(-1, 3)
        Mw = np.array(ev.matrix_world, dtype=np.float32)
        co = co @ Mw[:3, :3].T + Mw[:3, 3]                  # mesh is in the domain's local frame
        no = no @ Mw[:3, :3].T
        no /= np.linalg.norm(no, axis=1, keepdims=True) + 1e-9
        if f == 60:
            print('[probe] world bounds', co.min(0), co.max(0), flush=True)
        wx = co[:, 0] / S; wz = -co[:, 1] / S; wy = co[:, 2] / S
        up = no[:, 2] > 0.35
        if up.any():
            med = float(np.median(wy[up]))
            keep = up & (wy < med + 0.18)
            i = np.clip(((wx[keep] / IN_RT * 0.5 + 0.5) * HF).astype(int), 0, HF - 1)
            j = np.clip(((wz[keep] / IN_RT * 0.5 + 0.5) * HF).astype(int), 0, HF - 1)
            flat = np.full(HF * HF, -np.inf, np.float32)
            np.maximum.at(flat, j * HF + i, wy[keep])
            h = flat.reshape(HF, HF)
            h[~np.isfinite(h)] = np.nan
    ev.to_mesh_clear()
    # Columns a floating cube covers: their highest up-facing liquid face is
    # the cube's underside, ~0.35 below the surface. Drop them (and let the
    # open liquid around fill them in), or the level and the displacement
    # would both sink under every cube.
    if not NOICE:
        lw = ice_track.level(TRACK, f)
        icem = ice_track.column_mask(TRACK, f, WX, WZ, (lw + 0.02, lw - 0.06, lw - 0.16))
        h = np.where(icem, np.nan, h)
    # fill empty bins from their neighbours (mesh spacing ~ bin size)
    for _ in range(14):
        nanm = np.isnan(h) & inside
        if not nanm.any():
            break
        pad = np.pad(h, 1, constant_values=np.nan)
        nb = np.stack([pad[:-2, 1:-1], pad[2:, 1:-1], pad[1:-1, :-2], pad[1:-1, 2:]])
        fillv = np.nanmean(np.where(np.isnan(nb), np.nan, nb), 0) if np.isfinite(nb).any() else nb[0]
        h = np.where(nanm, fillv, h)
    m = inside & np.isfinite(h)
    # robust level: the median column (submerged ice can expose an
    # up-facing liquid face far below the true surface in a few columns)
    mean = float(np.median(h[m])) if m.any() else 0.0
    rel = np.where(m, h - mean, 0.0)
    rel = np.clip(rel, -0.32, 0.22)
    # 3x3 median: knocks out single-column outliers, keeps rings and cavities
    pad = np.pad(rel, 1, mode='edge')
    stack = np.stack([pad[1 + dy:HF + 1 + dy, 1 + dx:HF + 1 + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1)])
    rel = np.where(inside, np.median(stack, 0), 0.0)
    heights.append(rel.astype(np.float32))
    means.append(mean)
    if f % 20 == 0 or f == 1:
        print(f'[f{f}] verts {n}  mean {mean:.3f}  dev [{rel[m].min() if m.any() else 0:.3f}, {rel[m].max() if m.any() else 0:.3f}]  {time.time() - t0:.0f}s', flush=True)

H = np.stack(heights)                                       # [N, HF, HF]
np.save(os.path.join(OUT, '_heights.npy'), H)              # raw, so re-encoding never needs a rebake
np.save(os.path.join(OUT, '_means.npy'), np.array(means, np.float32))
RANGE = float(np.percentile(np.abs(H[:, inside]), 99.8)) if H.size else 0.05
RANGE = max(RANGE, 0.01)
enc = np.clip(H / RANGE * 0.5 + 0.5, 0, 1)
N = H.shape[0]
per_row = max(1, 4096 // HF)
rows = math.ceil(N / per_row)
img = np.zeros((rows * HF, per_row * HF, 4), np.float32); img[..., 3] = 1
for k_ in range(N):
    r_, c_ = divmod(k_, per_row)
    img[r_ * HF:(r_ + 1) * HF, c_ * HF:(c_ + 1) * HF, 0] = enc[k_]
    img[r_ * HF:(r_ + 1) * HF, c_ * HF:(c_ + 1) * HF, 1] = enc[k_]
    img[r_ * HF:(r_ + 1) * HF, c_ * HF:(c_ + 1) * HF, 2] = enc[k_]
AW, AH = per_row * HF, rows * HF
im = bpy.data.images.new('surface', AW, AH, alpha=False, float_buffer=False)
im.colorspace_settings.name = 'Non-Color'
im.pixels.foreach_set(img.ravel())
path = os.path.join(OUT, 'surface.webp')
im.filepath_raw = path; im.file_format = 'WEBP'
im.save(filepath=path, quality=100)
meta = dict(hf=HF, extent=IN_RT, perRow=per_row, w=AW, h=AH, frames=N, range=RANGE, fps=24,
            phases=[dict(name=p['name'], f0=p['f0'], pour=p['pour'], total=p['total'], streamR=p['r_eff_web']) for p in PHASES],
            means=[round(m_, 4) for m_ in means], res=RES, rate=RATE, boost=BOOST, duty=[round(p['duty'], 4) for p in PHASES], iceSeed=TRACK['seed'])
with open(os.path.join(OUT, 'surface.json'), 'w') as fp:
    json.dump(meta, fp)
if '--calib' in argv:
    ph = PHASES[0]
    f_ = len(means)
    want = sum(p_['dh'] * min(1, max(0, (f_ - p_['f0']) / p_['pour'])) for p_ in PHASES)
    print(f'[calib] frame {f_}: level {means[-1]:.4f} vs web {want:.4f}  -> multiply qscale by {want / max(means[-1], 1e-6):.4f}', flush=True)
print(f'[done] {N} frames  range ±{RANGE:.3f}  atlas {AW}x{AH}  {time.time() - t0:.0f}s', flush=True)
