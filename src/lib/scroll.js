import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Lenis from 'lenis'
import { STEP_COUNT } from '../data/steps'
import { useStore } from '../store/useStore'

gsap.registerPlugin(ScrollTrigger)

/*
  `motion` is the single source of truth for everything time-based in the
  scene. The GSAP master timeline (scrubbed by scroll) writes into it; the
  R3F components read it every frame. Every visual state is a pure function
  of motion.P, so scrolling backwards un-pours the drink cleanly.

  P = 0 … 7   stop i = "ready to pour step i", stop 7 = composed
*/
export const motion = {
  P: 0,
  cam: { x: 0, y: 1.42, z: 7.6, tx: 0, ty: 1.16, tz: 0, fov: 30 },
  serve: 0, // 0..1 serving close-up (driven by order state, not scroll)
  intro: 0, // 0..1 loader reveal
  pointer: { x: 0, y: 0 },
}

if (typeof window !== 'undefined' && import.meta.env.DEV) window.__motion = motion

// Camera choreography: one key per stop. Gentle orbits that alternate sides
// and breathe in and out, like the reference's slow handheld-free dolly.
export const CAM_KEYS = [
  { x: 0.0, y: 1.42, z: 7.6, tx: 0.0, ty: 1.16, tz: 0, fov: 30 }, // 0 ice
  { x: 0.55, y: 1.5, z: 7.2, tx: 0.05, ty: 1.18, tz: 0, fov: 30 }, // 1 milk
  { x: -0.35, y: 1.38, z: 6.5, tx: 0.0, ty: 1.2, tz: 0, fov: 30 }, // 2 matcha
  { x: -0.95, y: 1.62, z: 6.9, tx: -0.05, ty: 1.22, tz: 0, fov: 30 }, // 3 espresso
  { x: 0.25, y: 1.52, z: 6.6, tx: 0.0, ty: 1.3, tz: 0, fov: 30 }, // 4 tiramisu
  { x: 0.0, y: 1.6, z: 6.9, tx: 0.0, ty: 1.32, tz: 0, fov: 30 }, // 5 matcha powder
  { x: 0.85, y: 1.78, z: 6.4, tx: 0.0, ty: 1.36, tz: 0, fov: 30 }, // 6 crunch
  { x: 0.3, y: 1.6, z: 8.3, tx: 0.82, ty: 1.24, tz: 0, fov: 30 }, // 7 composed
]
export const SERVE_KEY = { x: 0.3, y: 2.05, z: 5.9, tx: 0.62, ty: 1.62, tz: 0, fov: 30 }

let lenis = null
let trigger = null
let programmatic = false
let snapTimer = 0
let lastDir = 1

const reduceMotion =
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
export const prefersReducedMotion = () => reduceMotion

export function initScroll(trackEl) {
  lenis = new Lenis({
    lerp: reduceMotion ? 1 : 0.085,
    smoothWheel: !reduceMotion,
    wheelMultiplier: 0.9,
    touchMultiplier: 1.4,
  })
  lenis.on('scroll', (e) => {
    ScrollTrigger.update()
    if (e.direction) lastDir = e.direction
    scheduleSnap()
  })
  const raf = (t) => lenis.raf(t * 1000)
  gsap.ticker.add(raf)
  gsap.ticker.lagSmoothing(0)

  // Master timeline: P runs linearly; camera keys ease between stops.
  // (store sync lives on the timeline so it also fires while scrub catches up)
  const tl = gsap.timeline({ paused: true, onUpdate: syncStore })
  tl.to(motion, { P: STEP_COUNT, duration: STEP_COUNT, ease: 'none' }, 0)
  for (let i = 0; i < STEP_COUNT; i++) {
    tl.to(motion.cam, { ...CAM_KEYS[i + 1], duration: 1, ease: 'power2.inOut' }, i)
  }

  trigger = ScrollTrigger.create({
    trigger: trackEl,
    start: 'top top',
    end: 'bottom bottom',
    scrub: reduceMotion ? true : 0.35,
    animation: tl,
  })

  const stopUser = () => {
    programmatic = false
  }
  window.addEventListener('wheel', stopUser, { passive: true })
  window.addEventListener('touchstart', stopUser, { passive: true })
  window.addEventListener('keydown', onKey)

  return () => {
    gsap.ticker.remove(raf)
    trigger?.kill()
    tl.kill()
    lenis.destroy()
    window.removeEventListener('wheel', stopUser)
    window.removeEventListener('touchstart', stopUser)
    window.removeEventListener('keydown', onKey)
  }
}

function syncStore() {
  const P = motion.P
  const stop = Math.round(P)
  const atRest = Math.abs(P - stop) < 0.06
  const s = useStore.getState()
  if (s.stop !== stop || s.atRest !== atRest) useStore.setState({ stop, atRest })
}

function scrollPosFor(stop) {
  if (!trigger) return 0
  return trigger.start + ((trigger.end - trigger.start) * stop) / STEP_COUNT
}

// Park the scroll on a stop once the user lets go, biased toward the
// direction they were travelling so a nudge always completes the gesture.
function scheduleSnap() {
  clearTimeout(snapTimer)
  if (programmatic) return
  snapTimer = setTimeout(() => {
    if (programmatic || !trigger) return
    const P = motion.P
    const base = Math.floor(P)
    const frac = P - base
    if (frac < 0.01 || frac > 0.99) return
    const target = lastDir > 0 ? (frac > 0.16 ? base + 1 : base) : frac < 0.84 ? base : base + 1
    goToStop(Math.min(STEP_COUNT, Math.max(0, target)), { snap: true })
  }, 170)
}

export function goToStop(stop, { snap = false, immediate = false, onDone } = {}) {
  if (!lenis) return
  const target = Math.max(0, Math.min(STEP_COUNT, stop))
  const dist = Math.abs(target - motion.P)
  programmatic = true
  clearTimeout(snapTimer)
  lenis.scrollTo(scrollPosFor(target), {
    immediate: immediate || reduceMotion,
    duration: snap ? 0.9 + dist * 1.3 : Math.min(5.5, 1.1 + dist * 2.1),
    easing: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    lock: !snap,
    force: true,
    onComplete: () => {
      programmatic = false
      onDone?.()
    },
  })
}

// dev helper: jump to a fractional position, e.g. __seek(2.4)
if (typeof window !== 'undefined' && import.meta.env.DEV) {
  window.__seek = (p) => {
    programmatic = true
    lenis?.scrollTo(scrollPosFor(p), { immediate: true, force: true })
    setTimeout(() => (programmatic = false), 1200)
  }
}

export function nextStop() {
  goToStop(Math.floor(motion.P + 0.06) + 1)
}

function onKey(e) {
  if (e.target && /input|textarea|select/i.test(e.target.tagName)) return
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === ' ' || e.key === 'PageDown') {
    e.preventDefault()
    nextStop()
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
    e.preventDefault()
    goToStop(Math.ceil(motion.P - 0.06) - 1)
  }
}

export function setScrollLocked(locked) {
  if (!lenis) return
  locked ? lenis.stop() : lenis.start()
}
