import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { INNER, stepP, seg } from '../lib/dims'
import { rng } from '../lib/textures'
import { D } from './drinkState'
import { foamHeight, FOAM_R } from './foamField'

/*
  Sifted matcha powder: thousands of individual grains, simulated once
  (deterministically) at start-up and replayed by scroll.

  Each grain is released from a tapped tea strainer above the glass. It
  falls under gravity with size-dependent air drag (so fine grains drift
  and lag, clumps drop), gets pushed around by a gentle turbulent draught,
  flutters if it is a thin flake, and tumbles. When it reaches the foam
  (the exact lumpy surface the cream mesh draws, see foamField.js) it may
  bounce, then slides down the slope with friction and settles. Settled
  grains raise a deposit heightfield, so later grains land on earlier ones
  and the dusting accumulates.

  Output: a float texture, one column per grain and one row per frame
  (x, y, z relative to the foam base; w = tumble angle, -1 = unreleased).
*/
const FRAMES = 96
const SIM_T = 3.4 // seconds of (slow-motion) sim time
const SUB = 4
const G = 9.0 // web units / s²; grains are drag-dominated, so this mostly sets how quickly they reach terminal speed
const DEP_N = 48 // deposit grid over the foam disc

// grains are packed texW per row (GPU texture limits), rowsPerFrame rows per frame
const texW = 2048
function simulate(count, seed = 7) {
  const r = rng(seed)
  const rowsPerFrame = Math.ceil(count / texW)
  const out = new Float32Array(texW * rowsPerFrame * FRAMES * 4)
  const dep = new Float32Array(DEP_N * DEP_N)
  const depIdx = (x, z) => {
    const i = Math.max(0, Math.min(DEP_N - 1, Math.floor((x / FOAM_R * 0.5 + 0.5) * DEP_N)))
    const j = Math.max(0, Math.min(DEP_N - 1, Math.floor((z / FOAM_R * 0.5 + 0.5) * DEP_N)))
    return j * DEP_N + i
  }
  const ground = (x, z) => foamHeight(x, z) + dep[depIdx(x, z)]

  // the strainer is tapped a few times; each tap shakes out a puff
  const taps = [0.05, 0.42, 0.78, 1.12, 1.45, 1.78]
  const P = []
  for (let i = 0; i < count; i++) {
    // sifted matcha falls as tiny agglomerates (≈0.05–0.3 mm), with the
    // odd clump the sieve lets through (≈0.5 mm); 1 unit = 55 mm
    const clump = r() < 0.03
    const size = clump ? 0.0075 + r() * 0.004 : 0.0012 + Math.pow(r(), 2.4) * 0.0042
    const tap = taps[Math.floor(r() * taps.length)]
    const a = r() * Math.PI * 2
    const rad = Math.sqrt(r()) * 0.36
    P.push({
      x: Math.cos(a) * rad + 0.04,
      y: 2.55 + r() * 0.18,
      z: Math.sin(a) * rad - 0.03,
      vx: (r() - 0.5) * 0.12,
      vy: -0.1 - r() * 0.2,
      vz: (r() - 0.5) * 0.12,
      t0: tap + Math.pow(r(), 2.5) * 0.3, // most fall right on the tap, a tail trickles
      vt: 0.5 + size * 160 + (clump ? 0.5 : 0), // terminal speed: the finest drift, clumps drop
      flut: clump ? 0 : 0.08 + r() * 0.22,
      ph: r() * 6.283,
      spin: (clump ? 2 : 6) + r() * 10,
      ang: 0,
      state: 0, // 0 waiting, 1 flying, 2 sliding, 3 settled
      bounces: 0,
      size,
    })
  }

  const dt = SIM_T / FRAMES / SUB
  let t = 0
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
          // draught: a slow, smooth, roughly divergence-free swirl
          const wx = 0.22 * Math.sin(p.y * 1.7 + t * 1.3 + p.z * 2.1) + 0.08 * Math.sin(t * 0.7)
          const wz = 0.22 * Math.cos(p.y * 1.9 - t * 1.1 + p.x * 1.7)
          const k = G / p.vt // linear drag coefficient → terminal speed vt
          // flakes flutter side to side as they fall
          const fl = p.flut * Math.sin(t * 9 + p.ph)
          p.vx += (k * (wx + fl - p.vx)) * dt
          p.vz += (k * (wz + fl * 0.6 - p.vz)) * dt
          p.vy += (-G - k * p.vy) * dt
          p.x += p.vx * dt
          p.y += p.vy * dt
          p.z += p.vz * dt
          p.ang += p.spin * dt
          // the glass wall (grains that drift too far slide down it)
          const rr = Math.hypot(p.x, p.z)
          if (rr > FOAM_R - 0.006 && p.y < 0.5) {
            const sc = (FOAM_R - 0.006) / rr
            p.x *= sc
            p.z *= sc
            p.vx *= 0.3
            p.vz *= 0.3
          }
          const h = ground(p.x, p.z) + p.size * 0.35
          if (p.y <= h && p.vy < 0) {
            // surface normal from the heightfield
            const e = 0.01
            const nx = -(ground(p.x + e, p.z) - ground(p.x - e, p.z)) / (2 * e)
            const nz = -(ground(p.x, p.z + e) - ground(p.x, p.z - e)) / (2 * e)
            const nl = Math.hypot(nx, 1, nz)
            const n = [nx / nl, 1 / nl, nz / nl]
            const vn = p.vx * n[0] + p.vy * n[1] + p.vz * n[2]
            const speed = Math.hypot(p.vx, p.vy, p.vz)
            p.y = h
            if (vn < 0 && speed > 0.6 && p.bounces < 2 && r() < (p.size > 0.012 ? 0.55 : 0.3)) {
              // bounce: lose most of the normal speed, some of the tangential
              const e2 = 0.28
              p.vx = (p.vx - (1 + e2) * vn * n[0]) * 0.6
              p.vy = (p.vy - (1 + e2) * vn * n[1]) * 0.6
              p.vz = (p.vz - (1 + e2) * vn * n[2]) * 0.6
              p.bounces++
            } else {
              // stick to the foam, keep a little tangential slide
              p.vx -= vn * n[0]
              p.vy = 0
              p.vz -= vn * n[2]
              p.vx *= 0.35
              p.vz *= 0.35
              p.state = 2
            }
          }
        } else if (p.state === 2) {
          // slide downhill on the foam with strong friction, then rest
          const e = 0.01
          const gx = (ground(p.x + e, p.z) - ground(p.x - e, p.z)) / (2 * e)
          const gz = (ground(p.x, p.z + e) - ground(p.x, p.z - e)) / (2 * e)
          p.vx += -gx * G * 0.08 * dt
          p.vz += -gz * G * 0.08 * dt
          const fr = Math.exp(-14 * dt)
          p.vx *= fr
          p.vz *= fr
          p.x += p.vx * dt
          p.z += p.vz * dt
          const rr = Math.hypot(p.x, p.z)
          if (rr > FOAM_R - 0.006) {
            const sc = (FOAM_R - 0.006) / rr
            p.x *= sc
            p.z *= sc
          }
          p.y = ground(p.x, p.z) + p.size * 0.35
          p.ang += Math.hypot(p.vx, p.vz) * 20 * dt
          if (Math.hypot(p.vx, p.vz) < 0.02) {
            p.state = 3
            // accumulate: a settled grain thickens the dusting under it
            const cell = (2 * FOAM_R) / DEP_N
            dep[depIdx(p.x, p.z)] += Math.min(0.004, (p.size * p.size * p.size * 60) / (cell * cell)) // a grain is a loose agglomerate: it piles higher than its solid volume
          }
        }
      }
    }
    for (let i = 0; i < count; i++) {
      const p = P[i]
      const o = ((f * rowsPerFrame + Math.floor(i / texW)) * texW + (i % texW)) * 4
      out[o] = p.x
      out[o + 1] = p.y
      out[o + 2] = p.z
      out[o + 3] = p.state === 0 ? -1 : p.ang
    }
  }
  return { data: out, sizes: P.map((p) => p.size), rowsPerFrame }
}

// An irregular, flat-shaded grain: a squashed, jittered icosahedron.
function grainGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 0)
  const pos = g.attributes.position
  const r = rng(3)
  const map = new Map()
  for (let i = 0; i < pos.count; i++) {
    const k = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`
    if (!map.has(k)) map.set(k, 0.65 + r() * 0.55)
    const s = map.get(k)
    pos.setXYZ(i, pos.getX(i) * s, pos.getY(i) * s * 0.45, pos.getZ(i) * s)
  }
  g.computeVertexNormals()
  return g
}

export default function MatchaPowder({ count = 2600 }) {
  const mesh = useRef()
  const { tex, geom, uniforms, mat } = useMemo(() => {
    const t0 = performance.now()
    const { data, sizes, rowsPerFrame } = simulate(count)
    if (import.meta.env.DEV) window.__powderSimMs = Math.round(performance.now() - t0)
    const tex = new THREE.DataTexture(data, texW, FRAMES * rowsPerFrame, THREE.RGBAFormat, THREE.FloatType)
    tex.minFilter = tex.magFilter = THREE.NearestFilter
    tex.needsUpdate = true

    const geom = grainGeometry()
    const r = rng(11)
    const ids = new Float32Array(count)
    const axis = new Float32Array(count * 4)
    for (let i = 0; i < count; i++) {
      ids[i] = i
      const a = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize()
      axis.set([a.x, a.y, a.z, sizes[i]], i * 4)
    }
    geom.setAttribute('aId', new THREE.InstancedBufferAttribute(ids, 1))
    geom.setAttribute('aAxis', new THREE.InstancedBufferAttribute(axis, 4))

    const uniforms = {
      uPack: { value: new THREE.Vector2(texW, rowsPerFrame) },
      uPos: { value: tex },
      uFrame: { value: new THREE.Vector3(0, 0, 0) },
      uBase: { value: 0 },
    }
    // powder is matte and dusty: no sheen, a little light wraps through
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 })
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, uniforms)
      s.vertexShader = s.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform sampler2D uPos;
           uniform vec2 uPack;
           uniform vec3 uFrame;
           uniform float uBase;
           attribute float aId;
           attribute vec4 aAxis;
           mat3 rotAxis(vec3 a, float t) {
             float c = cos(t), s = sin(t), k = 1.0 - c;
             return mat3(c + a.x*a.x*k, a.y*a.x*k + a.z*s, a.z*a.x*k - a.y*s,
                         a.x*a.y*k - a.z*s, c + a.y*a.y*k, a.z*a.y*k + a.x*s,
                         a.x*a.z*k + a.y*s, a.y*a.z*k - a.x*s, c + a.z*a.z*k);
           }`
        )
        .replace(
          '#include <beginnormal_vertex>',
          `int gW = int(uPack.x);
           int gRows = int(uPack.y);
           int gId = int(aId);
           ivec2 gT = ivec2(gId % gW, gId / gW);
           vec4 gA = texelFetch(uPos, ivec2(gT.x, int(uFrame.x) * gRows + gT.y), 0);
           vec4 gB = texelFetch(uPos, ivec2(gT.x, int(uFrame.y) * gRows + gT.y), 0);
           float gOn = step(0.0, gA.w) * step(0.0, gB.w);
           vec3 gP = mix(gA.xyz, gB.xyz, uFrame.z);
           mat3 gR = rotAxis(aAxis.xyz, mix(gA.w, gB.w, uFrame.z));
           vec3 objectNormal = gR * vec3( normal );
           #ifdef USE_TANGENT
             vec3 objectTangent = vec3( tangent.xyz );
           #endif`
        )
        .replace(
          '#include <begin_vertex>',
          `vec3 transformed = gR * position * aAxis.w * gOn + gP + vec3(0.0, uBase, 0.0);`
        )
      // colour comes from instanceColor (setColorAt) via the stock color_fragment
    }
    mat.customProgramCacheKey = () => 'matcha-powder-v2'
    return { tex, geom, uniforms, mat }
  }, [count])

  const colored = useRef(false)
  useFrame(() => {
    const m = mesh.current
    if (!m) return
    if (!colored.current) {
      // stone-milled matcha: mostly vivid jade, some darker, a few pale
      const r = rng(23)
      const c = new THREE.Color()
      for (let i = 0; i < count; i++) {
        const v = r()
        if (v < 0.6) c.setRGB(0.27 + r() * 0.05, 0.4 + r() * 0.05, 0.11 + r() * 0.03)
        else if (v < 0.9) c.setRGB(0.2, 0.31, 0.08)
        else c.setRGB(0.42, 0.53, 0.22)
        m.setColorAt(i, c)
      }
      m.instanceColor.needsUpdate = true
      colored.current = true
    }
    const sp = stepP(D.P, 5)
    m.visible = sp > 0.05
    if (!m.visible) return
    const x = seg(sp, 0.06, 0.86) * (FRAMES - 1)
    const a = Math.floor(x)
    uniforms.uFrame.value.set(a, Math.min(FRAMES - 1, a + 1), x - a)
    // the foam base: top of the cream body (Cream sits 0.004 below the surface)
    uniforms.uBase.value = INNER.y0 + D.surface - 0.004 + D.creamH
  })

  return <instancedMesh ref={mesh} args={[geom, mat, count]} frustumCulled={false} visible={false} renderOrder={3} />
}
