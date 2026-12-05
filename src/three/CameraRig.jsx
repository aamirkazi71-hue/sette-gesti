import { useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { motion, SERVE_KEY, prefersReducedMotion } from '../lib/scroll'
import { lerp, smooth, easeOutCubic, INNER, LAYERS, STREAM_XZ, stepP, seg, innerRadiusAt } from '../lib/dims'
import { dof } from './DepthOfField'
import { D } from './drinkState'

/*
  Screen-space anchors for the HTML layer (callout leader lines, the arc
  rail, the hover button). Written every frame, read by the UI's own rAF.
*/
export const anchors = {
  ready: false,
  center: { x: 0, y: 0 },
  top: { x: 0, y: 0 },
  bottom: { x: 0, y: 0 },
  left: { x: 0, y: 0 },
  right: { x: 0, y: 0 },
  radiusPx: 0,
  layers: {},
}

const v = new THREE.Vector3()

/*
  Macro shots. During the three gestures where the liquid itself is the
  show, the camera leaves its orbit and pushes in close, then backs out as
  the scroll settles on the next stop:
    matcha   – low on the front wall, where the plume rebounds and fingers
    espresso – at the surface line, watching it float and layer
    powder   – above the foam, grains falling and settling
    crumble  – low over the rim, pieces landing, bouncing and rolling
  Each returns a focus point and a camera offset from it (world units).
*/
const MACRO = {
  2: (sp) => ({ f: [0.08, INNER.y0 + 0.92, innerRadiusAt(0.92) * 0.82], o: [0.28, 0.18, 2.05], k: 0.9 }),
  3: (sp) => ({ f: [STREAM_XZ[0] + 0.05, INNER.y0 + 1.26 + 0.1 * sp, innerRadiusAt(1.3) * 0.7], o: [-0.42, 0.42, 2.2], k: 0.88 }),
  5: () => ({
    f: [0.02, INNER.y0 + LAYERS.milk + LAYERS.matcha + LAYERS.espresso + LAYERS.cream + LAYERS.dome * 0.7, 0.12],
    o: [0.35, 0.95, 1.85],
    k: 0.92,
  }),
  // crumble: low over the rim, side-lit, watching pieces land and roll
  6: () => ({
    f: [-0.04, INNER.y0 + LAYERS.milk + LAYERS.matcha + LAYERS.espresso + LAYERS.cream + LAYERS.dome * 0.55, 0.1],
    o: [-0.45, 0.62, 1.75],
    k: D.crumbleOn ? 0.9 : 0,
  }),
}
const mF = new THREE.Vector3()
const mC = new THREE.Vector3()
function project(camera, size, x, y, z, out) {
  v.set(x, y, z).project(camera)
  out.x = (v.x * 0.5 + 0.5) * size.width
  out.y = (-v.y * 0.5 + 0.5) * size.height
  return out
}

export default function CameraRig({ groupScale }) {
  const { camera, size } = useThree()
  const sm = useRef({ px: 0, py: 0 })
  const look = useRef(new THREE.Vector3())

  useFrame((_, dt) => {
    const c = motion.cam
    const s = smooth(motion.serve)
    let x = lerp(c.x, SERVE_KEY.x, s)
    let y = lerp(c.y, SERVE_KEY.y, s)
    let z = lerp(c.z, SERVE_KEY.z, s)
    let tx = lerp(c.tx, SERVE_KEY.tx, s)
    let ty = lerp(c.ty, SERVE_KEY.ty, s)
    const tz = lerp(c.tz, SERVE_KEY.tz, s)

    // Loader → scene: a slow descending push-in.
    const intro = 1 - easeOutCubic(motion.intro)
    z += intro * 2.4
    y += intro * 0.9
    x -= intro * 0.6

    // Portrait screens: pull back and lift the glass above the bottom sheet.
    const aspect = size.width / size.height
    if (aspect < 1) {
      const zMul = THREE.MathUtils.clamp(0.7 / aspect, 1, 1.65)
      x *= 0.5
      tx *= 0.12
      z *= zMul
      ty -= 0.95 * (zMul - 1)
      y -= 0.35 * (zMul - 1)
      // composed / serving: the receipt sheet is taller, so lift the glass
      const comp = Math.max(THREE.MathUtils.clamp(motion.P - 6, 0, 1), s)
      ty -= 1.15 * comp
      z *= 1 + 0.18 * comp
    } else {
      // leave air above the glass for the header, like the reference
      z += 0.9 * (1 - s)
      ty += 0.12 * (1 - s)
      if (aspect < 1.35) z *= 1.12
    }

    // Macro push-in (scroll-driven, reversible, released while serving).
    let macro = 0
    for (const key of [2, 3, 5, 6]) {
      const sp = stepP(motion.P, key)
      const a = Math.sin(Math.PI * seg(sp, 0.1, 0.97))
      if (a <= 0.001) continue
      const m = MACRO[key](sp)
      const amt = smooth(a) * m.k * (1 - s) * (motion.intro >= 1 ? 1 : motion.intro)
      if (amt <= macro) continue
      macro = amt
      mF.set(...m.f).multiplyScalar(groupScale.current || 1)
      mC.set(mF.x + m.o[0], mF.y + m.o[1], mF.z + m.o[2])
    }
    if (macro > 0) {
      x = lerp(x, mC.x, macro)
      y = lerp(y, mC.y, macro)
      z = lerp(z, aspect < 1 ? mC.z * 1.35 : mC.z, macro)
      tx = lerp(tx, mF.x, macro)
      ty = lerp(ty, mF.y, macro)
    }

    // Pointer parallax (desktop only, eased).
    const p = prefersReducedMotion() ? { x: 0, y: 0 } : motion.pointer
    const k = 1 - Math.pow(0.0025, Math.min(dt, 0.05))
    sm.current.px += (p.x - sm.current.px) * k * 0.6
    sm.current.py += (p.y - sm.current.py) * k * 0.6
    x += sm.current.px * 0.32
    y += -sm.current.py * 0.16

    camera.position.set(x, y, z)
    look.current.set(tx + sm.current.px * 0.05, ty, lerp(tz, macro > 0 ? mF.z : tz, macro))
    camera.lookAt(look.current)

    // Lens: always a whisper of depth of field on the far wall; wide open
    // in the macro shots, focused on what the shot is about.
    dof.focus = camera.position.distanceTo(look.current)
    dof.aperture = prefersReducedMotion() ? 0 : 0.12 + 0.55 * macro

    // ── anchors for the HTML overlay ──────────────────────────────────
    const g = groupScale.current || 1
    const y0 = INNER.y0 * g
    const glassTop = (INNER.y0 + INNER.H) * g
    const midY = (y0 + glassTop) / 2
    const rr = INNER.rT * g
    project(camera, size, 0, midY, 0, anchors.center)
    project(camera, size, 0, glassTop + 0.1, 0, anchors.top)
    project(camera, size, 0, 0.11, 0, anchors.bottom)
    project(camera, size, -rr - 0.04, midY, 0, anchors.left)
    project(camera, size, rr + 0.04, midY, 0, anchors.right)
    anchors.radiusPx = Math.abs(anchors.right.x - anchors.left.x) / 2

    const surf = LAYERS.milk + LAYERS.matcha + LAYERS.espresso * (D.espH > LAYERS.espresso ? 1.18 : 1)
    const layerY = {
      milk: 0.3,
      ice: 0.66,
      matcha: 0.82,
      espresso: LAYERS.milk + LAYERS.matcha + LAYERS.espresso * 0.55,
      tiramisu: surf + LAYERS.cream * 0.5,
      powder: surf + LAYERS.cream + LAYERS.dome * 0.55,
      crumble: surf + LAYERS.cream + LAYERS.dome + 0.08,
    }
    for (const key in layerY) {
      const hy = layerY[key]
      const r = (INNER.rB + (INNER.rT - INNER.rB) * Math.min(1, hy / INNER.H)) * g
      const yy = (INNER.y0 + hy) * g
      const isTop = key === 'powder' || key === 'crumble'
      const L = anchors.layers[key] || (anchors.layers[key] = { x: 0, y: 0 })
      project(camera, size, isTop ? -r * 0.45 : -r * 0.98, yy, isTop ? 0 : 0.12, L)
    }
    anchors.ready = true
  })

  return null
}
