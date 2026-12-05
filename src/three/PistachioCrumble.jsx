import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { INNER, stepP, seg } from '../lib/dims'
import { NOISE } from '../lib/glsl'
import { rng } from '../lib/textures'
import { D } from './drinkState'
import { foamHeight, FOAM_R } from './foamField'

/*
  Hand-crushed pistachio, scattered from a pinch of the fingers.

  Shape: each fragment is a kernel (an elongated, slightly lumpy ellipsoid)
  broken by 2–5 fracture planes. The rounded outside keeps patches of the
  papery purple-brown skin; the fracture faces show the paler, yellower
  inside. Fine crumbs are the same thing at a smaller scale, with more
  fractures and almost no skin.

  Motion is simulated once at load (deterministic, like the powder) and
  replayed by scroll. Pieces fall from three pinches, tumbling. They sink a
  little into the soft mascarpone, rarely bounce off it, but bounce and roll
  off pieces already lying there. Every settled piece is written into a
  heightfield, so later pieces land on earlier ones and a low, natural
  scatter builds up rather than a scripted pile.

  Sim output: a float texture, one column per piece and one row per frame
  (x, y, z relative to the foam base; w = tumble angle, -1 = not released).
*/
const FRAMES = 90
const SIM_T = 2.7
const SUB = 6
const G = 9.0 // same slow-motion gravity as the powder
const DEP_N = 96 // heightfield over the foam disc (≈0.6 mm cells)

const CHUNK_VARIANTS = 5
const CRUMB_VARIANTS = 3

function simulate(pieces, seed = 31) {
  const r = rng(seed)
  const n = pieces.length
  const out = new Float32Array(n * FRAMES * 4)
  const dep = new Float32Array(DEP_N * DEP_N)
  const cell = (2 * FOAM_R) / DEP_N
  const ci = (v) => Math.max(0, Math.min(DEP_N - 1, Math.floor((v / FOAM_R * 0.5 + 0.5) * DEP_N)))
  const depAt = (x, z) => dep[ci(z) * DEP_N + ci(x)]
  const ground = (x, z) => foamHeight(x, z) + depAt(x, z)

  // three pinches, each a little off-centre, rubbed out over ~0.35 s
  const pinches = [
    { t: 0.05, x: 0.06, z: -0.04 },
    { t: 0.5, x: -0.09, z: 0.05 },
    { t: 0.95, x: 0.02, z: 0.1 },
  ]
  const P = pieces.map((pc) => {
    const pin = pinches[Math.floor(r() * pinches.length)]
    // gaussian scatter around the fingers
    const g1 = Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(6.283 * r())
    const g2 = Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(6.283 * r())
    const sp = pc.crumb ? 0.11 : 0.075
    return {
      x: pin.x + g1 * sp,
      y: 1.25 + r() * 0.35,
      z: pin.z + g2 * sp,
      vx: g1 * 0.12 + (r() - 0.5) * 0.08,
      vy: -0.2 - r() * 0.3,
      vz: g2 * 0.12 + (r() - 0.5) * 0.08,
      t0: pin.t + Math.pow(r(), 1.8) * 0.35,
      // nuts are dense: drag barely matters, but fine crumbs lag a little
      vt: pc.crumb ? 1.6 + pc.size * 150 : 4 + pc.size * 60,
      spin: (pc.crumb ? 10 : 4) + r() * 9,
      ang: 0,
      state: 0,
      bounces: 0,
      slideT: 0,
      size: pc.size,
      // a piece rests on its flattest side and sinks a little into the cream
      rest: pc.size * 0.42,
    }
  })

  const dt = SIM_T / FRAMES / SUB
  let t = 0
  const clampWall = (p) => {
    const lim = FOAM_R - p.size * 0.8
    const rr = Math.hypot(p.x, p.z)
    if (rr > lim) {
      p.x *= lim / rr
      p.z *= lim / rr
      return true
    }
    return false
  }
  const settle = (p) => {
    p.state = 3
    // stamp the piece into the heightfield as a low cap
    const top = p.y + p.rest
    const rad = p.size * 1.05
    const i0 = ci(p.x - rad), i1 = ci(p.x + rad), j0 = ci(p.z - rad), j1 = ci(p.z + rad)
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const cx = (i + 0.5) * cell - FOAM_R
        const cz = (j + 0.5) * cell - FOAM_R
        const d = Math.hypot(cx - p.x, cz - p.z) / rad
        if (d >= 1) continue
        const h = top - p.rest * d * d * 1.6 - foamHeight(cx, cz)
        const k = j * DEP_N + i
        if (h > dep[k]) dep[k] = h
      }
    }
  }

  for (let f = 0; f < FRAMES; f++) {
    for (let s = 0; s < SUB; s++) {
      t += dt
      for (const p of P) {
        if (p.state === 3) continue
        if (p.state === 0) {
          if (t < p.t0) continue
          p.state = 1
        }
        if (p.state === 1) {
          const k = G / p.vt
          const wx = 0.08 * Math.sin(p.y * 2.1 + t * 1.4)
          p.vx += k * (wx - p.vx) * dt
          p.vz += k * (-p.vz) * dt
          p.vy += (-G - k * p.vy) * dt
          p.x += p.vx * dt
          p.y += p.vy * dt
          p.z += p.vz * dt
          p.ang += p.spin * dt
          if (p.y < 0.4 && clampWall(p)) {
            p.vx *= -0.3
            p.vz *= -0.3
          }
          const onNuts = depAt(p.x, p.z) > p.size * 0.2
          // soft cream: the piece embeds; on other nuts it sits proud
          const h = ground(p.x, p.z) + (onNuts ? p.rest : p.rest * 0.55)
          if (p.y <= h && p.vy < 0) {
            const e = Math.max(cell, p.size * 0.6)
            const nx = -(ground(p.x + e, p.z) - ground(p.x - e, p.z)) / (2 * e)
            const nz = -(ground(p.x, p.z + e) - ground(p.x, p.z - e)) / (2 * e)
            const nl = Math.hypot(nx, 1, nz)
            const n0 = nx / nl, n1 = 1 / nl, n2 = nz / nl
            const vn = p.vx * n0 + p.vy * n1 + p.vz * n2
            const speed = Math.hypot(p.vx, p.vy, p.vz)
            p.y = h
            const chance = onNuts ? 0.75 : 0.12
            if (vn < 0 && speed > 0.7 && p.bounces < 3 && r() < chance) {
              const rest = onNuts ? 0.38 : 0.15 // restitution
              p.vx = (p.vx - (1 + rest) * vn * n0) * 0.7 + (r() - 0.5) * 0.15
              p.vy = (p.vy - (1 + rest) * vn * n1) * 0.7
              p.vz = (p.vz - (1 + rest) * vn * n2) * 0.7 + (r() - 0.5) * 0.15
              p.spin *= 0.6
              p.bounces++
            } else {
              p.vx -= vn * n0
              p.vz -= vn * n2
              p.vy = 0
              const keep = onNuts ? 0.6 : 0.2
              p.vx *= keep
              p.vz *= keep
              p.state = 2
            }
          }
        } else if (p.state === 2) {
          // roll / slide down whatever it landed on
          const onNuts = depAt(p.x, p.z) > p.size * 0.2
          const e = Math.max(cell, p.size * 0.6)
          const gx = (ground(p.x + e, p.z) - ground(p.x - e, p.z)) / (2 * e)
          const gz = (ground(p.x, p.z + e) - ground(p.x, p.z - e)) / (2 * e)
          const slope = Math.hypot(gx, gz)
          // static friction: gentle slopes hold, steep nut piles shed pieces
          const mu = onNuts ? 0.45 : 0.9
          if (slope > mu) {
            p.vx += (-gx / (1 + slope)) * G * 0.35 * dt
            p.vz += (-gz / (1 + slope)) * G * 0.35 * dt
          }
          const fr = Math.exp((onNuts ? -6 : -22) * dt)
          p.vx *= fr
          p.vz *= fr
          p.x += p.vx * dt
          p.z += p.vz * dt
          clampWall(p)
          p.y = ground(p.x, p.z) + (onNuts ? p.rest : p.rest * 0.55)
          const v = Math.hypot(p.vx, p.vz)
          p.ang += (v / Math.max(p.size, 0.004)) * 0.5 * dt
          p.slideT += dt
          if ((v < 0.025 && slope <= mu) || p.slideT > 0.8) settle(p)
        }
      }
    }
    for (let i = 0; i < n; i++) {
      const p = P[i]
      const o = (f * n + i) * 4
      out[o] = p.x
      out[o + 1] = p.y
      out[o + 2] = p.z
      out[o + 3] = p.state === 0 ? -1 : p.ang
    }
  }
  return out
}

// A fractured kernel. aSkin = 1 on the original rounded surface, 0 on
// fracture faces; aRad = how far out from the kernel's core a point is.
function shardGeometry(seed, crumb) {
  const r = rng(seed)
  let g = new THREE.IcosahedronGeometry(1, crumb ? 1 : 3)
  g.deleteAttribute('normal')
  g.deleteAttribute('uv')
  g = mergeVertices(g)
  const pos = g.attributes.position
  const ax = crumb ? [1, 0.8, 0.85] : [1, 0.6, 0.68] // a kernel is long and a bit flat
  const bend = (r() - 0.5) * 0.25
  const cuts = []
  const nc = crumb ? 3 + Math.floor(r() * 3) : 2 + Math.floor(r() * 3)
  for (let k = 0; k < nc; k++) {
    const nv = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize()
    cuts.push({ n: nv, d: crumb ? 0.1 + r() * 0.4 : 0.12 + r() * 0.45 })
  }
  const skin = new Float32Array(pos.count)
  const rad = new Float32Array(pos.count)
  const v = new THREE.Vector3()
  let maxL = 0
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    v.set(v.x * ax[0], v.y * ax[1] + bend * (v.x * v.x - 0.4), v.z * ax[2])
    // a few gentle lumps so no two kernels are smooth eggs
    v.multiplyScalar(1 + 0.05 * Math.sin(v.x * 5 + seed) * Math.sin(v.z * 4 - seed * 0.7) + 0.03 * Math.sin(v.y * 9 + seed * 1.3))
    const L0 = v.length()
    let cut = false
    for (let it = 0; it < 3; it++) {
      for (const c of cuts) {
        const sd = v.dot(c.n) - c.d
        if (sd > 0) {
          v.addScaledVector(c.n, -sd)
          cut = true
        }
      }
    }
    skin[i] = cut ? 0 : 1
    rad[i] = cut ? v.length() / L0 : 1
    pos.setXYZ(i, v.x, v.y, v.z)
    maxL = Math.max(maxL, v.length())
  }
  // centre and normalise to a unit bounding radius
  g.computeBoundingBox()
  const c = g.boundingBox.getCenter(new THREE.Vector3())
  g.translate(-c.x, -c.y, -c.z)
  g.computeBoundingSphere()
  const s = 1 / g.boundingSphere.radius
  g.scale(s, s, s)
  g.setAttribute('aSkin', new THREE.BufferAttribute(skin, 1))
  g.setAttribute('aRad', new THREE.BufferAttribute(rad, 1))
  g.computeVertexNormals()
  return g
}

const VERT_COMMON = /* glsl */ `
uniform sampler2D uPos;
uniform vec3 uFrame;
uniform float uBase, uCount;
attribute float aId;
attribute vec4 aAxis;
mat3 rotAxis(vec3 a, float t) {
  float c = cos(t), s = sin(t), k = 1.0 - c;
  return mat3(c + a.x*a.x*k, a.y*a.x*k + a.z*s, a.z*a.x*k - a.y*s,
              a.x*a.y*k - a.z*s, c + a.y*a.y*k, a.z*a.y*k + a.x*s,
              a.x*a.z*k + a.y*s, a.y*a.z*k - a.x*s, c + a.z*a.z*k);
}`
const VERT_FETCH = /* glsl */ `
int cId = int(aId);
vec4 cA = texelFetch(uPos, ivec2(cId, int(uFrame.x)), 0);
vec4 cB = texelFetch(uPos, ivec2(cId, int(uFrame.y)), 0);
float cOn = step(0.0, cA.w) * step(0.0, cB.w);
vec3 cP = mix(cA.xyz, cB.xyz, uFrame.z);
mat3 cR = rotAxis(aAxis.xyz, mix(cA.w, cB.w, uFrame.z));`
const VERT_POS = /* glsl */ `vec3 transformed = cR * position * aAxis.w * cOn + cP + vec3(0.0, uBase, 0.0);`

function nutMaterial(uniforms) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0 })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms)
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         ${VERT_COMMON}
         attribute float aSkin;
         attribute float aRad;
         attribute vec3 aLook;
         varying float vSkin;
         varying float vRad;
         varying vec3 vLP;
         varying vec3 vLook;`
      )
      .replace(
        '#include <beginnormal_vertex>',
        `${VERT_FETCH}
         vec3 objectNormal = cR * vec3( normal );
         #ifdef USE_TANGENT
           vec3 objectTangent = vec3( tangent.xyz );
         #endif`
      )
      .replace(
        '#include <begin_vertex>',
        `${VERT_POS}
         vSkin = aSkin; vRad = aRad; vLP = position; vLook = aLook;`
      )
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying float vSkin;
         varying float vRad;
         varying vec3 vLP;
         varying vec3 vLook;
         vec3 s2l(vec3 c) { return pow(c, vec3(2.2)); }
         ${NOISE}`
      )
      .replace(
        'vec4 diffuseColor = vec4( diffuse, opacity );',
        `// kernel: vivid green under the skin, paling to yellow-green inside
         float toast = vLook.x;
         vec3 kOut = s2l(mix(vec3(0.42, 0.6, 0.19), vec3(0.52, 0.6, 0.22), toast));
         vec3 kIn = s2l(mix(vec3(0.78, 0.8, 0.46), vec3(0.82, 0.76, 0.46), toast));
         vec3 kern = mix(kIn, kOut, smoothstep(0.45, 0.97, vRad));
         float n1 = snoise(vLP * 6.0 + vLook.z * 13.0);
         kern *= 0.9 + 0.12 * n1; // fibrous mottling of the meat
         // papery skin, torn into patches: purple-red to brown
         float n2 = snoise(vLP * 2.4 + vLook.z * 7.0) + 0.35 * snoise(vLP * 9.0 + vLook.z * 3.0);
         float skinM = vSkin * smoothstep(vLook.y - 0.12, vLook.y + 0.12, n2);
         vec3 skinC = s2l(mix(vec3(0.4, 0.2, 0.22), vec3(0.56, 0.4, 0.27), smoothstep(-0.6, 0.7, n1)));
         vec3 nut = mix(kern, skinC, skinM);
         // toasting browns the thin edges
         nut = mix(nut, nut * vec3(0.86, 0.74, 0.56), toast * 0.6 * (1.0 - smoothstep(0.3, 0.75, vRad)) * (1.0 - vSkin));
         vec4 diffuseColor = vec4( nut, opacity );`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         // the cut meat has a faint oily sheen; skin is dry and papery
         roughnessFactor = mix(0.46, 0.78, skinM);`
      )
  }
  m.customProgramCacheKey = () => 'pistachio-v1'
  return m
}

function depthMaterial(uniforms) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_COMMON}`)
      .replace('#include <begin_vertex>', `${VERT_FETCH}\n${VERT_POS}`)
  }
  m.customProgramCacheKey = () => 'pistachio-depth-v1'
  return m
}

export default function PistachioCrumble({ small = false }) {
  const meshes = useRef([])
  const { groups, uniforms, mat, dmat } = useMemo(() => {
    const r = rng(19)
    // ≈1.5–5 mm fragments, ≈0.3–1 mm crumbs (1 unit = 55 mm, sizes are radii)
    const nBig = 34
    const nMid = 120
    const nCrumb = small ? 260 : 520
    const pieces = []
    for (let i = 0; i < nBig; i++) pieces.push({ size: 0.026 + r() * 0.02, crumb: false })
    for (let i = 0; i < nMid; i++) pieces.push({ size: 0.012 + r() * 0.014, crumb: false })
    for (let i = 0; i < nCrumb; i++) pieces.push({ size: 0.003 + Math.pow(r(), 1.8) * 0.008, crumb: true })

    const t0 = performance.now()
    const data = simulate(pieces)
    if (import.meta.env.DEV) window.__crumbleSimMs = Math.round(performance.now() - t0)
    const tex = new THREE.DataTexture(data, pieces.length, FRAMES, THREE.RGBAFormat, THREE.FloatType)
    tex.minFilter = tex.magFilter = THREE.NearestFilter
    tex.needsUpdate = true

    const uniforms = {
      uPos: { value: tex },
      uFrame: { value: new THREE.Vector3() },
      uBase: { value: 0 },
    }

    // one instanced mesh per shape variant
    const variants = []
    for (let v = 0; v < CHUNK_VARIANTS; v++) variants.push({ geom: shardGeometry(101 + v * 17, false), ids: [] })
    for (let v = 0; v < CRUMB_VARIANTS; v++) variants.push({ geom: shardGeometry(301 + v * 23, true), ids: [] })
    pieces.forEach((pc, i) => {
      const v = pc.crumb ? CHUNK_VARIANTS + (i % CRUMB_VARIANTS) : i % CHUNK_VARIANTS
      variants[v].ids.push(i)
    })
    const groups = variants.map(({ geom, ids }) => {
      const n = ids.length
      const aId = new Float32Array(n)
      const aAxis = new Float32Array(n * 4)
      const aLook = new Float32Array(n * 3)
      ids.forEach((id, k) => {
        const pc = pieces[id]
        aId[k] = id
        const a = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize()
        aAxis.set([a.x, a.y, a.z, pc.size], k * 4)
        // toast, skin threshold (lower = more skin left on), noise seed
        const skinT = pc.crumb ? 0.5 + r() * 0.6 : r() < 0.12 ? -1.2 : -0.35 + r() * 0.9
        aLook.set([r() * 0.7, skinT, r() * 10], k * 3)
      })
      const g = geom.clone()
      g.setAttribute('aId', new THREE.InstancedBufferAttribute(aId, 1))
      g.setAttribute('aAxis', new THREE.InstancedBufferAttribute(aAxis, 4))
      g.setAttribute('aLook', new THREE.InstancedBufferAttribute(aLook, 3))
      return { geom: g, count: n }
    })
    return { groups, uniforms, mat: nutMaterial(uniforms), dmat: depthMaterial(uniforms) }
  }, [small])

  useFrame(() => {
    const sp = stepP(D.P, 6)
    const on = sp > 0.02 && D.crumbleOn
    for (const m of meshes.current) if (m) m.visible = on
    if (!on) return
    const x = seg(sp, 0.04, 0.86) * (FRAMES - 1)
    const a = Math.floor(x)
    uniforms.uFrame.value.set(a, Math.min(FRAMES - 1, a + 1), x - a)
    uniforms.uBase.value = INNER.y0 + D.surface - 0.004 + D.creamH
  })

  return groups.map((g, i) => (
    <instancedMesh
      key={i}
      ref={(el) => (meshes.current[i] = el)}
      args={[g.geom, mat, g.count]}
      customDepthMaterial={dmat}
      castShadow
      receiveShadow
      frustumCulled={false}
      visible={false}
      renderOrder={3}
    />
  ))
}
