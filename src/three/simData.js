import * as THREE from 'three'
import { useLoader } from '@react-three/fiber'
import { stepP, seg, POUR_IMPACT, POUR_RELEASE } from '../lib/dims'

/*
  Baked Mantaflow dye simulation (sim/dye_bake.py).

  dye.json describes RGB atlases of per-frame tiles. Each tile holds a
  cylindrical shell just inside the glass (theta × height) followed by a
  polar slice under the surface (theta × radius):
    R = matcha, G = espresso, B = total dye deeper in (sqrt-encoded).

  Sim frames 1..phaseFrames are the matcha pour, the next phaseFrames the
  espresso pour. Frame 1 of each phase is the moment its stream meets the
  milk; the stream is on for pourFrames, the rest is the liquid settling.
*/
export const SIM_URL = `${import.meta.env.BASE_URL}sim/dye/`

export function useDyeSim() {
  const json = useLoader(THREE.FileLoader, `${SIM_URL}dye.json`)
  const meta = typeof json === 'string' ? JSON.parse(json) : json
  const tex = useLoader(
    THREE.TextureLoader,
    meta.atlases.map((a) => SIM_URL + a.file)
  )
  for (const t of tex) {
    if (t.userData.simReady) continue
    t.colorSpace = THREE.NoColorSpace
    t.generateMipmaps = false // mips would bleed between tiles
    t.minFilter = THREE.LinearFilter
    t.magFilter = THREE.LinearFilter
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping
    t.flipY = true // Blender writes rows bottom-up: v = 0 is tile row 0
    t.needsUpdate = true
    t.userData.simReady = true
  }
  return { meta, tex }
}

// Scroll → sim time. The web stream meets the surface at local progress
// 0.16 and lets go by 0.84; the remaining frames (settling) play out as the
// scroll eases onto the stop.
const IMPACT = POUR_IMPACT
const RELEASE = POUR_RELEASE
function phaseFrame(sp, meta) {
  if (sp < IMPACT) return 0
  if (sp < RELEASE) return 1 + ((sp - IMPACT) / (RELEASE - IMPACT)) * (meta.pourFrames - 1)
  return meta.pourFrames + seg(sp, RELEASE, 1) * (meta.phaseFrames - meta.pourFrames)
}

// Returns a continuous sim frame (1-based) or 0 when no dye exists yet.
export function simFrameAt(P, meta) {
  const f3 = phaseFrame(stepP(P, 3), meta)
  if (f3 > 0) return meta.phaseFrames + f3
  return phaseFrame(stepP(P, 2), meta)
}

// Frame → atlas tile pair + blend, and the sim's liquid level there.
export function tileFor(frame, meta, out) {
  const n = meta.frames.length
  const x = THREE.MathUtils.clamp((frame - 1) / meta.every, 0, n - 1)
  const a = Math.floor(x)
  const b = Math.min(n - 1, a + 1)
  const t = x - a
  out.a = a
  out.b = b
  out.t = t
  out.level = meta.frames[a].level + (meta.frames[b].level - meta.frames[a].level) * t
  return out
}

/*
  Baked FLIP free surface (sim/surface_bake.py): per frame, the liquid's
  height over the glass cross-section relative to that frame's mean level.
  Phase k of the bake is pour step k + 1 (milk, matcha, espresso).
*/
const SURF_URL = `${import.meta.env.BASE_URL}sim/surface/`
export function useSurfaceSim() {
  const json = useLoader(THREE.FileLoader, `${SURF_URL}surface.json`)
  const meta = typeof json === 'string' ? JSON.parse(json) : json
  const tex = useLoader(THREE.TextureLoader, SURF_URL + 'surface.webp')
  if (!tex.userData.simReady) {
    tex.colorSpace = THREE.NoColorSpace
    tex.generateMipmaps = false
    tex.minFilter = tex.magFilter = THREE.LinearFilter
    tex.flipY = true
    tex.needsUpdate = true
    tex.userData.simReady = true
  }
  return { meta, tex }
}

// Continuous surface-sim frame (1-based) for scroll position P.
export function surfaceFrameAt(P, meta) {
  let frame = 1
  meta.phases.forEach((ph, k) => {
    const sp = stepP(P, k + 1)
    if (sp <= 0) return
    if (sp < IMPACT) {
      frame = Math.max(frame, ph.f0 - 1 > 0 ? ph.f0 - 1 : 1)
      return
    }
    const local = sp < RELEASE ? ((sp - IMPACT) / (RELEASE - IMPACT)) * ph.pour : ph.pour + seg(sp, RELEASE, 1) * (ph.total - 1 - ph.pour)
    frame = ph.f0 + local
  })
  return Math.min(meta.frames, frame)
}
