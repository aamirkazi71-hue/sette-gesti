import * as THREE from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { rng } from '../lib/textures.js'

/*
  The ice cube shape, shared by the renderer (Ice.jsx) and the offline
  rigid-body simulation (sim/ice_bake.mjs), which also exports it to the
  Mantaflow bakes as their collision mesh: one shape everywhere.
*/
export const ICE_SEED = (i) => 11 + i * 7

// Rounded, tapered, domed cube. Unit-ish size (≈1 across), centred.
export function iceGeometry(seed, seg = 14) {
  const r = rng(seed)
  const g0 = new THREE.BoxGeometry(1, 1, 1, seg, seg, seg)
  g0.deleteAttribute('normal')
  g0.deleteAttribute('uv')
  const g = mergeVertices(g0)
  const pos = g.attributes.position
  const v = new THREE.Vector3()
  const q = new THREE.Vector3()
  const taper = 0.07 + r() * 0.03 // mould draft: top wider than the bottom
  const dome = 0.035 + r() * 0.03 // freezing expansion
  const ridgeA = r() * Math.PI
  const ph = r() * 10
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    // rounding radius: mould-rounded bottom, melted top
    const rad = THREE.MathUtils.lerp(0.17, 0.11, THREE.MathUtils.smoothstep(v.y, -0.5, 0.5))
    const b = 0.5 - rad
    q.set(THREE.MathUtils.clamp(v.x, -b, b), THREE.MathUtils.clamp(v.y, -b, b), THREE.MathUtils.clamp(v.z, -b, b))
    v.sub(q)
    const l = v.length() || 1
    v.multiplyScalar(rad / l).add(q)
    // draft taper
    const s = 1 + taper * v.y
    v.x *= s
    v.z *= s
    // domed top with a freezing ridge along one diagonal
    if (v.y > 0.25) {
      const k = THREE.MathUtils.smoothstep(v.y, 0.25, 0.5)
      const d = 1 - Math.min(1, (v.x * v.x + v.z * v.z) * 3.2)
      const ridge = Math.exp(-Math.pow((v.x * Math.cos(ridgeA) + v.z * Math.sin(ridgeA)) * 9, 2)) * 0.018
      v.y += k * (Math.max(0, d) * dome + ridge * Math.max(0, d))
    }
    // gentle melt waviness: no two faces perfectly flat
    const w =
      0.012 * Math.sin(v.x * 6.1 + ph) * Math.sin(v.y * 5.3 - ph * 0.7) +
      0.008 * Math.sin(v.z * 7.7 + ph * 1.9) * Math.cos(v.x * 4.2 + ph) +
      0.006 * Math.sin((v.x + v.y + v.z) * 11 + ph * 2.3)
    const n = v.clone().normalize()
    v.addScaledVector(n, w)
    pos.setXYZ(i, v.x, v.y, v.z)
  }
  g.computeVertexNormals()
  g.computeBoundingSphere()
  return g
}
