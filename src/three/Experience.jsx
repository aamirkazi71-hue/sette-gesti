import { Suspense, useEffect, useRef, useState } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { PerformanceMonitor, AdaptiveEvents } from '@react-three/drei'
import * as THREE from 'three'
import gsap from 'gsap'
import Stage from './Stage'
import { Glass, Coaster } from './Glass'
import Liquid from './Liquid'
import Ice from './Ice'
import PourStream from './PourStream'
import { Cream } from './Toppings'
import PistachioCrumble from './PistachioCrumble'
import MatchaPowder from './MatchaPowder'
import BackdropWords from './BackdropWords'
import CameraRig from './CameraRig'
import DepthOfField from './DepthOfField'
import { computeDrink } from './drinkState'
import { motion, nextStop } from '../lib/scroll'
import { useStore } from '../store/useStore'
import { MILKS, SWEETNESS, STEP_COUNT } from '../data/steps'

// Runs first every frame: P + options → derived drink state.
// Option changes ease in (damped) so the drink morphs rather than snaps.
function DrinkDriver() {
  const sm = useRef({ shot: 0, sweet: 0, milk: new THREE.Color('#f3f0e8'), target: new THREE.Color() })
  useFrame((_, dt) => {
    const s = useStore.getState()
    const o = sm.current
    const k = 1 - Math.exp(-Math.min(dt, 0.1) * 3.2)
    o.shot += ((s.extraShot ? 1 : 0) - o.shot) * k
    o.sweet += (SWEETNESS.indexOf(s.sweetness) / 2 - o.sweet) * k
    o.target.set(MILKS.find((m) => m.key === s.milk)?.color || '#f3f0e8')
    o.milk.lerp(o.target, k)
    computeDrink(motion.P, { crumble: s.crumble, shot: o.shot, sweet: o.sweet, milkColor: o.milk })
  })
  return null
}

// Mounts only once everything above it in the Suspense boundary (the baked
// simulation atlases included) has loaded; lets the loader hand over.
function Ready({ onReady }) {
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => onReady?.()))
    return () => cancelAnimationFrame(id)
  }, [onReady])
  return null
}

// decided once: re-simulating the powder on a quality change would hitch
const SMALL_SCREEN = typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) < 600
const POWDER_COUNT = SMALL_SCREEN ? 2600 : 5200

function Drink({ quality, groupScale }) {
  const group = useRef()
  const size = useStore((s) => s.size)

  // 16 oz grows the whole glass; animate it like a product swap.
  useEffect(() => {
    const target = size === '16' ? 1.08 : 1
    const o = { v: groupScale.current }
    const tw = gsap.to(o, {
      v: target,
      duration: 1.1,
      ease: 'expo.inOut',
      onUpdate: () => {
        groupScale.current = o.v
        group.current?.scale.setScalar(o.v)
      },
    })
    return () => tw.kill()
  }, [size, groupScale])

  const onOver = (e) => {
    e.stopPropagation()
    useStore.setState({ hoverGlass: true })
    document.body.style.cursor = 'none'
  }
  const onOut = () => {
    useStore.setState({ hoverGlass: false })
    document.body.style.cursor = ''
  }
  const onClick = (e) => {
    e.stopPropagation()
    const s = useStore.getState()
    if (s.ordered) return
    if (s.stop < STEP_COUNT) nextStop()
  }

  return (
    <group ref={group}>
      <Coaster quality={quality} />
      <Liquid quality={quality} />
      <Cream quality={quality} />
      <PistachioCrumble small={SMALL_SCREEN} />
      <Ice quality={quality} />
      <MatchaPowder count={POWDER_COUNT} />
      <PourStream />
      <Glass quality={quality} onPointerOver={onOver} onPointerOut={onOut} onClick={onClick} />
    </group>
  )
}

export default function Experience({ fontsReady, onReady }) {
  const [dpr, setDpr] = useState(() => Math.min(window.devicePixelRatio, 1.75))
  const isSmall = typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) < 600
  const [quality, setQuality] = useState(isSmall ? 0.5 : 1)
  const groupScale = useRef(1)
  if (import.meta.env.DEV) window.__quality = { quality, dpr }

  return (
    <Canvas
      shadows
      dpr={dpr}
      camera={{ fov: 30, near: 0.1, far: 60, position: [0, 1.6, 9] }}
      gl={{
        antialias: true,
        powerPreference: 'high-performance',
        toneMapping: THREE.NeutralToneMapping,
        toneMappingExposure: 1.0,
      }}
      onCreated={({ gl }) => {
        gl.shadowMap.type = THREE.PCFShadowMap
      }}
      style={{ touchAction: 'pan-y' }}
    >
      <PerformanceMonitor
        bounds={() => [42, 58]}
        flipflops={3}
        onDecline={() => {
          // ignore hitches while shaders compile / the intro plays / the tab is hidden
          if (!useStore.getState().loaded || motion.intro < 1 || document.hidden) return
          setDpr((d) => Math.max(1, d - 0.25))
          setQuality((q) => Math.max(0.5, q - 0.5))
        }}
        onIncline={() => {
          setDpr((d) => Math.min(window.devicePixelRatio, 1.75, d + 0.25))
          if (!isSmall) setQuality(1)
        }}
      />
      <AdaptiveEvents />
      <DrinkDriver />
      <Suspense fallback={null}>
        <Stage quality={quality} />
        <BackdropWords fontsReady={fontsReady} />
        <Drink quality={quality} groupScale={groupScale} />
        <Ready onReady={onReady} />
      </Suspense>
      <CameraRig groupScale={groupScale} />
      <DepthOfField enabled={quality > 0.6} />
    </Canvas>
  )
}
