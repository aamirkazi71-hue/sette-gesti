import * as THREE from 'three'

// Deterministic PRNG so the composition is identical on every load.
export function rng(seed = 1) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/*
  Leaf shadow gobo, drawn once into a canvas: slender olive-like leaves on
  arching stems plus two soft window-mullion bands. White = lit, dark = shade.
  It is blurred heavily because the leaves sit far from the wall.
*/
export function makeLeafTexture(size = 1024) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, size, size)
  const r = rng(7)
  const S = size

  const layer = document.createElement('canvas')
  layer.width = layer.height = size
  const l = layer.getContext('2d')
  l.fillStyle = '#000'
  l.strokeStyle = '#000'

  const branch = (x0, y0, ang, len, leafLen, count, bend) => {
    let x = x0
    let y = y0
    let a = ang
    l.lineWidth = S * 0.004
    for (let i = 0; i < count; i++) {
      const step = len / count
      const nx = x + Math.cos(a) * step
      const ny = y + Math.sin(a) * step
      l.beginPath()
      l.moveTo(x, y)
      l.lineTo(nx, ny)
      l.stroke()
      for (const side of [-1, 1]) {
        if (r() < 0.15) continue
        const la = a + side * (0.55 + r() * 0.5)
        const ll = leafLen * (0.7 + r() * 0.5)
        l.save()
        l.translate(nx, ny)
        l.rotate(la)
        l.beginPath()
        l.ellipse(ll * 0.5, 0, ll * 0.5, ll * (0.11 + r() * 0.05), 0, 0, Math.PI * 2)
        l.fill()
        l.restore()
      }
      x = nx
      y = ny
      a += bend + (r() - 0.5) * 0.18
    }
  }

  // Foliage mass in the upper-left of the gobo (falls on the upper-left wall).
  for (let k = 0; k < 9; k++) {
    branch(
      S * (-0.05 + r() * 0.3),
      S * (-0.05 + r() * 0.35),
      0.35 + r() * 0.9,
      S * (0.25 + r() * 0.25),
      S * (0.05 + r() * 0.03),
      9,
      0.05 * (r() - 0.3)
    )
  }
  // A few stray sprigs reaching toward the centre of the wall.
  for (let k = 0; k < 4; k++) {
    branch(S * (0.25 + r() * 0.2), S * (0.05 + r() * 0.15), 0.9 + r() * 0.5, S * 0.18, S * 0.045, 6, 0.04)
  }
  // Leaves that fall onto the front-left of the table.
  for (let k = 0; k < 5; k++) {
    branch(S * (0.45 + r() * 0.2), S * (0.7 + r() * 0.2), -0.4 + r() * 0.6, S * 0.22, S * 0.05, 7, -0.03)
  }

  // Composite with blur (distance from the wall softens everything).
  g.filter = `blur(${Math.round(S * 0.007)}px)`
  g.globalAlpha = 0.85
  g.drawImage(layer, 0, 0)
  g.filter = `blur(${Math.round(S * 0.016)}px)`
  g.globalAlpha = 0.55
  g.drawImage(layer, 0, 0)
  g.globalAlpha = 1

  // Window mullions: two broad diagonal bands.
  g.filter = `blur(${Math.round(S * 0.03)}px)`
  g.fillStyle = 'rgba(0,0,0,0.55)'
  g.save()
  g.translate(S * 0.62, S * 0.8)
  g.rotate(-0.55)
  g.fillRect(-S * 0.6, -S * 0.03, S * 1.2, S * 0.06)
  g.fillRect(-S * 0.6, S * 0.12, S * 1.2, S * 0.035)
  g.restore()
  g.filter = 'none'

  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping
  tex.colorSpace = THREE.NoColorSpace
  tex.needsUpdate = true
  return tex
}

/*
  The big editorial words that stand behind the glass. Fill goes into the
  green channel and the hairline outline into the red channel, so a single
  texture lets the shader draw the word outline-first, then flood it.
*/
export function makeWordTexture(word, { fontSize = 360 } = {}) {
  const font = `italic 400 ${fontSize}px "Instrument Serif", "Times New Roman", serif`
  const measure = document.createElement('canvas').getContext('2d')
  measure.font = font
  const m = measure.measureText(word)
  const pad = fontSize * 0.25
  const w = Math.ceil(m.width + pad * 2)
  const h = Math.ceil(fontSize * 1.35)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')
  g.fillStyle = '#000'
  g.fillRect(0, 0, w, h)
  g.font = font
  g.textBaseline = 'alphabetic'
  const base = h * 0.76
  g.globalCompositeOperation = 'lighter'
  g.fillStyle = 'rgb(0,255,0)'
  g.fillText(word, pad, base)
  g.lineWidth = fontSize * 0.0075
  g.strokeStyle = 'rgb(255,0,0)'
  g.strokeText(word, pad, base)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.NoColorSpace
  tex.anisotropy = 8
  tex.generateMipmaps = true
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.needsUpdate = true
  return { tex, aspect: w / h, padFrac: pad / w }
}
