import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { INNER, STREAM_XZ } from '../lib/dims'
import { D } from './drinkState'

/*
  The falling ribbon of milk / pistachio / espresso / cream. A unit tube
  hanging from its top; the vertex shader narrows it as it accelerates and
  adds a travelling wobble so it reads as moving liquid, not a rod.
*/
export default function PourStream() {
  const mesh = useRef()
  const splash = useRef()
  const geom = useMemo(() => {
    const g = new THREE.CylinderGeometry(1, 1, 1, 28, 64, false)
    g.translate(0, -0.5, 0) // top at y=0, bottom at y=-1
    return g
  }, [])
  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uLen: { value: 1 }, uWobble: { value: 0.25 } }), [])
  const mat = useMemo(() => {
    const m = new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      roughness: 0.18,
      clearcoat: 0.7,
      clearcoatRoughness: 0.1,
      sheen: 0.4,
      envMapIntensity: 1.1,
    })
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, uniforms)
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime, uLen, uWobble;').replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float along = -position.y;            // 0 top → 1 bottom
         float worldAlong = along * uLen;
         // gravity thins the stream as it falls; it flares where it lands
         float thin = mix(1.0, 0.62, smoothstep(0.0, 3.0, worldAlong));
         float flare = 1.0 + smoothstep(0.93, 1.0, along) * 0.9;
         transformed.xz *= thin * flare;
         float w = sin(worldAlong * 7.0 - uTime * 16.0) * 0.18 + sin(worldAlong * 13.0 - uTime * 23.0) * 0.08;
         transformed.xz *= 1.0 + w * uWobble;
         transformed.x += sin(worldAlong * 2.2 - uTime * 3.0) * 0.004 * worldAlong;`
      )
    }
    m.customProgramCacheKey = () => 'stream'
    return m
  }, [uniforms])

  useFrame((_, dt) => {
    uniforms.uTime.value += Math.min(dt, 0.05)
    const s = D.stream
    const m = mesh.current
    if (!m) return
    const len = s.top - s.bottom
    m.visible = s.on && len > 0.01
    if (!m.visible) {
      if (splash.current) splash.current.visible = false
      return
    }
    const top = INNER.y0 + s.top
    m.position.set((D.streamXZ || STREAM_XZ)[0], top, (D.streamXZ || STREAM_XZ)[1])
    m.scale.set(s.radius, len, s.radius)
    uniforms.uLen.value = len
    uniforms.uWobble.value = s.wobble
    mat.color.copy(s.color)
    mat.roughness = s.kind === 3 ? 0.1 : 0.22
    // splash crown where the stream meets the surface
    const sp = splash.current
    if (sp) {
      const landed = s.bottom - (s.kind === 4 ? 0.0 : D.surface) < 0.05
      sp.visible = landed && s.kind !== 4
      sp.position.set((D.streamXZ || STREAM_XZ)[0], INNER.y0 + D.surface + 0.012, (D.streamXZ || STREAM_XZ)[1])
      const pulse = 1 + Math.sin(uniforms.uTime.value * 18) * 0.12
      sp.scale.set(s.radius * 3.2 * pulse, 1, s.radius * 3.2 * pulse)
      sp.material.color.copy(s.color)
    }
  })

  return (
    <>
      <mesh ref={mesh} geometry={geom} material={mat} visible={false} renderOrder={1} />
      <mesh ref={splash} rotation-x={-Math.PI / 2} visible={false}>
        <ringGeometry args={[0.55, 1, 32]} />
        <meshStandardMaterial roughness={0.3} transparent opacity={0.6} depthWrite={false} />
      </mesh>
    </>
  )
}
