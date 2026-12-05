import * as THREE from 'three'
import { rng } from '../lib/textures'
import { LAYERS, innerRadiusAt } from '../lib/dims'

/*
  The tiramisu foam's lumpy top, defined once in JS so that the cream mesh
  (vertex shader) and the powder simulation (collision) agree on exactly
  the same surface. Coordinates are the dome's unit disc (x, z in -1..1).
*/
const N = 128
const r = rng(77)
// seeded value noise lattice
const L = 64
const lattice = new Float32Array(L * L)
for (let i = 0; i < lattice.length; i++) lattice[i] = r() * 2 - 1
const fade = (t) => t * t * (3 - 2 * t)
function vnoise(x, y) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = fade(x - xi)
  const fy = fade(y - yi)
  const at = (i, j) => lattice[(((j % L) + L) % L) * L + (((i % L) + L) % L)]
  const a = at(xi, yi)
  const b = at(xi + 1, yi)
  const c = at(xi, yi + 1)
  const d = at(xi + 1, yi + 1)
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy
}
function fbm2(x, y) {
  let s = 0
  let a = 0.55
  for (let o = 0; o < 4; o++) {
    s += a * vnoise(x, y)
    x = x * 2.03 + 11.7
    y = y * 2.03 - 5.3
    a *= 0.5
  }
  return s
}

// spoon-laid mascarpone: soft peaks and a few folds, plus fine curd
const data = new Float32Array(N * N)
for (let j = 0; j < N; j++) {
  for (let i = 0; i < N; i++) {
    const x = (i / (N - 1)) * 2 - 1
    const z = (j / (N - 1)) * 2 - 1
    const broad = fbm2(x * 2.4 + 3.1, z * 2.4 - 1.7)
    const fold = Math.sin((x * 0.8 + z * 0.6) * 7.0 + fbm2(x * 1.3, z * 1.3) * 3.0) * 0.18
    const fine = vnoise(x * 18 + 40, z * 18 - 9) * 0.12
    data[j * N + i] = (broad + fold) * 0.06 + fine * 0.02
  }
}

export const lumpTexture = new THREE.DataTexture(data, N, N, THREE.RedFormat, THREE.FloatType)
lumpTexture.magFilter = THREE.LinearFilter
lumpTexture.minFilter = THREE.LinearFilter
lumpTexture.wrapS = lumpTexture.wrapT = THREE.ClampToEdgeWrapping
lumpTexture.needsUpdate = true

// bilinear sample of the lump field at unit-disc coords
export function lumpAt(ux, uz) {
  const fx = THREE.MathUtils.clamp((ux * 0.5 + 0.5) * (N - 1), 0, N - 1.001)
  const fz = THREE.MathUtils.clamp((uz * 0.5 + 0.5) * (N - 1), 0, N - 1.001)
  const i = Math.floor(fx)
  const j = Math.floor(fz)
  const tx = fx - i
  const tz = fz - j
  const a = data[j * N + i]
  const b = data[j * N + i + 1]
  const c = data[(j + 1) * N + i]
  const d = data[(j + 1) * N + i + 1]
  return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz
}

// Foam radius at the dome (follows the glass taper at that height).
export const FOAM_R = innerRadiusAt(LAYERS.milk + LAYERS.matcha + LAYERS.espresso + LAYERS.cream) - 0.008

// Height of the fully-built foam top above the cream body, at world-ish
// (x, z) relative to the glass axis. Mirrors the cream vertex shader.
export function foamHeight(x, z, domeH = LAYERS.dome) {
  const ux = x / FOAM_R
  const uz = z / FOAM_R
  const rr = Math.min(1, Math.hypot(ux, uz))
  const d = Math.sqrt(Math.max(0, 1 - rr * rr))
  return d * domeH + lumpAt(ux, uz) * (d + 0.15)
}
