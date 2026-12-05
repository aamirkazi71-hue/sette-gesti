/*
  Sette Gesti — rigid-body ice simulation (offline, deterministic).

  Run:  node sim/ice_bake.mjs [--seed N] [--tries 12] [--out src/three/iceTrack.json]

  Five tray-frozen cubes (the exact render shape, src/three/iceShape.js) are
  dropped by hand into the empty glass, then the glass is filled exactly as
  the surface bake fills it: milk, matcha, espresso. One track drives
  everything: the web scene (drinkState.js), the ice "ghosts" in the liquid
  shader, and the moving collision obstacles of both Mantaflow bakes
  (sim/dye_bake.py, sim/surface_bake.py).

  Physics, in SI units (1 web unit = 0.055 m):
  - Rigid bodies: mass from the mesh volume at 917 kg/m³ (ice); a cube's
    inertia tensor is isotropic, so there is no gyroscopic term.
  - Contacts: each cube is represented by the vertices of its render mesh
    (low-res). Every vertex is tested against the glass floor, the tapered
    glass wall and every other cube's rounded, tapered box SDF. Contacts are
    stiff spring-dampers (restitution ≈ 0.35) with a tangential spring per
    vertex-target pair for proper static/kinetic Coulomb friction: dry,
    freezer-cold ice grips glass a little; wet ice is very slippery.
  - Liquid: 64 interior samples per cube give the submerged volume and
    where it is, so buoyancy produces the right torque (cubes turn to float
    stably). Layered density: milk/matcha 1030, espresso 1000 kg/m³. Linear
    + quadratic drag on each sample against the liquid's own velocity.
  - The pour: the falling stream's momentum flux (ρ·q·v) pushes down on
    whatever it hits; where it plunges into the liquid it drives an outward
    surface current that shoves floating ice aside.
  - Level: the same linear fill per surface-sim frame as the web and the
    bakes (stream meets the surface → stream lets go).

  The emitter guard of the dye bake (no dye source inside ice) is checked
  against the whole track; seeds are tried until it passes.
*/
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { iceGeometry, ICE_SEED } from '../src/three/iceShape.js'
import { rng } from '../src/lib/textures.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const argv = process.argv.slice(2)
const arg = (n, d) => (argv.includes(n) ? Number(argv[argv.indexOf(n) + 1]) : d)
const OUT = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : path.join(here, '../src/three/iceTrack.json')

// ── scene (web units, relative to the glass's inner floor) ───────────────
const S = 0.055
const GLASS = { H: 2.2, rB: 0.6, rT: 0.68, wall: 0.042, base: 0.24 }
const IN_H = GLASS.H - GLASS.base
const IN_RB = GLASS.rB - GLASS.wall
const IN_RT = GLASS.rT - GLASS.wall
const rIn = (yw) => IN_RB + (IN_RT - IN_RB) * (yw / IN_H)
const LAYERS = { milk: 0.98, matcha: 0.12, espresso: 0.38 }
const SIZES = [0.4, 0.41, 0.39, 0.4, 0.37] // matches drinkState ICE[].s
const STREAM_XZ = [0.0, -0.26]
const SWIRL = { r: 0.12, rev: 1.5 }
const DYE_SR = 0.05 // dye emitter radius (web) used by the bake
const DYE_DEPTH = { matcha: 0.4, espresso: 0.25 }

// Phases exactly as the surface bake (24 fps)
const FPS = 24
const PHASES = [
  { name: 'milk', dh: LAYERS.milk, pour: 110, total: 160, v: 1.0, swirl: false },
  { name: 'matcha', dh: LAYERS.matcha, pour: 62, total: 150, v: 0.9, swirl: true },
  { name: 'espresso', dh: LAYERS.espresso, pour: 62, total: 150, v: 0.8, swirl: false },
]
{
  let f0 = 1
  let lvl = 0
  for (const ph of PHASES) {
    ph.f0 = f0
    f0 += ph.total
    ph.l0 = lvl
    lvl += ph.dh
    const area = Math.PI * (rIn(ph.l0 + ph.dh / 2) * S) ** 2
    ph.q = (area * ph.dh * S) / (ph.pour / FPS) // m³/s
  }
}
const POUR_FRAMES = PHASES.at(-1).f0 + PHASES.at(-1).total - 1
const levelAt = (f) => {
  // web units; f = continuous surface-sim frame (1-based)
  let l = 0
  for (const ph of PHASES) l += ph.dh * Math.min(1, Math.max(0, (f - ph.f0) / ph.pour))
  return l
}
const phaseAt = (f) => PHASES.find((ph) => f >= ph.f0 && f < ph.f0 + ph.pour)
const streamAt = (ph, f) => {
  if (!ph.swirl) return STREAM_XZ
  const t = Math.min(1, Math.max(0, (f - ph.f0) / ph.pour))
  const a = 2 * Math.PI * SWIRL.rev * t
  return [STREAM_XZ[0] + SWIRL.r * Math.cos(a), STREAM_XZ[1] + SWIRL.r * Math.sin(a)]
}

// ── physical constants (SI) ──────────────────────────────────────────────
const G = 9.81
const RHO_ICE = 917
const RHO_MILK = 1030
const RHO_ESP = 1000
const KN = 5e3 // N/m per contact vertex
const CN = 0.25 // N·s/m
const KT = 2.5e3
const CT = 0.12
const MU_DRY = 0.22
const MU_WET = 0.05
const MU_ICE = 0.08
const DT = 2.5e-4
const T_DROP = 2.2 // s of the drop gesture
const DROP_FPS = 60

// ── bodies ───────────────────────────────────────────────────────────────
function meshVolume(g) {
  const p = g.attributes.position.array
  const ix = g.index.array
  let V = 0
  const c = [0, 0, 0]
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, d = ix[t + 2] * 3
    const v =
      (p[a] * (p[b + 1] * p[d + 2] - p[b + 2] * p[d + 1]) -
        p[a + 1] * (p[b] * p[d + 2] - p[b + 2] * p[d]) +
        p[a + 2] * (p[b] * p[d + 1] - p[b + 1] * p[d])) / 6
    V += v
    for (let k = 0; k < 3; k++) c[k] += v * (p[a + k] + p[b + k] + p[d + k]) / 4
  }
  return { V: Math.abs(V), c: c.map((x) => x / V) }
}

function makeBodies() {
  return SIZES.map((s, i) => {
    const seed = ICE_SEED(i)
    const hi = iceGeometry(seed, 14)
    const { V, c } = meshVolume(hi) // unit-geometry volume and centroid
    const lo = iceGeometry(seed, 4)
    const a = s * S
    const pts = []
    const lp = lo.attributes.position.array
    for (let k = 0; k < lp.length; k += 3) pts.push((lp[k] - c[0]) * a, (lp[k + 1] - c[1]) * a, (lp[k + 2] - c[2]) * a)
    // interior samples (4³) on the box, centroid-relative
    const smp = []
    for (let x = 0; x < 4; x++)
      for (let y = 0; y < 4; y++)
        for (let z = 0; z < 4; z++) smp.push(((x + 0.5) / 4 - 0.5) * a * 0.92 - c[0] * a, ((y + 0.5) / 4 - 0.5) * a * 0.92 - c[1] * a, ((z + 0.5) / 4 - 0.5) * a * 0.92 - c[2] * a)
    const vol = V * a * a * a
    const m = RHO_ICE * vol
    const taper = rng(seed)() * 0.03 + 0.07 // same first draw as iceShape
    return {
      i, s, a, c, vol, m,
      I: (m * a * a) / 6,
      pts: new Float64Array(pts),
      np: pts.length / 3,
      smp: new Float64Array(smp),
      ns: smp.length / 3,
      wS: vol / (smp.length / 3),
      bound: a * 0.95,
      taper,
      x: [0, 0, 0], v: [0, 0, 0], q: [0, 0, 0, 1], w: [0, 0, 0],
      F: [0, 0, 0], T: [0, 0, 0],
      on: false, t0: 0,
      // tangential spring per (vertex, target): floor, wall, cube 0..4
      tan: new Float64Array((pts.length / 3) * 7 * 3),
      lo,
    }
  })
}

// quaternion helpers (x, y, z, w)
function rotOf(q, R) {
  const [x, y, z, w] = q
  R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y - z * w); R[2] = 2 * (x * z + y * w)
  R[3] = 2 * (x * y + z * w); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z - x * w)
  R[6] = 2 * (x * z - y * w); R[7] = 2 * (y * z + x * w); R[8] = 1 - 2 * (x * x + y * y)
  return R
}
function randQuat(r) {
  const u1 = r(), u2 = r(), u3 = r()
  const s1 = Math.sqrt(1 - u1), s2 = Math.sqrt(u1)
  return [s1 * Math.sin(2 * Math.PI * u2), s1 * Math.cos(2 * Math.PI * u2), s2 * Math.sin(2 * Math.PI * u3), s2 * Math.cos(2 * Math.PI * u3)]
}

// rounded, tapered box SDF in a cube's mesh frame (unit geometry × a)
function boxSdf(b, lx, ly, lz, out) {
  const a = b.a
  const r = 0.14 * a
  const sTap = 1 + b.taper * (ly / a)
  const hx = 0.5 * a * sTap - r, hy = 0.5 * a - r, hz = 0.5 * a * sTap - r
  const qx = Math.abs(lx) - hx, qy = Math.abs(ly) - hy, qz = Math.abs(lz) - hz
  const mx = Math.max(qx, 0), my = Math.max(qy, 0), mz = Math.max(qz, 0)
  const lo = Math.hypot(mx, my, mz)
  const inside = Math.min(Math.max(qx, qy, qz), 0)
  if (lo > 1e-12) {
    out[0] = (Math.sign(lx) * mx) / lo; out[1] = (Math.sign(ly) * my) / lo; out[2] = (Math.sign(lz) * mz) / lo
  } else if (qx >= qy && qx >= qz) { out[0] = Math.sign(lx) || 1; out[1] = 0; out[2] = 0 }
  else if (qy >= qz) { out[0] = 0; out[1] = Math.sign(ly) || 1; out[2] = 0 }
  else { out[0] = 0; out[1] = 0; out[2] = Math.sign(lz) || 1 }
  return lo + inside - r
}

function simulate(seed) {
  const r = rng(seed)
  const B = makeBodies()
  // the hand drops them one by one over the glass
  B.forEach((b, k) => {
    const ang = r() * Math.PI * 2
    const rad = r() * 0.16
    b.x = [(Math.cos(ang) * rad - 0.03) * S, (IN_H + 0.3 + r() * 0.25) * S, (Math.sin(ang) * rad + 0.05) * S]
    b.v = [(r() - 0.5) * 0.12, -0.25 - r() * 0.2, (r() - 0.5) * 0.12]
    b.q = randQuat(r)
    b.w = [(r() - 0.5) * 18, (r() - 0.5) * 18, (r() - 0.5) * 18]
    b.t0 = 0.05 + k * 0.27 + r() * 0.06
  })

  const R = B.map(() => new Float64Array(9))
  const nrm = [0, 0, 0]
  const dropOut = []
  const pourOut = []
  const vsub = []
  let pourFrameNext = 1
  let dropFrameNext = 0
  const tEnd = T_DROP + (POUR_FRAMES - 1) / FPS
  let t = 0
  let vsubNow = 0

  const contact = (b, k, tgt, n0, n1, n2, d, rvx, rvy, rvz, rx, ry, rz, mu, o, orx, ory, orz) => {
    // returns nothing; applies force to b (and -force to o at its arm)
    const vn = rvx * n0 + rvy * n1 + rvz * n2
    let Fn = KN * d - CN * vn
    if (Fn < 0) Fn = 0
    const ti = (k * 7 + tgt) * 3
    const tan = b.tan
    // tangential relative velocity and spring
    const vtx = rvx - vn * n0, vty = rvy - vn * n1, vtz = rvz - vn * n2
    let dx = tan[ti] + vtx * DT, dy = tan[ti + 1] + vty * DT, dz = tan[ti + 2] + vtz * DT
    const dn = dx * n0 + dy * n1 + dz * n2
    dx -= dn * n0; dy -= dn * n1; dz -= dn * n2
    let fx = -KT * dx - CT * vtx, fy = -KT * dy - CT * vty, fz = -KT * dz - CT * vtz
    const fl = Math.hypot(fx, fy, fz)
    const lim = mu * Fn
    if (fl > lim) {
      const sc = lim / fl
      fx *= sc; fy *= sc; fz *= sc
      dx = -(fx + CT * vtx) / KT; dy = -(fy + CT * vty) / KT; dz = -(fz + CT * vtz) / KT
    }
    tan[ti] = dx; tan[ti + 1] = dy; tan[ti + 2] = dz
    const Fx = Fn * n0 + fx, Fy = Fn * n1 + fy, Fz = Fn * n2 + fz
    b.F[0] += Fx; b.F[1] += Fy; b.F[2] += Fz
    b.T[0] += ry * Fz - rz * Fy; b.T[1] += rz * Fx - rx * Fz; b.T[2] += rx * Fy - ry * Fx
    if (o) {
      o.F[0] -= Fx; o.F[1] -= Fy; o.F[2] -= Fz
      o.T[0] -= ory * Fz - orz * Fy; o.T[1] -= orz * Fx - orx * Fz; o.T[2] -= orx * Fy - ory * Fx
    }
  }

  const inContact = B.map((b) => new Uint8Array(b.np * 7))

  while (t <= tEnd + 1e-9) {
    const pf = t < T_DROP ? 0 : 1 + (t - T_DROP) * FPS // surface frame
    const Lw = pf > 0 ? levelAt(pf) : 0
    const L = Lw * S
    const espTop = (LAYERS.milk + LAYERS.matcha) * S
    const ph = pf > 0 ? phaseAt(pf) : null
    const st = ph ? streamAt(ph, pf) : null

    for (const b of B) {
      if (!b.on && t >= b.t0) b.on = true
      b.F[0] = 0; b.F[1] = b.on ? -b.m * G : 0; b.F[2] = 0
      b.T[0] = b.T[1] = b.T[2] = 0
    }
    B.forEach((b, i) => rotOf(b.q, R[i]))
    for (let i = 0; i < 5; i++) inContact[i].fill(0)

    // contacts
    let streamHit = null
    let streamHitY = -1
    for (let i = 0; i < 5; i++) {
      const b = B[i]
      if (!b.on) continue
      const Ri = R[i]
      for (let k = 0; k < b.np; k++) {
        const px = b.pts[k * 3], py = b.pts[k * 3 + 1], pz = b.pts[k * 3 + 2]
        const rx = Ri[0] * px + Ri[1] * py + Ri[2] * pz
        const ry = Ri[3] * px + Ri[4] * py + Ri[5] * pz
        const rz = Ri[6] * px + Ri[7] * py + Ri[8] * pz
        const X = b.x[0] + rx, Y = b.x[1] + ry, Z = b.x[2] + rz
        const vx = b.v[0] + b.w[1] * rz - b.w[2] * ry
        const vy = b.v[1] + b.w[2] * rx - b.w[0] * rz
        const vz = b.v[2] + b.w[0] * ry - b.w[1] * rx
        const wet = Y < L
        // floor
        if (Y < 0) {
          contact(b, k, 0, 0, 1, 0, -Y, vx, vy, vz, rx, ry, rz, wet ? MU_WET : MU_DRY)
          inContact[i][k * 7] = 1
        }
        // tapered wall
        if (Y < IN_H * S) {
          const rho = Math.hypot(X, Z)
          const rin = rIn(Y / S) * S
          if (rho > rin) {
            contact(b, k, 1, -X / rho, 0, -Z / rho, rho - rin, vx, vy, vz, rx, ry, rz, wet ? MU_WET : MU_DRY)
            inContact[i][k * 7 + 1] = 1
          }
        }
        // other cubes
        for (let j = 0; j < 5; j++) {
          if (j === i) continue
          const o = B[j]
          if (!o.on) continue
          const dx = X - o.x[0], dy = Y - o.x[1], dz = Z - o.x[2]
          if (dx * dx + dy * dy + dz * dz > o.bound * o.bound) continue
          const Rj = R[j]
          // into o's mesh frame (centroid-relative → mesh origin)
          const lx = Rj[0] * dx + Rj[3] * dy + Rj[6] * dz + o.c[0] * o.a
          const ly = Rj[1] * dx + Rj[4] * dy + Rj[7] * dz + o.c[1] * o.a
          const lz = Rj[2] * dx + Rj[5] * dy + Rj[8] * dz + o.c[2] * o.a
          const sd = boxSdf(o, lx, ly, lz, nrm)
          if (sd >= 0) continue
          const n0 = Rj[0] * nrm[0] + Rj[1] * nrm[1] + Rj[2] * nrm[2]
          const n1 = Rj[3] * nrm[0] + Rj[4] * nrm[1] + Rj[5] * nrm[2]
          const n2 = Rj[6] * nrm[0] + Rj[7] * nrm[1] + Rj[8] * nrm[2]
          const ovx = o.v[0] + o.w[1] * dz - o.w[2] * dy
          const ovy = o.v[1] + o.w[2] * dx - o.w[0] * dz
          const ovz = o.v[2] + o.w[0] * dy - o.w[1] * dx
          contact(b, k, 2 + j, n0, n1, n2, -sd, vx - ovx, vy - ovy, vz - ovz, rx, ry, rz, MU_ICE, o, dx, dy, dz)
          inContact[i][k * 7 + 2 + j] = 1
        }
        // the falling stream: find the highest ice vertex under it
        if (st) {
          const sr = Math.max(0.03, Math.sqrt(ph.q / (Math.PI * ph.v)) / S) * 1.6
          if (Math.hypot(X / S - st[0], Z / S - st[1]) < sr && Y > streamHitY - 1e-9 && Y > L - 0.004) {
            streamHitY = Y
            streamHit = [i, rx, ry, rz]
          }
        }
      }
      // release tangential springs that lost contact
      const ic = inContact[i]
      for (let q = 0; q < ic.length; q++) if (!ic[q]) { b.tan[q * 3] = 0; b.tan[q * 3 + 1] = 0; b.tan[q * 3 + 2] = 0 }
    }
    // stream momentum on the ice it lands on
    if (streamHit) {
      const [i, rx, ry, rz] = streamHit
      const b = B[i]
      const Fy = -RHO_MILK * ph.q * ph.v
      b.F[1] += Fy
      b.T[0] += -rz * Fy; b.T[2] += rx * Fy
    }

    // liquid: buoyancy + drag on interior samples
    vsubNow = 0
    if (L > 0) {
      const cellH = 0.23 * 0.25 // ≈ sample spacing in a 0.4-unit cube (web) → m below
      for (let i = 0; i < 5; i++) {
        const b = B[i]
        if (!b.on) continue
        const Ri = R[i]
        for (let k = 0; k < b.ns; k++) {
          const px = b.smp[k * 3], py = b.smp[k * 3 + 1], pz = b.smp[k * 3 + 2]
          const rx = Ri[0] * px + Ri[1] * py + Ri[2] * pz
          const ry = Ri[3] * px + Ri[4] * py + Ri[5] * pz
          const rz = Ri[6] * px + Ri[7] * py + Ri[8] * pz
          const Y = b.x[1] + ry
          const h = (b.a * 0.92) / 4
          const fr = Math.min(1, Math.max(0, (L - Y) / h + 0.5))
          if (fr <= 0) continue
          void cellH
          const X = b.x[0] + rx, Z = b.x[2] + rz
          const rho = Y > espTop ? RHO_ESP : RHO_MILK
          const w = b.wS * fr
          vsubNow += w
          let Fx = 0, Fy = rho * G * w, Fz = 0
          // liquid velocity: outward surface current around the plunging stream
          let ux = 0, uz = 0
          if (st) {
            // the jet spreads outward along the surface (whether it plunges
            // straight in or runs off a cube first): ~stream speed × entrainment
            const ex = X / S - st[0], ez = Z / S - st[1]
            const d = Math.hypot(ex, ez) + 1e-6
            const depth = (L - Y) / S
            const U = 0.16 * ph.v * Math.sqrt(ph.q / PHASES[0].q) * Math.exp(-((d / 0.45) ** 2)) * Math.exp(-depth / 0.2)
            ux = (ex / d) * U; uz = (ez / d) * U
          }
          const vx = b.v[0] + b.w[1] * rz - b.w[2] * ry - ux
          const vy = b.v[1] + b.w[2] * rx - b.w[0] * rz
          const vz = b.v[2] + b.w[0] * ry - b.w[1] * rx - uz
          const sp = Math.hypot(vx, vy, vz)
          const c = (0.15 + 0.25 * sp) / b.ns * fr // linear + quadratic drag
          Fx -= c * vx; Fy -= c * vy; Fz -= c * vz
          b.F[0] += Fx; b.F[1] += Fy; b.F[2] += Fz
          b.T[0] += ry * Fz - rz * Fy; b.T[1] += rz * Fx - rx * Fz; b.T[2] += rx * Fy - ry * Fx
        }
      }
    }

    // integrate (semi-implicit Euler; isotropic inertia)
    for (const b of B) {
      if (!b.on) continue
      for (let k = 0; k < 3; k++) {
        b.v[k] += (b.F[k] / b.m) * DT
        b.w[k] += (b.T[k] / b.I) * DT
      }
      // a whisper of air / rolling resistance so nothing spins forever
      const ad = Math.exp(-0.15 * DT)
      for (let k = 0; k < 3; k++) b.w[k] *= ad
      for (let k = 0; k < 3; k++) b.x[k] += b.v[k] * DT
      const [qx, qy, qz, qw] = b.q
      const [wx, wy, wz] = b.w
      const h = 0.5 * DT
      const nq = [qx + h * (wx * qw + wy * qz - wz * qy), qy + h * (wy * qw + wz * qx - wx * qz), qz + h * (wz * qw + wx * qy - wy * qx), qw + h * (-wx * qx - wy * qy - wz * qz)]
      const ql = Math.hypot(...nq)
      b.q = nq.map((x) => x / ql)
    }

    // record
    const snap = () =>
      B.map((b) => {
        const Rm = rotOf(b.q, new Float64Array(9))
        const ca = [b.c[0] * b.a, b.c[1] * b.a, b.c[2] * b.a]
        // mesh origin = centroid − R·c
        const ox = b.x[0] - (Rm[0] * ca[0] + Rm[1] * ca[1] + Rm[2] * ca[2])
        const oy = b.x[1] - (Rm[3] * ca[0] + Rm[4] * ca[1] + Rm[5] * ca[2])
        const oz = b.x[2] - (Rm[6] * ca[0] + Rm[7] * ca[1] + Rm[8] * ca[2])
        return [ox / S, oy / S, oz / S, ...b.q, b.on ? 1 : 0]
      })
    if (t < T_DROP && t >= dropFrameNext / DROP_FPS - 1e-9) {
      dropOut.push(snap())
      dropFrameNext++
    }
    if (pf >= pourFrameNext - 1e-9) {
      pourOut.push(snap())
      vsub.push(vsubNow / S ** 3)
      pourFrameNext++
    }
    t += DT
  }
  return { B, dropOut, pourOut, vsub }
}

// ── plunge path: where each dye stream actually enters the liquid ───────
// A stream that lands on floating ice runs off it and enters the liquid
// beside it. For every pour frame the dye bake's emitter column (radius,
// depth) is placed at the clear point nearest to where the stream is aimed,
// and that path is exported for the bake. Overlap = 0 by construction; the
// guard reports how far the plunge had to move from the aim.
function columnClear(poses, B, lvl, x, z, depth, rad) {
  const nrm = [0, 0, 0]
  if (Math.hypot(x, z) > rIn(lvl - depth) - rad - 0.02) return false
  for (let s = 0; s <= 6; s++) {
    const y = lvl - (depth * s) / 6
    for (let a = 0; a <= 8; a++) {
      const px = a === 8 ? x : x + rad * Math.cos((a / 8) * 2 * Math.PI)
      const pz = a === 8 ? z : z + rad * Math.sin((a / 8) * 2 * Math.PI)
      for (let i = 0; i < 5; i++) {
        const [ox, oy, oz, qx, qy, qz, qw] = poses[i]
        const R = rotOf([qx, qy, qz, qw], new Float64Array(9))
        const dx = (px - ox) * S, dy = (y - oy) * S, dz = (pz - oz) * S
        const lx = R[0] * dx + R[3] * dy + R[6] * dz + B[i].c[0] * B[i].a
        const ly = R[1] * dx + R[4] * dy + R[7] * dz + B[i].c[1] * B[i].a
        const lz = R[2] * dx + R[5] * dy + R[8] * dz + B[i].c[2] * B[i].a
        if (boxSdf(B[i], lx, ly, lz, nrm) < 0.012 * S) return false
      }
    }
  }
  return true
}
function plungePath(pourOut, B, ph, depth, rad) {
  // candidates: every clear column within reach of the aim, per frame
  const C = []
  for (let f = ph.f0; f < ph.f0 + ph.pour; f++) {
    const poses = pourOut[f - 1]
    const lvl = levelAt(f)
    const aim = streamAt(ph, f)
    const cs = []
    for (let rr = 0; rr <= 0.5 + 1e-9; rr += 0.035) {
      const na = rr === 0 ? 1 : Math.max(8, Math.round((2 * Math.PI * rr) / 0.035))
      for (let a = 0; a < na; a++) {
        const x = aim[0] + rr * Math.cos((a / na) * 2 * Math.PI)
        const z = aim[1] + rr * Math.sin((a / na) * 2 * Math.PI)
        if (columnClear(poses, B, lvl, x, z, depth, rad)) cs.push([x, z, rr])
      }
    }
    if (!cs.length) cs.push([aim[0], aim[1], 9]) // unplaceable (counted)
    C.push(cs)
  }
  // Viterbi: stay near the aim, move like a hand (≤ ~4 cm/s), never teleport
  const STEP = 0.03
  const node = (c) => (c[2] >= 9 ? 1e4 : 4 * c[2] * c[2])
  let cost = C[0].map(node)
  const back = [C[0].map(() => -1)]
  for (let k = 1; k < C.length; k++) {
    const prev = C[k - 1]
    const nc = []
    const nb = []
    for (const c of C[k]) {
      let best = Infinity
      let bi = 0
      for (let q = 0; q < prev.length; q++) {
        const d = Math.hypot(c[0] - prev[q][0], c[1] - prev[q][1])
        const tr = d <= STEP ? d : 2 + 40 * (d - STEP)
        const v = cost[q] + tr
        if (v < best) { best = v; bi = q }
      }
      nc.push(best + node(c))
      nb.push(bi)
    }
    cost = nc
    back.push(nb)
  }
  let bi = cost.indexOf(Math.min(...cost))
  const path = new Array(C.length)
  for (let k = C.length - 1; k >= 0; k--) {
    path[k] = C[k][bi]
    bi = back[k][bi]
  }
  let maxOff = 0, maxStep = 0, fails = 0
  path.forEach((c, k) => {
    if (c[2] >= 9) fails++
    else maxOff = Math.max(maxOff, c[2])
    if (k) maxStep = Math.max(maxStep, Math.hypot(c[0] - path[k - 1][0], c[1] - path[k - 1][1]))
  })
  return { path: path.map((c) => [c[0], c[1]]), maxOff, maxStep, fails }
}
function guard(pourOut, B) {
  const [, mat, esp] = PHASES
  const m = plungePath(pourOut, B, mat, DYE_DEPTH.matcha, DYE_SR)
  const e = plungePath(pourOut, B, esp, DYE_DEPTH.espresso, DYE_SR * 0.9)
  return {
    bad: m.fails + e.fails,
    off: Math.max(m.maxOff, e.maxOff) + 4 * Math.max(0, Math.max(m.maxStep, e.maxStep) - 0.03),
    plunge: { matcha: m.path, espresso: e.path },
    offs: [m.maxOff, e.maxOff],
    steps: [m.maxStep, e.maxStep],
  }
}

// ── run ─────────────────────────────────────────────────────────────────
const seed0 = arg('--seed', 1)
const tries = arg('--tries', 12)
let best = null
for (let s = seed0; s < seed0 + tries; s++) {
  const t0 = Date.now()
  const res = simulate(s)
  const gd = guard(res.pourOut, res.B)
  const bad = gd.bad
  const fin = res.pourOut.at(-1)
  const tops = fin.map((p) => p[1].toFixed(2)).join(' ')
  const speed = res.B.map((b) => Math.hypot(...b.v).toFixed(3)).join(' ')
  console.log(`[seed ${s}] unplaceable frames ${bad}  plunge offset/step matcha ${gd.offs[0].toFixed(2)}/${gd.steps[0].toFixed(3)} espresso ${gd.offs[1].toFixed(2)}/${gd.steps[1].toFixed(3)}  final y ${tops}  |v| ${speed}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`)
  const score = bad * 10 + gd.off
  if (!best || score < best.score) best = { ...res, bad, seed: s, score, plunge: gd.plunge, offs: gd.offs }
  if (bad === 0 && gd.off < 0.16) break
}

const r4 = (x) => Math.round(x * 1e4) / 1e4
const flat = (frames) => frames.flatMap((f) => f.flatMap((c) => c.slice(0, 7).map(r4)))
const release = best.B.map((_, i) => best.dropOut.findIndex((f) => f[i][7] === 1))
const meshes = best.B.map((b) => ({
  v: Array.from(b.lo.attributes.position.array, r4),
  f: Array.from(b.lo.index.array),
}))
const out = {
  note: 'generated by sim/ice_bake.mjs — do not edit',
  seed: best.seed,
  unplaceableFrames: best.bad,
  sizes: SIZES,
  drop: { fps: DROP_FPS, seconds: T_DROP, frames: best.dropOut.length, release, data: flat(best.dropOut) },
  pour: {
    fps: FPS,
    frames: best.pourOut.length,
    phases: PHASES.map(({ name, f0, pour, total, dh }) => ({ name, f0, pour, total, dh })),
    data: flat(best.pourOut),
    vsub: best.vsub.map(r4),
    // where each dye stream enters the liquid (web x, z per pour frame)
    plunge: { matcha: best.plunge.matcha.flat().map(r4), espresso: best.plunge.espresso.flat().map(r4) },
    plungeMaxOffset: best.offs.map(r4),
  },
  meshes,
}
fs.writeFileSync(OUT, JSON.stringify(out))
console.log(`[done] seed ${best.seed}, unplaceable ${best.bad}, plunge offsets ${best.offs.map((x) => x.toFixed(2))}, drop ${best.dropOut.length} frames, pour ${best.pourOut.length} frames -> ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`)
console.log(`[vsub] web³ at end of milk ${best.vsub[159]?.toFixed(4)}, matcha ${best.vsub[309]?.toFixed(4)}, espresso ${best.vsub.at(-1)?.toFixed(4)}`)
