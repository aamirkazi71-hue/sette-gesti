import { useMemo, forwardRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { GLASS, COASTER, seg, smooth } from '../lib/dims'
import { NOISE } from '../lib/glsl'
import { makeCondensationTexture } from '../lib/condensation'
import { D } from './drinkState'

// Heavy-bottomed highball tumbler, lathed from a closed profile so it has
// real wall thickness, a rolled lip and a thick refracting foot.
function glassProfile() {
  const { H, rB, rT, wall, base } = GLASS
  const pts = []
  const arc = (cx, cy, r, a0, a1, n) => {
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n
      pts.push(new THREE.Vector2(cx + Math.cos(a) * r, cy + Math.sin(a) * r))
    }
  }
  pts.push(new THREE.Vector2(0.0001, 0.006))
  pts.push(new THREE.Vector2(rB - 0.18, 0.0))
  // foot edge (slightly chamfered ring the glass stands on)
  arc(rB - 0.035, 0.035, 0.035, -Math.PI / 2, 0, 6)
  // straight, gently flared outer wall
  const steps = 14
  for (let i = 1; i < steps; i++) {
    const t = i / steps
    pts.push(new THREE.Vector2(rB + (rT - rB) * t, 0.035 + (H - 0.05) * t))
  }
  // rolled lip
  arc(rT - wall / 2, H - wall / 2, wall / 2, 0, Math.PI, 8)
  // inner wall going down
  const irT = rT - wall
  const irB = rB - wall
  for (let i = 1; i < steps; i++) {
    const t = i / steps
    pts.push(new THREE.Vector2(irT + (irB - irT) * t, H - wall / 2 - (H - wall / 2 - base - 0.06) * t))
  }
  // inner floor with a soft radius and a faint dome (the "punt")
  arc(irB - 0.06, base + 0.06, 0.06, 0, -Math.PI / 2, 6)
  pts.push(new THREE.Vector2(0.25, base + 0.006))
  pts.push(new THREE.Vector2(0.0001, base + 0.02))
  return pts
}

export const Glass = forwardRef(function Glass({ quality = 1, ...props }, ref) {
  const geom = useMemo(() => {
    const g = new THREE.LatheGeometry(glassProfile(), quality > 0.6 ? 96 : 56)
    g.computeVertexNormals()
    return g
  }, [quality])

  const uniforms = useMemo(
    () => ({ uDrops: { value: makeCondensationTexture(1024) }, uCond: { value: 0 }, uCondTop: { value: 0 } }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  const mat = useMemo(() => {
    const m = new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      transmission: 1,
      thickness: 0.55,
      roughness: 0.035,
      ior: 1.52,
      metalness: 0,
      specularIntensity: 1,
      specularColor: new THREE.Color('#ffffff'),
      envMapIntensity: 1.35,
      attenuationColor: new THREE.Color('#eef6f1'),
      attenuationDistance: 3.2,
      clearcoat: 0.6,
      clearcoatRoughness: 0.05,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    })
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, uniforms)
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGP;\nvarying vec3 vGN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGP = position;\nvGN = normal;')
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform sampler2D uDrops;
           uniform float uCond, uCondTop;
           varying vec3 vGP;
           varying vec3 vGN;
           ${NOISE}`
        )
        // sample condensation once, before roughness is used
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           float gTh = atan(vGP.z, vGP.x);
           // outer wall only (the lathe's outer normals point away from the axis)
           float gOuter = smoothstep(0.2, 0.6, dot(normalize(vGN.xz + 1e-5), normalize(vGP.xz + 1e-5)));
           float gEdge = snoise(vec3(gTh * 1.6, vGP.y * 3.0, 2.0)) * 0.08;
           float cdMask = gOuter * uCond
             * smoothstep(0.05, 0.12, vGP.y)
             * (1.0 - smoothstep(uCondTop - 0.1 + gEdge, uCondTop + 0.04 + gEdge, vGP.y));
           vec4 cd = texture2D(uDrops, vec2(gTh / 6.2831853 * 3.0, vGP.y / 1.34));
           float cdFog = cd.a * cdMask;
           float cdDrop = cd.b * cdMask;
           // mist scatters (rough), drops are clear lenses (smooth)
           roughnessFactor = mix(roughnessFactor, 0.3, cdFog * (1.0 - cd.b));`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
           {
             vec3 gT = normalize((viewMatrix * vec4(-sin(gTh), 0.0, cos(gTh), 0.0)).xyz);
             vec3 gB = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
             vec2 nn = cd.rg * 2.0 - 1.0;
             // hand-blown waviness: barely there, but it breaks perfect reflections
             vec2 wav = vec2(snoise(vGP * vec3(2.0, 7.0, 2.0)), snoise(vGP * vec3(2.0, 7.0, 2.0) + 9.1)) * 0.012;
             normal = normalize(normal + (gT * (nn.x * 1.7 * cdMask + wav.x) + gB * (nn.y * 1.7 * cdMask + wav.y)));
           }`
        )
        .replace(
          '#include <lights_physical_fragment>',
          `#include <lights_physical_fragment>
           #ifdef USE_CLEARCOAT
             material.clearcoat *= 1.0 - cdFog * 0.85;
           #endif`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           // the mist itself catches the room light: a faint milky veil
           totalEmissiveRadiance += vec3(0.05, 0.05, 0.048) * cdFog * (1.0 - cd.b);`
        )
    }
    m.customProgramCacheKey = () => 'glass-cond-v1'
    return m
  }, [uniforms])

  // Cold drink → the glass fogs up below the liquid line, from the ice on.
  useFrame(() => {
    uniforms.uCond.value = smooth(seg(D.P, 0.35, 2.4))
    uniforms.uCondTop.value = GLASS.base + Math.max(0.35, D.surface + D.creamH * 0.5) + 0.1
  })

  return (
    <>
      <mesh ref={ref} geometry={geom} material={mat} position={[0, COASTER.h, 0]} renderOrder={2} {...props} />
      {/* depth only, drawn last: gives the lens pass the glass's own depth
          (the transmissive glass itself doesn't write depth) */}
      <mesh geometry={geom} position={[0, COASTER.h, 0]} renderOrder={999} raycast={() => null}>
        <meshBasicMaterial colorWrite={false} depthWrite transparent />
      </mesh>
    </>
  )
})

// Honed-stone coaster with a rounded edge and a faint concentric grain.
export function Coaster({ quality = 1 }) {
  const geom = useMemo(() => {
    const { r, h } = COASTER
    const pts = [new THREE.Vector2(0.0001, 0)]
    const e = 0.04
    pts.push(new THREE.Vector2(r - e, 0))
    for (let i = 0; i <= 6; i++) {
      const a = -Math.PI / 2 + (Math.PI / 2) * (i / 6)
      pts.push(new THREE.Vector2(r - e + Math.cos(a) * e, e + Math.sin(a) * e))
    }
    for (let i = 0; i <= 6; i++) {
      const a = (Math.PI / 2) * (i / 6)
      pts.push(new THREE.Vector2(r - e + Math.cos(a) * e, h - e + Math.sin(a) * e))
    }
    pts.push(new THREE.Vector2(0.0001, h))
    const g = new THREE.LatheGeometry(pts, quality > 0.6 ? 96 : 48)
    g.computeVertexNormals()
    return g
  }, [quality])

  const mat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ color: '#efebe4', roughness: 0.78, metalness: 0 })
    m.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vP;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvP = position;')
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vP;\n${NOISE}`)
        .replace(
          'vec4 diffuseColor = vec4( diffuse, opacity );',
          `vec4 diffuseColor = vec4( diffuse, opacity );
           float g = fbm(vP * vec3(6.0, 6.0, 6.0));
           float speck = smoothstep(0.78, 0.95, snoise(vP * 60.0));
           diffuseColor.rgb *= 1.0 + g * 0.03 - speck * 0.06;`
        )
    }
    m.customProgramCacheKey = () => 'coaster'
    return m
  }, [])

  return <mesh geometry={geom} material={mat} castShadow receiveShadow />
}
