import * as THREE from 'three'
import { LAYERS, fillOf, stepP, seg, easeInQuad, smooth, lerp, STREAM_XZ, POUR_IMPACT, POUR_RELEASE } from '../lib/dims'
import TRACK from './iceTrack.json'

/*
  Derived drink state, recomputed once per frame from motion.P by
  <DrinkDriver/> (mounted first, so every other useFrame sees fresh values).
  Pure function of P + options → reversible scroll.
*/
export const D = {
  P: 0,
  f: [0, 0, 0, 0, 0, 0, 0],
  milkH: 0,
  pistH: 0,
  espH: 0,
  surface: 0,
  creamH: 0,
  domeH: 0,
  cocoa: 0,
  crumble: 0,
  agitate: 0,
  ice: [],
  stream: { on: false, top: 6, bottom: 6, radius: 0.03, color: new THREE.Color('#fff'), wobble: 0 },
}

// Ice: a rigid-body track (sim/ice_bake.mjs) — the hand-dropped cubes
// tumbling into the glass, then floating, bobbing and being shoved aside by
// each pour. Positions are relative to the inner floor (web units).
export const ICE = TRACK.sizes.map((s) => ({ s }))
for (const c of ICE) D.ice.push({ pos: new THREE.Vector3(), quat: new THREE.Quaternion(), s: c.s, vis: 0 })
const qa = new THREE.Quaternion()
const qb = new THREE.Quaternion()
function poseAt(data, frames, x, k, out) {
  const a = Math.max(0, Math.min(frames - 1, Math.floor(x)))
  const b = Math.min(frames - 1, a + 1)
  const t = Math.max(0, Math.min(1, x - a))
  const ia = (a * 5 + k) * 7
  const ib = (b * 5 + k) * 7
  out.pos.set(lerp(data[ia], data[ib], t), lerp(data[ia + 1], data[ib + 1], t), lerp(data[ia + 2], data[ib + 2], t))
  qa.set(data[ia + 3], data[ia + 4], data[ia + 5], data[ia + 6])
  qb.set(data[ib + 3], data[ib + 4], data[ib + 5], data[ib + 6])
  out.quat.slerpQuaternions(qa, qb, t)
}
// Continuous pour-sim frame (1-based) for P: the same mapping the surface
// bake replay uses (simData.surfaceFrameAt).
export function pourFrameAt(P) {
  let frame = 1
  TRACK.pour.phases.forEach((ph, k) => {
    const sp = stepP(P, k + 1)
    if (sp <= 0) return
    if (sp < POUR_IMPACT) {
      frame = Math.max(frame, ph.f0 - 1 > 0 ? ph.f0 - 1 : 1)
      return
    }
    const local =
      sp < POUR_RELEASE
        ? ((sp - POUR_IMPACT) / (POUR_RELEASE - POUR_IMPACT)) * ph.pour
        : ph.pour + seg(sp, POUR_RELEASE, 1) * (ph.total - 1 - ph.pour)
    frame = ph.f0 + local
  })
  return Math.min(TRACK.pour.frames, frame)
}
// Where the matcha / espresso stream enters (a gap between floating cubes)
const PLUNGE = { 2: TRACK.pour.plunge.matcha, 3: TRACK.pour.plunge.espresso }
function plungeAt(step, frame, out) {
  const ph = TRACK.pour.phases[step - 1]
  const path = PLUNGE[step]
  const n = path.length / 2
  const x = Math.max(0, Math.min(n - 1, frame - ph.f0))
  const a = Math.floor(x)
  const b = Math.min(n - 1, a + 1)
  const t = x - a
  out[0] = lerp(path[a * 2], path[b * 2], t)
  out[1] = lerp(path[a * 2 + 1], path[b * 2 + 1], t)
  return out
}

const STREAM_COLORS = {
  1: '#f6f3ec',
  2: '#9db35a',
  3: '#3b2416',
  4: '#efe3c8',
}
// sized to deliver each layer's real volume at pour speed (sim/surface_bake.py)
const STREAM_RADIUS = { 1: 0.063, 2: 0.032, 3: 0.061, 4: 0.1 }

export function computeDrink(P, opts) {
  D.P = P
  for (let i = 0; i < 7; i++) D.f[i] = fillOf(P, i)
  // liquids are delivered at a constant rate while the stream runs
  for (const i of [1, 2, 3]) D.f[i] = seg(stepP(P, i), POUR_IMPACT, POUR_RELEASE)
  D.crumbleOn = !!opts.crumble
  if (!opts.crumble) D.f[6] = 0
  const shot = 1 + 0.18 * opts.shot
  D.milkColor = opts.milkColor
  D.sweet = opts.sweet
  D.milkH = D.f[1] * LAYERS.milk
  D.pistH = D.f[2] * LAYERS.matcha
  D.espH = D.f[3] * LAYERS.espresso * shot
  D.surface = D.milkH + D.pistH + D.espH
  D.creamH = D.f[4] * LAYERS.cream
  D.domeH = D.f[4] * LAYERS.dome
  D.cocoa = D.f[5]
  D.crumble = D.f[6]

  // Liquid is "alive" while something is being poured into it.
  let ag = 0
  for (const i of [1, 2, 3, 4]) {
    const sp = stepP(P, i)
    ag = Math.max(ag, Math.sin(Math.PI * seg(sp, 0.08, 0.95)))
  }
  D.agitate = ag

  // Ice: replay the rigid-body track
  if (P < 1) {
    const dr = TRACK.drop
    const x = seg(stepP(P, 0), 0, 0.97) * (dr.frames - 1)
    D.ice.forEach((o, k) => {
      poseAt(dr.data, dr.frames, x, k, o)
      o.vis = dr.release[k] >= 0 && x >= dr.release[k] ? 1 : 0
    })
  } else {
    const x = pourFrameAt(P) - 1
    // extra shot: the floating cubes ride up on the taller espresso layer
    const lift = LAYERS.espresso * (shot - 1) * D.f[3]
    D.ice.forEach((o, k) => {
      poseAt(TRACK.pour.data, TRACK.pour.frames, x, k, o)
      if (o.pos.y > 0.6) o.pos.y += lift
      o.vis = 1
    })
  }
  // where the stream lands
  D.streamXZ = D.streamXZ || [0, 0]
  D.streamXZ[0] = STREAM_XZ[0]
  D.streamXZ[1] = STREAM_XZ[1]
  if (stepP(P, 3) > 0) plungeAt(3, pourFrameAt(P), D.streamXZ)
  else if (stepP(P, 2) > 0) plungeAt(2, pourFrameAt(P), D.streamXZ)

  // Pour stream: whichever liquid step is active.
  const s = D.stream
  s.on = false
  for (const i of [1, 2, 3, 4]) {
    const sp = stepP(P, i)
    if (sp <= 0.02 || sp >= 0.86) continue
    const surf = i === 4 ? D.surface + D.creamH + D.domeH * 0.6 : D.surface
    const head = smooth(seg(sp, 0.02, 0.16)) // leading edge descends
    const tail = easeInQuad(seg(sp, 0.66, 0.86)) // stream lets go
    const topY = 6.5
    s.on = true
    s.bottom = lerp(topY, surf, head)
    s.top = lerp(topY, surf, tail)
    s.radius = STREAM_RADIUS[i] * (1 - 0.35 * tail)
    if (i === 1) s.color.copy(opts.milkColor)
    else s.color.set(STREAM_COLORS[i])
    s.kind = i
    s.wobble = i === 4 ? 0.7 : 0.25
    break
  }
  return D
}
