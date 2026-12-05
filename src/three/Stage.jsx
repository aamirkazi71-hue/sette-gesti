import { useMemo, useEffect } from 'react'
import { useFrame } from '@react-three/fiber'
import { Environment, Lightformer, ContactShadows } from '@react-three/drei'
import * as THREE from 'three'
import { NOISE, LEAF_PARS } from '../lib/glsl'
import { makeLeafTexture } from '../lib/textures'

// Key light: low, warm afternoon sun from the upper left, as in the reference.
export const KEY_POS = new THREE.Vector3(-5.2, 6.2, 5.0)
export const KEY_DIR = KEY_POS.clone().multiplyScalar(-1).normalize()

// Uniforms shared by every surface that receives the leaf shadow.
export const sharedUniforms = {
  uTime: { value: 0 },
  uLeaf: { value: null },
  uLightDir: { value: KEY_DIR },
}

function patchSurface(material, { kind }) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sharedUniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorldP = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${NOISE}\n${LEAF_PARS}`)
      .replace(
        'vec4 diffuseColor = vec4( diffuse, opacity );',
        `vec4 diffuseColor = vec4( diffuse, opacity );
        ${
          kind === 'wall'
            ? `
          // soft pool of window light, falling off to the edges
          float pool = 1.0 - smoothstep(1.5, 9.5, length((vWorldP.xy - vec2(0.6, 1.2)) * vec2(0.55, 0.8)));
          diffuseColor.rgb *= mix(0.78, 1.04, pool);
          // faint plaster texture
          float pl = fbm(vWorldP * vec3(1.4, 1.4, 1.0));
          diffuseColor.rgb *= 1.0 + pl * 0.018;
          // the wall darkens a touch towards the horizon (bounce from the table)
          diffuseColor.rgb *= mix(0.97, 1.0, smoothstep(0.0, 1.2, vWorldP.y));`
            : `
          float pool = 1.0 - smoothstep(2.0, 11.0, length((vWorldP.xz - vec2(0.4, 0.5)) * vec2(0.45, 0.6)));
          diffuseColor.rgb *= mix(0.8, 1.03, pool);
          // honed limestone: fine grain + sparse darker fleck
          float g1 = fbm(vWorldP * vec3(3.0, 1.0, 3.0));
          float g2 = snoise(vWorldP * vec3(42.0, 1.0, 42.0));
          diffuseColor.rgb *= 1.0 + g1 * 0.025 - smoothstep(0.72, 0.95, g2) * 0.05;`
        }
        `
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        float leaf = leafShadow(vWorldP);
        reflectedLight.directDiffuse *= mix(${kind === 'wall' ? '0.18' : '0.25'}, 1.0, leaf);
        reflectedLight.directSpecular *= leaf;`
      )
  }
  material.customProgramCacheKey = () => 'surface-' + kind
}

export default function Stage({ quality = 1 }) {
  const leaf = useMemo(() => makeLeafTexture(quality > 0.6 ? 1024 : 512), [quality])
  useEffect(() => {
    sharedUniforms.uLeaf.value = leaf
    return () => leaf.dispose()
  }, [leaf])

  const wallMat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ color: '#cfc8bf', roughness: 0.96, metalness: 0 })
    patchSurface(m, { kind: 'wall' })
    return m
  }, [])
  const tableMat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ color: '#dcd7cf', roughness: 0.82, metalness: 0 })
    patchSurface(m, { kind: 'table' })
    return m
  }, [])

  useFrame((_, dt) => {
    sharedUniforms.uTime.value += Math.min(dt, 0.05)
  })

  return (
    <>
      <color attach="background" args={['#d4ccc0']} />

      {/* Wall */}
      <mesh position={[0, 7, -4.2]} material={wallMat} receiveShadow>
        <planeGeometry args={[46, 14]} />
      </mesh>
      {/* Table top: runs from the wall to behind the camera */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 6.8]} material={tableMat} receiveShadow>
        <planeGeometry args={[46, 22]} />
      </mesh>
      {/* Rounded table edge where it meets the wall (soft cove) */}
      <mesh position={[0, 0.02, -4.16]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.05, 0.05, 46, 8, 1, true, 0, Math.PI]} />
        <meshStandardMaterial color="#cfc7bb" roughness={1} />
      </mesh>

      {/* Lighting */}
      <hemisphereLight args={['#f4f0ea', '#bdb3a6', 0.35]} />
      <directionalLight
        position={KEY_POS.toArray()}
        intensity={1.75}
        color="#fff6ec"
        castShadow
        shadow-mapSize={[quality > 0.6 ? 2048 : 1024, quality > 0.6 ? 2048 : 1024]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
        shadow-radius={7}
        shadow-camera-left={-4}
        shadow-camera-right={4}
        shadow-camera-top={4}
        shadow-camera-bottom={-4}
        shadow-camera-near={1}
        shadow-camera-far={20}
      />
      <directionalLight position={[4, 3, 6]} intensity={0.35} color="#f3ece4" />

      {/* Procedural studio environment: a tall window on the left, a soft
          overhead and a faint warm bounce, which become the glass reflections. */}
      <Environment resolution={256} frames={1} environmentIntensity={0.55}>
        <color attach="background" args={['#b9ae9f']} />
        <Lightformer form="rect" intensity={3.2} color="#fff4e6" position={[-5, 2.5, 3]} rotation-y={Math.PI / 2.6} scale={[3.2, 6, 1]} />
        <Lightformer form="rect" intensity={1.4} color="#fffaf2" position={[0, 6, 0]} rotation-x={Math.PI / 2} scale={[8, 8, 1]} />
        <Lightformer form="rect" intensity={0.9} color="#f2e3cf" position={[5, 1.5, 2]} rotation-y={-Math.PI / 2.4} scale={[1.2, 5, 1]} />
        <Lightformer form="rect" intensity={0.5} color="#e8dccb" position={[0, -2, 4]} rotation-x={-Math.PI / 2.5} scale={[10, 3, 1]} />
      </Environment>

      <ContactShadows
        position={[0, 0.003, 0]}
        opacity={0.55}
        scale={5}
        blur={2.4}
        far={1.6}
        resolution={quality > 0.6 ? 512 : 256}
        color="#4a3a2a"
        frames={Infinity}
      />
    </>
  )
}
