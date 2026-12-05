// World dimensions (1 unit ≈ 6 cm). Shared by every 3D component.
export const COASTER = { r: 1.1, h: 0.11 }
export const GLASS = {
  H: 2.2, // outer height
  rB: 0.6, // outer radius at the foot
  rT: 0.68, // outer radius at the lip
  wall: 0.042,
  base: 0.24, // solid foot
}
export const INNER = {
  y0: COASTER.h + GLASS.base, // world y of the inner floor
  H: GLASS.H - GLASS.base,
  rB: GLASS.rB - GLASS.wall,
  rT: GLASS.rT - GLASS.wall,
}
export const innerRadiusAt = (h) => INNER.rB + (INNER.rT - INNER.rB) * (h / INNER.H)

// Liquid layer heights above the inner floor.
export const LAYERS = { milk: 0.98, matcha: 0.12, espresso: 0.38, cream: 0.34, dome: 0.24 }
// Where every stream meets the surface: a gap between the floating ice cubes.
// sim/dye_bake.py injects its dye at the same point.
export const STREAM_XZ = [0.0, -0.26]
// Within a pour gesture: the stream meets the surface at this local
// progress and lets go at this one. Liquid is delivered at a constant rate
// in between (web level, ice track and both bakes all use this).
export const POUR_IMPACT = 0.16
export const POUR_RELEASE = 0.84

// Pure helpers for timeline maths.
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)
export const seg = (v, a, b) => clamp01((v - a) / (b - a))
export const smooth = (t) => t * t * (3 - 2 * t)
export const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3)
export const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
export const easeInQuad = (t) => t * t
export const easeOutBounce = (x) => {
  const n1 = 7.5625
  const d1 = 2.75
  if (x < 1 / d1) return n1 * x * x
  if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75
  if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375
  return n1 * (x -= 2.625 / d1) * x + 0.984375
}
export const lerp = (a, b, t) => a + (b - a) * t

// Local progress of pour step i given global P.
export const stepP = (P, i) => clamp01(P - i)
// How "filled" step i is: the pour happens over the first ~70% of the gesture.
export const fillOf = (P, i) => easeInOutCubic(seg(stepP(P, i), 0.1, 0.72))
