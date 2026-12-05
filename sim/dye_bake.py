"""
Sette Gesti — matcha / espresso mixing bake (Blender Mantaflow, headless).

Run:
  blender -b --factory-startup --python sim/dye_bake.py -- --res 160 --out public/sim/dye

Physics
-------
Miscible dye in milk is simulated with Mantaflow's incompressible gas solver
(semi-Lagrangian/MacCormack advection, pressure projection, vorticity
confinement) under the Boussinesq approximation:
  * matcha  - cold, dense: density buoyancy (alpha < 0) makes it SINK, so the
              plunging stream breaks into Rayleigh-Taylor fingers/tendrils.
  * espresso - 92 °C, less dense than 4 °C milk: heat buoyancy (beta) makes it
              FLOAT, spread under the surface and layer, with a turbulent
              mixing boundary.
Species are carried in the colour grid: matcha = green channel,
espresso = red channel. Obstacles: the tapered glass interior, the ice cubes
and a moving lid at the liquid surface (the surface rises as liquid is added).

Export
------
Only what the eye can see through milk is exported: a cylindrical shell just
inside the glass (theta x height) and a polar slice under the surface (the
cap). Each frame is one tile; tiles are packed into RGB atlases:
  R = matcha concentration, G = espresso concentration, B = deeper total dye
Concentrations are sqrt-encoded so faint wisps survive 8-bit quantisation.
Coordinates follow three.js (Y up): theta = atan2(z, x).
"""
import bpy, bmesh, sys, os, json, math, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ice_track
import numpy as np
from mathutils import Matrix, Euler, Vector

# ───────────────────────── args ─────────────────────────
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
def arg(name, default, cast=str):
    if name in argv:
        return cast(argv[argv.index(name) + 1])
    return default
RES = arg('--res', 40, int)
OUT = os.path.abspath(arg('--out', 'public/sim/dye'))
TEST = '--test' in argv
PHASE_FRAMES = arg('--phase', 40 if TEST else 150, int)   # frames per pour phase
POUR_FRAMES = arg('--pour', 10 if TEST else 62, int)       # stream active frames
TILE_W = arg('--tw', 64 if TEST else 192, int)              # theta samples (seam cols added)
TILE_H = arg('--th', 80 if TEST else 240, int)              # height samples on the wall
CAP_H = arg('--ch', 16 if TEST else 48, int)                # radial samples on the cap
EVERY = arg('--every', 1 if TEST else 2, int)
os.makedirs(OUT, exist_ok=True)

# ───────────────────────── dimensions (must match src/lib/dims.js) ─────
S = 0.055                     # metres per web unit
GLASS = dict(H=2.2, rB=0.6, rT=0.68, wall=0.042, base=0.24)
IN_H = GLASS['H'] - GLASS['base']
IN_RB = GLASS['rB'] - GLASS['wall']
IN_RT = GLASS['rT'] - GLASS['wall']
LAYERS = dict(milk=0.98, matcha=0.12, espresso=0.38)
def r_in(h):                  # inner radius (web units) at height h above inner floor
    return IN_RB + (IN_RT - IN_RB) * (h / IN_H)

Y_MAX = 1.62                  # top of the dye domain (web units above inner floor)
LEVEL_A0 = LAYERS['milk']
LEVEL_A1 = LEVEL_A0 + LAYERS['matcha']
LEVEL_B1 = LEVEL_A1 + LAYERS['espresso']
# stream impact point (matches PourStream offset in the web scene)
STREAM_XZ = (0.0, -0.26)      # clear of the floating ice (see src/lib/dims.js)
if TEST:
    STREAM_XZ = (0.22, -0.3)  # orientation test: matcha must appear at +X, -Z

# The ice: the rigid-body track (sim/ice_bake.mjs). Dye frame f is pour
# frame f + TRACK_OFF (the matcha phase starts after the milk phase).
TRACK = ice_track.load()
TRACK_OFF = TRACK['pour']['phases'][1]['f0'] - 1

# web (x, y, z) Y-up  ->  blender (x, -z, y) Z-up, metres
def w2b(x, y, z):
    return Vector((x * S, -z * S, y * S))
C = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0)))   # web->blender basis change

# ───────────────────────── scene ─────────────────────────
bpy.ops.wm.read_factory_settings(use_empty=True)
scn = bpy.context.scene
scn.render.fps = 24
scn.frame_start = 1
N_PHASES = arg('--phases', 2, int)       # 1 = matcha only (tuning)
scn.frame_end = N_PHASES * PHASE_FRAMES
scn.use_gravity = True
scn.gravity = (0, 0, -9.81)
scn.unit_settings.scale_length = 1.0

def link(obj):
    scn.collection.objects.link(obj)
    return obj

def mesh_obj(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return link(bpy.data.objects.new(name, me))

def revolve(name, profile, segs=96):
    """Closed (r, z) profile loop revolved about Z -> closed solid."""
    bm = bmesh.new()
    verts = [bm.verts.new((r, 0, z)) for r, z in profile]
    edges = [bm.edges.new((verts[i], verts[(i + 1) % len(verts)])) for i in range(len(verts))]
    bmesh.ops.spin(bm, geom=verts + edges, cent=(0, 0, 0), axis=(0, 0, 1), angle=2 * math.pi, steps=segs, use_duplicate=False)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-7)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh_obj(name, bm)

# Domain: box around the glass interior, inner floor at z = 0.
R_BOX = (IN_RT + 0.04) * S
H_BOX = Y_MAX * S
bm = bmesh.new()
bmesh.ops.create_cube(bm, size=1.0)
dom = mesh_obj('Domain', bm)
dom.scale = (2 * R_BOX, 2 * R_BOX, H_BOX)
dom.location = (0, 0, H_BOX / 2)
bpy.context.view_layer.update()
with bpy.context.temp_override(object=dom, active_object=dom, selected_objects=[dom]):
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

md = dom.modifiers.new('Fluid', 'FLUID')
md.fluid_type = 'DOMAIN'
ds = md.domain_settings
ds.domain_type = 'GAS'
ds.resolution_max = RES
ds.use_adaptive_domain = False
for side in ('front', 'back', 'left', 'right', 'top', 'bottom'):
    setattr(ds, f'use_collision_border_{side}', True)
ds.alpha = arg('--alpha', -0.3, float)    # density buoyancy (negative -> dense dye sinks)
ds.beta = arg('--beta', 1.0, float)       # heat buoyancy (hot espresso rises)
ds.vorticity = arg('--vort', 0.08, float)
ds.use_dissolve_smoke = False
ds.use_noise = False                      # no procedural upres: detail must be simulated
ds.cache_type = 'ALL'
ds.cache_data_format = 'OPENVDB'
ds.cache_directory = os.path.join(OUT, '_cache_unused' if '--nobake' in argv else '_cache')
ds.cache_frame_start = 1
ds.cache_frame_end = N_PHASES * PHASE_FRAMES
ds.use_adaptive_timesteps = True
ds.cfl_condition = 2.0
ds.timesteps_max = 6
ds.timesteps_min = 1
ds.time_scale = arg('--tscale', 1.0, float)
ds.delete_in_obstacle = arg('--delobs', 0, int) == 1

# Glass interior obstacle: annular solid whose inner face is the tapered wall.
R_OUT = R_BOX * 1.6
prof = [(r_in(-0.2) * S, -0.02), (R_OUT, -0.02), (R_OUT, H_BOX + 0.02), (r_in(Y_MAX + 0.36) * S, H_BOX + 0.02)]
wall = revolve('GlassWall', prof, 128)
em = wall.modifiers.new('Fluid', 'FLUID'); em.fluid_type = 'EFFECTOR'
em.effector_settings.effector_type = 'COLLISION'
em.effector_settings.surface_distance = 0.0

# Ice obstacles: the render mesh, keyed every frame from the track.
ice_track.make_ice_obstacles(TRACK, link, list(range(1, N_PHASES * PHASE_FRAMES + 1)), lambda f: f + TRACK_OFF)

# Liquid surface lid: a thick slab whose underside is the liquid level.
bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0)
lid = mesh_obj('Lid', bm)
lid.scale = (2 * R_OUT, 2 * R_OUT, 0.06)
le = lid.modifiers.new('Fluid', 'FLUID'); le.fluid_type = 'EFFECTOR'
le.effector_settings.effector_type = 'COLLISION'
le.effector_settings.subframes = 2

def ease_io(t):
    t = min(1, max(0, t))
    return t * t * (3 - 2 * t)

def level_at(f):
    """Liquid level (web units) at sim frame f (1-based): delivered at a
    constant rate while the stream runs, exactly as on the web."""
    lin = lambda t: min(1.0, max(0.0, t))
    if f <= PHASE_FRAMES:
        return LEVEL_A0 + (LEVEL_A1 - LEVEL_A0) * lin((f - 1) / POUR_FRAMES)
    return LEVEL_A1 + (LEVEL_B1 - LEVEL_A1) * lin((f - 1 - PHASE_FRAMES) / POUR_FRAMES)

for f in range(1, 2 * PHASE_FRAMES + 1):
    lid.location = (0, 0, level_at(f) * S + 0.03)
    lid.keyframe_insert('location', frame=f)

# Inflows: a short column just under the surface where the stream plunges in.
# A barista pours in a small circle: the impact point orbits the stream
# point `swirl_rev` times during the pour (the web stream follows the same
# path, see simData.js).
SWIRL_R = arg('--swr', 0.0, float)       # web units
SWIRL_REV = arg('--swv', 1.25, float)
SWIRL_VT = arg('--swt', 0.0, float)      # m/s: the circling pour drags the liquid round with it
def stream_at(f, frame0, phase='matcha'):
    # where the stream enters the liquid: the track's plunge path (the aim,
    # moved into the nearest gap between floating cubes)
    return ice_track.plunge(TRACK, phase, f - frame0)

def make_inflow(name, color, temp, speed, frame0, radius_w, depth_w, swirl=True):
    bm = bmesh.new()
    # the plunging jet: a column that narrows as it entrains and slows
    bmesh.ops.create_cone(bm, cap_ends=True, segments=24, radius1=radius_w * 0.55 * S, radius2=radius_w * S, depth=depth_w * S)
    ob = mesh_obj(name, bm)
    fm = ob.modifiers.new('Fluid', 'FLUID'); fm.fluid_type = 'FLOW'
    fs = fm.flow_settings
    fs.flow_type = 'SMOKE'
    fs.flow_behavior = 'INFLOW'
    fs.flow_source = 'MESH'
    fs.smoke_color = color
    fs.density = 1.0
    fs.temperature = temp
    fs.use_initial_velocity = True
    fs.velocity_factor = 0.0          # the emitter's own motion adds nothing
    fs.velocity_coord = (0, 0, -speed)
    fs.subframes = 2
    fs.surface_distance = 0.0
    fs.volume_density = 1.0
    for f in range(1, 2 * PHASE_FRAMES + 1):
        on = frame0 <= f < frame0 + POUR_FRAMES
        # the stream thins and eases off at the end of the pour
        fs.use_inflow = on
        fs.keyframe_insert('use_inflow', frame=f)
        lvl = level_at(f)
        # An idle emitter collapses in place: left at full size its cells pin
        # the flow (a frozen stub of dye); moved away, its sub-frame sweep
        # paints a line through the domain.
        sx, sz = stream_at(f, frame0, 'matcha' if swirl else 'espresso')
        ob.location = w2b(sx, lvl - depth_w * 0.5 - 0.01, sz)
        if swirl and SWIRL_R > 0 and SWIRL_VT > 0:
            # tangent of the circle in web xz -> blender (x, -z)
            t_ = min(max((f - frame0) / max(1, POUR_FRAMES - 1), 0.0), 1.0)
            a_ = 2 * math.pi * SWIRL_REV * t_
            tx, tz = -math.sin(a_), math.cos(a_)
            fs.velocity_coord = (tx * SWIRL_VT, -tz * SWIRL_VT, -speed)
            fs.keyframe_insert('velocity_coord', frame=f)
        ob.scale = (1, 1, 1) if on else (1e-4, 1e-4, 1e-4)
        ob.keyframe_insert('location', frame=f)
        ob.keyframe_insert('scale', frame=f)
    return ob

STREAM_R = arg('--sr', 0.05 if TEST else 0.032, float)     # web units (plunging jet core)

# The emitter column must never sit inside ice: dye emitted into an
# obstacle bleeds back out forever (a phantom source). Checked on the
# column's rim and axis at every pour frame against the moving cubes.
def column_hits(f, frame0, phase, radius, depth):
    sx, sz = stream_at(f, frame0, phase)
    lvl = level_at(f)
    n = 0
    for dy in np.linspace(0, depth, 6):
        for a in range(9):
            px = sx if a == 8 else sx + radius * math.cos(a / 8 * 2 * math.pi)
            pz = sz if a == 8 else sz + radius * math.sin(a / 8 * 2 * math.pi)
            n += ice_track.inside_ice(TRACK, f + TRACK_OFF, px, lvl - dy, pz, 0.004)
    return n
_bad = sum(column_hits(f, 1, 'matcha', STREAM_R, arg('--dm', 0.4, float)) for f in range(1, POUR_FRAMES + 1))
print(f'[check] matcha emitter/ice overlaps: {_bad} samples' + ('  <-- WARNING' if _bad else ''), flush=True)
_bad_e = 0
if N_PHASES > 1:
    _bad_e = sum(column_hits(f, PHASE_FRAMES + 1, 'espresso', STREAM_R * 0.9, arg('--de', 0.25, float)) for f in range(PHASE_FRAMES + 1, PHASE_FRAMES + POUR_FRAMES + 1))
print(f'[check] espresso emitter/ice overlaps: {_bad_e} samples' + ('  <-- WARNING' if _bad_e else ''), flush=True)
if (_bad or _bad_e) and '--force' not in argv:
    raise SystemExit('emitter overlaps ice: re-run sim/ice_bake.mjs (or --force)')
make_inflow('Matcha', (0.0, 1.0, 0.0), arg('--tm', 0.32, float), arg('--vm', 0.24, float), 1, STREAM_R, arg('--dm', 0.4, float))
make_inflow('Espresso', (1.0, 0.0, 0.0), arg('--te', 2.2, float), arg('--ve', 0.3, float), PHASE_FRAMES + 1, STREAM_R * 0.9, arg('--de', 0.25, float), swirl=False)

# Let constant interpolation hold the boolean keys.
for ob in bpy.data.objects:
    ad = ob.animation_data
    if ad and ad.action:
        for fc in getattr(ad.action, 'fcurves', []):
            for kp in fc.keyframe_points:
                kp.interpolation = 'CONSTANT' if ('use_' in fc.data_path or fc.data_path == 'scale') else 'LINEAR'

# ───────────────────────── sampling helpers ─────────────────────────
import openvdb as vdb
VDB_DIR = arg('--vdb', os.path.join(OUT, '_cache', 'data'))  # --nobake --vdb DIR re-exports an existing bake
GRID_RES = None
def grid_arrays(f):
    """Read one baked frame from the OpenVDB cache -> dense [z, y, x] arrays."""
    global GRID_RES
    grids, _ = vdb.readAll(os.path.join(VDB_DIR, f'fluid_data_{f:04d}.vdb'))
    G = {g.name: g for g in grids}
    if GRID_RES is None:
        lo, hi = G['shadow'].evalActiveVoxelBoundingBox()      # shadow fills the whole domain
        assert tuple(lo) == (0, 0, 0), lo
        GRID_RES = (hi[0] + 1, hi[1] + 1, hi[2] + 1)
        xf = G['density'].transform
        print('[probe] res', GRID_RES, 'idx0->world', xf.indexToWorld((0, 0, 0)), 'idx1->world', xf.indexToWorld((1, 1, 1)), flush=True)
    nx, ny, nz = GRID_RES
    out = {}
    for k in ('density', 'color_r', 'color_g', 'temperature'):
        a = np.zeros((nx, ny, nz), dtype=np.float32)
        G[k].copyToArray(a, ijk=(0, 0, 0))
        out[k] = np.ascontiguousarray(a.transpose(2, 1, 0))      # -> [z, y, x]
    return GRID_RES, out

def trilinear(field, ix, iy, iz):
    """field[z, y, x] sampled at fractional cell-centre indices."""
    nz, ny, nx = field.shape
    ix = np.clip(ix, 0, nx - 1.001); iy = np.clip(iy, 0, ny - 1.001); iz = np.clip(iz, 0, nz - 1.001)
    x0 = np.floor(ix).astype(np.int32); y0 = np.floor(iy).astype(np.int32); z0 = np.floor(iz).astype(np.int32)
    fx = ix - x0; fy = iy - y0; fz = iz - z0
    x1 = x0 + 1; y1 = y0 + 1; z1 = z0 + 1
    c000 = field[z0, y0, x0]; c100 = field[z0, y0, x1]; c010 = field[z0, y1, x0]; c110 = field[z0, y1, x1]
    c001 = field[z1, y0, x0]; c101 = field[z1, y0, x1]; c011 = field[z1, y1, x0]; c111 = field[z1, y1, x1]
    c00 = c000 * (1 - fx) + c100 * fx; c10 = c010 * (1 - fx) + c110 * fx
    c01 = c001 * (1 - fx) + c101 * fx; c11 = c011 * (1 - fx) + c111 * fx
    c0 = c00 * (1 - fy) + c10 * fy; c1 = c01 * (1 - fy) + c11 * fy
    return c0 * (1 - fz) + c1 * fz

def to_index(bx, by, bz, res):
    nx, ny, nz = res
    ix = (bx + R_BOX) / (2 * R_BOX) * nx - 0.5
    iy = (by + R_BOX) / (2 * R_BOX) * ny - 0.5
    iz = bz / H_BOX * nz - 0.5
    return ix, iy, iz

theta = (np.arange(TILE_W) + 0.5) / TILE_W * 2 * math.pi      # web theta = atan2(z, x)
heights = (np.arange(TILE_H) + 0.5) / TILE_H * Y_MAX            # web units above inner floor

def sample_shell(fields, res, depth_cells):
    """Sample each field on a cylinder `depth_cells` inside the glass wall."""
    nx = res[0]
    cell_w = 2 * R_BOX / nx / S                                # cell size in web units
    T, H = np.meshgrid(theta, heights)                         # [TILE_H, TILE_W]
    R = r_in(H) - depth_cells * cell_w
    wx = R * np.cos(T); wz = R * np.sin(T)
    b = w2b_np(wx, H, wz)
    ix, iy, iz = to_index(*b, res)
    return [trilinear(f, ix, iy, iz) for f in fields]

def sample_cap(fields, res, level, depth_cells):
    nx = res[0]
    cell_w = 2 * R_BOX / nx / S
    rr = (np.arange(CAP_H) + 0.5) / CAP_H
    T, RR = np.meshgrid(theta, rr)
    y = np.full_like(T, level - depth_cells * cell_w)
    R = RR * (r_in(level) - 0.5 * cell_w)
    b = w2b_np(R * np.cos(T), y, R * np.sin(T))
    ix, iy, iz = to_index(*b, res)
    return [trilinear(f, ix, iy, iz) for f in fields]

def w2b_np(x, y, z):
    return x * S, -z * S, y * S

# ───────────────────────── bake ─────────────────────────
total = N_PHASES * PHASE_FRAMES
t_bake = time.time()
scn.frame_set(1)
if '--nobake' in argv:
    r = 'skipped'
else:
  with bpy.context.temp_override(scene=scn, object=dom, active_object=dom, selected_objects=[dom]):
    r = bpy.ops.fluid.bake_all()
print(f'[bake] bake_all -> {r} in {time.time() - t_bake:.0f}s', flush=True)

# ───────────────────────── run ─────────────────────────
tiles = []
meta_frames = []
diag = []
t_start = time.time()
probe_done = False
sheet, sheet2 = [], []
SHEET_EVERY = arg('--sheet', 3 if TEST else 8, int)
for f in range(1, total + 1):
    res, g = grid_arrays(f)
    nx, ny, nz = res
    D = g['density']
    cr = g['color_r']                         # espresso
    cg = g['color_g']                         # matcha
    # premultiplied? If colour ~ density where only one species is present,
    # the grid is already concentration; otherwise multiply by density.
    if f == 1 or f % 20 == 0:
        m = D > 0.05
        pm = float(np.median((cg + cr)[m] / D[m])) if m.any() else -1
        print(f'[f{f}] maxD={D.max():.3f} maxG={cg.max():.3f} maxR={cr.max():.3f} median((r+g)/d)={pm:.3f} T[{g["temperature"].min():.2f},{g["temperature"].max():.2f}]', flush=True)
    matcha, esp = cg, cr

    # diagnostics in web coordinates: centre of mass of each species
    zz, yy, xx = np.mgrid[0:nz, 0:ny, 0:nx]
    bx = (xx + 0.5) / nx * 2 * R_BOX - R_BOX; by = (yy + 0.5) / ny * 2 * R_BOX - R_BOX; bz = (zz + 0.5) / nz * H_BOX
    for name, F in (('matcha', matcha), ('espresso', esp)):
        s = F.sum()
        if s > 1e-6:
            wx = (bx * F).sum() / s / S; wz = (-(by * F).sum() / s) / S; wy = (bz * F).sum() / s / S
            if f == 1 or f % 8 == 0:
                diag.append((f, name, round(float(wx), 3), round(float(wy), 3), round(float(wz), 3), round(float(s), 2)))
    if f % SHEET_EVERY == 0 and len(sheet) < 40:
        j = ny // 2                                   # blender y = 0  <->  web z = 0 plane
        sheet.append((cg[:, j, :].copy(), cr[:, j, :].copy(), D[:, j, :].copy()))
        j2 = int((-STREAM_XZ[1] * S + R_BOX) / (2 * R_BOX) * ny)  # plane through the stream
        sheet2.append((cg[:, j2, :].copy(), cr[:, j2, :].copy()))
    if (f - 1) % EVERY:
        continue
    lvl = level_at(f)
    shallow = sample_shell([matcha, esp], res, 0.8)
    mid = sample_shell([matcha, esp], res, 2.5)
    deep = sample_shell([D], res, 6.0)[0]
    capS = sample_cap([matcha, esp], res, lvl, 1.2)
    capD = sample_cap([D], res, lvl, 5.0)[0]
    m_w = 0.6 * shallow[0] + 0.4 * mid[0]
    e_w = 0.6 * shallow[1] + 0.4 * mid[1]
    wallT = np.stack([m_w, e_w, deep], -1)
    capT = np.stack([capS[0], capS[1], capD], -1)
    tile = np.concatenate([wallT, capT], 0)                     # rows: height (bottom up), then cap
    tiles.append(tile.astype(np.float32))
    meta_frames.append(dict(f=f, level=round(lvl, 4)))
    if f % 10 == 0:
        el = time.time() - t_start
        print(f'[bake] frame {f}/{total}  {el:.0f}s  ~{el / f * (total - f):.0f}s left', flush=True)

for d in diag:
    print('[diag]', *d)

def save_rgb(name, rgb):
    h, w, _ = rgb.shape
    im = bpy.data.images.new(name, w, h, alpha=False, float_buffer=False)
    im.colorspace_settings.name = 'Non-Color'
    px = np.ones((h, w, 4), np.float32); px[..., :3] = np.clip(rgb, 0, 1)
    im.pixels.foreach_set(px.ravel())
    im.filepath_raw = os.path.join(OUT, name); im.file_format = 'PNG'; im.save()
    print('[sheet]', os.path.join(OUT, name), w, h, flush=True)

def contact(slices, name):
    if not slices: return
    gm = max(1e-4, np.percentile(np.concatenate([s_[0].ravel() for s_ in slices]), 99.5))
    rm = max(1e-4, np.percentile(np.concatenate([s_[1].ravel() for s_ in slices]), 99.5))
    up = 4
    tiles_ = []
    for s_ in slices:
        g_ = np.clip(s_[0] / gm, 0, 1); r_ = np.clip(s_[1] / rm, 0, 1)
        img = np.ones(g_.shape + (3,), np.float32) * np.array([0.96, 0.94, 0.9])
        am = 1 - np.exp(-2.5 * g_); ae = 1 - np.exp(-2.5 * r_)
        img = img * (1 - am[..., None]) + np.array([0.52, 0.66, 0.3]) * am[..., None]
        img = img * (1 - ae[..., None]) + np.array([0.33, 0.19, 0.09]) * ae[..., None]
        img = np.kron(img, np.ones((up, up, 1)))
        img = np.pad(img, ((2, 2), (2, 2), (0, 0)), constant_values=0.2)
        tiles_.append(img)
    cols = 8
    while len(tiles_) % cols: tiles_.append(np.full_like(tiles_[0], 0.2))
    rows_ = [np.concatenate(tiles_[i:i + cols], 1) for i in range(0, len(tiles_), cols)]
    save_rgb(name, np.concatenate(rows_[::-1], 0))   # blender images are bottom-up

contact(sheet, 'sheet_mid.png')
contact(sheet2, 'sheet_stream.png')

# ───────────────────────── pack atlas ─────────────────────────
tiles = np.stack(tiles)                     # [N, rows, TILE_W, 3]
# Normalise each channel by what the eye sees once it has settled: the
# wall rows of the last 40% of each phase. Undiluted impact cores and the
# cap may clip; the resting band then decodes with full contrast.
fr = np.array([m_['f'] for m_ in meta_frames])
settled = ((fr - 1) % PHASE_FRAMES) >= 0.6 * PHASE_FRAMES
ph_m = settled & (fr <= PHASE_FRAMES)
ph_e = settled & (fr > PHASE_FRAMES)
wall = tiles[:, :TILE_H]
def p995(x):
    x = x[x > 1e-4]
    return float(np.percentile(x, 99.5)) if x.size else 1.0
cmax = np.array([
    p995(wall[ph_m, ..., 0]) if ph_m.any() else p995(wall[..., 0]),
    p995(wall[ph_e, ..., 1]) if ph_e.any() else p995(wall[..., 1]),
    p995(wall[settled, ..., 2]) if settled.any() else p995(wall[..., 2]),
]).clip(1e-4)
for k_, nm in enumerate(('matcha', 'espresso', 'deep')):
    sel = ph_m if k_ == 0 else ph_e if k_ == 1 else settled
    v_ = wall[sel, ..., k_] if sel.any() else wall[..., k_]
    v_ = v_[v_ > 1e-3]
    print(f'[norm] {nm}: cmax {cmax[k_]:.4f}  settled median/cmax {np.median(v_) / cmax[k_] if v_.size else 0:.3f}', flush=True)
enc = np.sqrt(np.clip(tiles / cmax, 0, 1))
N, rows, W, _ = enc.shape
TW = W + 2                                  # duplicated seam columns
per_row = max(1, 3870 // TW) if not TEST else 8
atlas_rows = math.ceil(N / per_row)
max_rows_per_atlas = max(1, 4096 // rows)
n_atlas = math.ceil(atlas_rows / max_rows_per_atlas)
files = []
for a in range(n_atlas):
    r0 = a * max_rows_per_atlas
    nr = min(max_rows_per_atlas, atlas_rows - r0)
    AW, AH = per_row * TW, nr * rows
    img = np.zeros((AH, AW, 4), dtype=np.float32)
    img[..., 3] = 1
    for k in range(r0 * per_row, min(N, (r0 + nr) * per_row)):
        rr_, cc_ = divmod(k - r0 * per_row, per_row)
        t = enc[k]
        t = np.concatenate([t[:, -1:], t, t[:, :1]], 1)         # wrap seam
        img[rr_ * rows:(rr_ + 1) * rows, cc_ * TW:(cc_ + 1) * TW, :3] = t
    name = f'dye_{a}.webp'
    im = bpy.data.images.new(name, AW, AH, alpha=False, float_buffer=False)
    im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(img.ravel())
    path = os.path.join(OUT, name)
    im.filepath_raw = path
    im.file_format = 'WEBP'
    try:
        im.save(filepath=path, quality=100)   # 100 = lossless: lossy WebP's YUV 4:2:0 would bleed the channels
    except TypeError:
        im.save()
    files.append(dict(file=name, w=AW, h=AH, first=r0 * per_row, count=min(N, (r0 + nr) * per_row) - r0 * per_row))
    print('[atlas]', path, AW, AH, flush=True)

meta = dict(
    res=list(GRID_RES), cellWeb=2 * R_BOX / GRID_RES[0] / S,
    phaseFrames=PHASE_FRAMES, pourFrames=POUR_FRAMES, every=EVERY, fps=24,
    tileW=W, tileWPadded=TW, wallRows=TILE_H, capRows=CAP_H, rows=rows, perRow=per_row,
    yMax=Y_MAX, cmax=[float(c) for c in cmax], encoding='sqrt', channels=['matcha', 'espresso', 'deepTotal'],
    levels=dict(a0=LEVEL_A0, a1=LEVEL_A1, b1=LEVEL_B1), stream=list(STREAM_XZ), swirl=dict(r=SWIRL_R, rev=SWIRL_REV), iceSeed=TRACK['seed'],
    params=dict(tm=arg('--tm', 0.32, float), vm=arg('--vm', 0.24, float), dm=arg('--dm', 0.4, float), sr=STREAM_R, res=RES),
    atlases=files, frames=meta_frames, alpha=ds.alpha, beta=ds.beta, vorticity=ds.vorticity,
)
with open(os.path.join(OUT, 'dye.json'), 'w') as fp:
    json.dump(meta, fp)
print(f'[done] {N} tiles in {time.time() - t_start:.0f}s', flush=True)
