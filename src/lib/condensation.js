import * as THREE from 'three'
import { rng } from './textures'

/*
  Condensation on a cold glass, generated once as a tileable map.

  Scale: one tile spans ~1.34 web units (≈ 74 mm) so a texel is ≈ 0.07 mm.
  Real breath-fog micro-droplets are 0.05–0.2 mm, beads 0.3–0.6 mm and the
  big sagging drops ~1–2 mm, so they are drawn at those sizes and let the
  mip chain turn the finest ones into haze at normal viewing distance.

  A few large drops have run down the glass: each leaves a cleared channel
  (it swept up the fog) with a string of small beads left in its wake.

  Channels: RG = surface normal (tangent space, 0.5 = flat),
            B  = droplet body (1 inside a drop),
            A  = micro-fog density (0 in cleared channels).
*/
export function makeCondensationTexture(size = 1024, seed = 9) {
  const r = rng(seed)
  const H = new Float32Array(size * size) // droplet height field
  const fog = new Float32Array(size * size).fill(1)
  const wrap = (v) => ((v % size) + size) % size

  // dome-shaped drop (sagging slightly downwards when big)
  const drop = (cx, cy, rad, sag = 0) => {
    const ry = rad * (1 + sag)
    const x0 = Math.floor(cx - rad - 1)
    const x1 = Math.ceil(cx + rad + 1)
    const y0 = Math.floor(cy - ry - 1)
    const y1 = Math.ceil(cy + ry + 1)
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x - cx) / rad
        // gravity pulls the bottom of a big drop into a fuller belly
        const dyr = y - cy
        const dy = dyr > 0 ? dyr / ry : dyr / (rad * (1 - sag * 0.3))
        const d2 = dx * dx + dy * dy
        if (d2 >= 1) continue
        const h = Math.sqrt(1 - d2) * rad * 0.55
        const i = wrap(y) * size + wrap(x)
        if (h > H[i]) H[i] = h
        fog[i] = 0
      }
    }
  }

  // ── run-down trails first: a cleared channel with beads in its wake ──
  const trails = []
  for (let t = 0; t < 7; t++) {
    const x = r() * size
    const yStart = r() * size
    const len = size * (0.35 + r() * 0.5)
    const w = 6 + r() * 5
    trails.push({ x, yStart, len, w })
    let xx = x
    for (let y = 0; y < len; y++) {
      xx += (r() - 0.5) * 0.9 // the path wanders a little
      for (let k = -w; k <= w; k++) {
        const i = wrap(Math.floor(yStart + y)) * size + wrap(Math.floor(xx + k))
        fog[i] = Math.min(fog[i], Math.abs(k) / w > 0.85 ? 0.5 : 0)
      }
      if (r() < 0.035) drop(xx + (r() - 0.5) * w, yStart + y, 1.5 + r() * 2.5)
    }
    // the drop that made the trail, heavy, at the bottom (y runs down)
    drop(xx, yStart + len, w * 1.1, 0.35)
  }
  const inTrail = (x, y) => {
    for (const t of trails) {
      const dy = wrap(y - t.yStart)
      if (dy < t.len && Math.abs(wrap(x - t.x + size / 2) - size / 2) < t.w * 1.6) return true
    }
    return false
  }

  // ── large sagging drops (rare), beads, then the fine mist ────────────
  const occ = new Uint8Array((size / 8) * (size / 8))
  const occIdx = (x, y) => (Math.floor(wrap(y) / 8) * (size / 8) + Math.floor(wrap(x) / 8))
  const place = (n, rMin, rMax, sag, avoid) => {
    for (let k = 0; k < n; k++) {
      const x = r() * size
      const y = r() * size
      if (inTrail(x, y)) continue
      const rad = rMin + Math.pow(r(), 1.8) * (rMax - rMin)
      if (avoid && occ[occIdx(x, y)]) continue
      drop(x, y, rad, sag * (rad / rMax))
      if (avoid) {
        // big drops sweep up the mist around them
        for (let dy = -rad * 1.6; dy <= rad * 1.6; dy += 8) for (let dx = -rad * 1.6; dx <= rad * 1.6; dx += 8) occ[occIdx(x + dx, y + dy)] = 1
        for (let dy = -rad * 1.5; dy <= rad * 1.5; dy++)
          for (let dx = -rad * 1.5; dx <= rad * 1.5; dx++) {
            const i = wrap(Math.floor(y + dy)) * size + wrap(Math.floor(x + dx))
            fog[i] *= Math.min(1, Math.hypot(dx, dy) / (rad * 1.5)) * 0.6
          }
      }
    }
  }
  place(36, 8, 16, 0.3, true)
  place(520, 3, 6.5, 0.1, true)
  place(16000, 0.8, 2.6, 0, false)

  // ── encode: normals from the height field ────────────────────────────
  // Everything above is drawn with y pointing DOWN the glass (gravity);
  // texture rows run up (v = 0 at the bottom), so rows are flipped here.
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const o = (size - 1 - y) * size + x
      const hx = H[y * size + wrap(x + 1)] - H[y * size + wrap(x - 1)]
      const hy = H[wrap(y + 1) * size + x] - H[wrap(y - 1) * size + x]
      const nx = -hx * 0.5
      const ny = hy * 0.5 // flipped with the rows
      const l = Math.hypot(nx, ny, 1)
      data[o * 4] = Math.round((nx / l * 0.5 + 0.5) * 255)
      data[o * 4 + 1] = Math.round((ny / l * 0.5 + 0.5) * 255)
      data[o * 4 + 2] = H[i] > 0.05 ? 255 : 0
      // fog is grainy, never perfectly uniform
      data[o * 4 + 3] = Math.round(Math.max(0, Math.min(1, fog[i] * (0.75 + r() * 0.25))) * 255)
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.anisotropy = 4
  tex.colorSpace = THREE.NoColorSpace
  tex.needsUpdate = true
  return tex
}
