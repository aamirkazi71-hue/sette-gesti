"""
Shared by dye_bake.py and surface_bake.py: the rigid-body ice track
(src/three/iceTrack.json, written by sim/ice_bake.mjs).

The track's pour frames are the surface bake's frames (24 fps):
milk 1..160, matcha 161..310, espresso 311..460. The dye bake's frames
1..300 are surface frames 161..460.

Web space is Y-up (relative to the glass's inner floor, web units); Blender
is Z-up metres: p_b = C · p_w · S, and a rotation R_w becomes C · R_w · Cᵀ.
"""
import bpy, bmesh, json, math, os
from mathutils import Matrix, Quaternion, Vector

S = 0.055
C = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0)))
HERE = os.path.dirname(os.path.abspath(__file__))
TRACK_PATH = os.path.join(HERE, '..', 'src', 'three', 'iceTrack.json')


def load():
    with open(TRACK_PATH) as fp:
        return json.load(fp)


def pose(track, frame, k):
    """Web pose of cube k at pour frame `frame` (1-based, clamped): (pos, quat xyzw)."""
    pr = track['pour']
    f = min(max(int(round(frame)), 1), pr['frames'])
    o = ((f - 1) * 5 + k) * 7
    d = pr['data']
    return d[o:o + 3], d[o + 3:o + 7]


def blender_matrix(track, frame, k, shrink=1.0):
    pos, q = pose(track, frame, k)
    Rw = Quaternion((q[3], q[0], q[1], q[2])).to_matrix()
    Rb = C @ Rw @ C.transposed()
    s = track['sizes'][k] * S * shrink
    M = (Rb @ Matrix.Diagonal((s, s, s))).to_4x4()
    M.translation = Vector((pos[0] * S, -pos[2] * S, pos[1] * S))
    return M


def make_ice_obstacles(track, link, frames, frame_of, shrink=0.98):
    """Collision effectors with the render mesh, keyed every bake frame.
    frame_of(f) maps a bake frame to a track pour frame."""
    obs = []
    for k, m in enumerate(track['meshes']):
        bm = bmesh.new()
        vs = [bm.verts.new((m['v'][i], m['v'][i + 1], m['v'][i + 2])) for i in range(0, len(m['v']), 3)]
        bm.verts.ensure_lookup_table()
        for i in range(0, len(m['f']), 3):
            try:
                bm.faces.new((vs[m['f'][i]], vs[m['f'][i + 1]], vs[m['f'][i + 2]]))
            except ValueError:
                pass
        # mesh is in web (Y-up) local coords: rotate into Blender's frame
        bmesh.ops.transform(bm, matrix=C.to_4x4(), verts=bm.verts)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new(f'Ice{k}')
        bm.to_mesh(me)
        bm.free()
        ob = link(bpy.data.objects.new(f'Ice{k}', me))
        ob.rotation_mode = 'QUATERNION'
        eff = ob.modifiers.new('Fluid', 'FLUID')
        eff.fluid_type = 'EFFECTOR'
        eff.effector_settings.effector_type = 'COLLISION'
        eff.effector_settings.subframes = 1
        try:
            eff.effector_settings.surface_distance = 0.0
        except Exception:
            pass
        prev = None
        for f in frames:
            # local verts are C·v_web, so world = (C R_w Cᵀ)·s·(C v) + C p
            M = blender_matrix(track, frame_of(f), k, shrink)
            loc, rot, sc = M.decompose()
            if prev is not None and prev.dot(rot) < 0:
                rot = -rot  # keep quaternions continuous for interpolation
            prev = rot
            ob.location = loc
            ob.rotation_quaternion = rot
            ob.scale = sc
            ob.keyframe_insert('location', frame=f)
            ob.keyframe_insert('rotation_quaternion', frame=f)
            if f == frames[0]:
                ob.keyframe_insert('scale', frame=f)
        obs.append(ob)
    return obs


def plunge(track, phase, i):
    """Dye entry point (web x, z) for pour-frame index i of 'matcha'/'espresso'."""
    p = track['pour']['plunge'][phase]
    n = len(p) // 2
    i = min(max(int(i), 0), n - 1)
    return p[2 * i], p[2 * i + 1]


def _box_sdf(track, k, lx, ly, lz):
    a = track['sizes'][k]
    r = 0.14 * a
    tap = 1 + 0.085 * (ly / a)
    hx, hy, hz = 0.5 * a * tap - r, 0.5 * a - r, 0.5 * a * tap - r
    qx, qy, qz = abs(lx) - hx, abs(ly) - hy, abs(lz) - hz
    out = math.sqrt(max(qx, 0) ** 2 + max(qy, 0) ** 2 + max(qz, 0) ** 2)
    return out + min(max(qx, qy, qz), 0) - r


def inside_ice(track, frame, px, py, pz, pad):
    """Is the web point within `pad` of any cube at pour frame `frame`?"""
    for k in range(5):
        pos, q = pose(track, frame, k)
        Rw = Quaternion((q[3], q[0], q[1], q[2])).to_matrix()
        l = Rw.transposed() @ Vector((px - pos[0], py - pos[1], pz - pos[2]))
        if _box_sdf(track, k, l.x, l.y, l.z) < pad:
            return True
    return False


def level(track, frame):
    """Web liquid level (web units) at pour frame `frame`: constant-rate fill."""
    return sum(p['dh'] * min(1.0, max(0.0, (frame - p['f0']) / p['pour'])) for p in track['pour']['phases'])


def column_mask(track, frame, X, Z, ys, pad=0.015):
    """Boolean mask of heightfield columns (web X, Z arrays) that a cube
    occupies at any of the heights `ys` (web) at pour frame `frame`."""
    import numpy as np
    m = np.zeros(X.shape, bool)
    for k in range(5):
        pos, q = pose(track, frame, k)
        R = np.array(Quaternion((q[3], q[0], q[1], q[2])).to_matrix())
        a = track['sizes'][k]
        r = 0.14 * a
        for y in ys:
            d = np.stack([X - pos[0], np.full(X.shape, y - pos[1]), Z - pos[2]], -1)
            l = d @ R  # = Rᵀ·d per column
            tap = 1 + 0.085 * (l[..., 1] / a)
            qx = np.abs(l[..., 0]) - (0.5 * a * tap - r)
            qy = np.abs(l[..., 1]) - (0.5 * a - r)
            qz = np.abs(l[..., 2]) - (0.5 * a * tap - r)
            out = np.sqrt(np.maximum(qx, 0) ** 2 + np.maximum(qy, 0) ** 2 + np.maximum(qz, 0) ** 2)
            sd = out + np.minimum(np.maximum(np.maximum(qx, qy), qz), 0) - r
            m |= sd < pad
    return m
