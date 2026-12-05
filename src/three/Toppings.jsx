import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { INNER } from '../lib/dims'
import { NOISE } from '../lib/glsl'
import { D } from './drinkState'
import { lumpTexture } from './foamField'

const CREAM_R = 1 // geometry is unit radius; scaled per-height in the shader

/* ─────────────────────────── Tiramisu cream ─────────────────────────────
   Lathed: a body (y 0→1) plus an elliptical dome (y 1→2). The vertex
   shader maps those to real heights, follows the glass taper and adds the
   lumpy, spoon-laid texture of whipped mascarpone. Cocoa is painted on in
   the fragment shader as a fine, uneven dusting.                         */
function creamGeometry(seg = 72) {
  const pts = [new THREE.Vector2(0.0001, 0)]
  pts.push(new THREE.Vector2(CREAM_R, 0))
  for (let i = 1; i <= 8; i++) pts.push(new THREE.Vector2(CREAM_R, i / 8))
  for (let i = 1; i <= 16; i++) {
    const d = i / 16
    const rf = Math.sqrt(Math.max(0, 1 - d * d))
    pts.push(new THREE.Vector2(Math.max(0.0001, rf * CREAM_R), 1 + d))
  }
  const g = new THREE.LatheGeometry(pts, seg)
  g.computeVertexNormals()
  return g
}

export function Cream({ quality = 1 }) {
  const mesh = useRef()
  const geom = useMemo(() => creamGeometry(quality > 0.6 ? 80 : 48), [quality])
  const uniforms = useMemo(
    () => ({
      uBodyH: { value: 0 },
      uDomeH: { value: 0 },
      uBase: { value: 0 },
      uCocoa: { value: 0 },
      uRB: { value: INNER.rB - 0.008 },
      uRT: { value: INNER.rT - 0.008 },
      uIH: { value: INNER.H },
      uLump: { value: lumpTexture },
    }),
    []
  )
  const mat = useMemo(() => {
    const m = new THREE.MeshPhysicalMaterial({ color: '#f2e8d2', roughness: 0.62, sheen: 0.6, sheenColor: new THREE.Color('#fff7e8'), sheenRoughness: 0.6 })
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, uniforms)
      s.vertexShader = s.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uBodyH, uDomeH, uBase, uRB, uRT, uIH;
           uniform sampler2D uLump;
           varying vec3 vP; varying float vDome; varying float vY;
           ${NOISE}`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float isDome = step(1.0001, position.y);
           float y = position.y <= 1.0 ? position.y * uBodyH : uBodyH + (position.y - 1.0) * uDomeH;
           float r = mix(uRB, uRT, clamp((uBase + y) / uIH, 0.0, 1.0));
           transformed.xz *= r;
           // shared with the powder collision (foamField.js)
           float lump = texture2D(uLump, position.xz * 0.5 + 0.5).r;
           transformed.y = y + isDome * lump * smoothstep(0.0, 0.2, uDomeH) * (position.y - 1.0 + 0.15);
           // the cream's underside is never a clean line: it sags into the
           // coffee in soft lobes (strongest at the very bottom ring)
           float ang = atan(position.z, position.x);
           float lobe = snoise(vec3(cos(ang) * 1.6, sin(ang) * 1.6, 7.0)) * 0.6 + snoise(vec3(cos(ang) * 4.0, sin(ang) * 4.0, 2.0)) * 0.4;
           transformed.y -= (1.0 - smoothstep(0.0, 0.3, position.y)) * (0.035 + 0.03 * lobe) * smoothstep(0.02, 0.1, uBodyH);
           vP = position; vDome = isDome * (position.y - 1.0); vY = y;`
        )
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uCocoa, uBodyH;
           varying vec3 vP; varying float vDome; varying float vY;
           ${NOISE}
           // F1 cellular noise + the winning cell's hash (microfoam bubbles)
           vec2 cell3(vec3 p) {
             vec3 i = floor(p); vec3 f = fract(p);
             float d = 8.0; float h = 0.0;
             for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
               vec3 g = vec3(float(x), float(y), float(z));
               vec3 c = i + g;
               vec3 o = fract(sin(vec3(dot(c, vec3(127.1, 311.7, 74.7)), dot(c, vec3(269.5, 183.3, 246.1)), dot(c, vec3(113.5, 271.9, 124.6)))) * 43758.5453);
               vec3 r = g + o - f;
               float dd = dot(r, r);
               if (dd < d) { d = dd; h = o.x; }
             }
             return vec2(sqrt(d), h);
           }`
        )
        .replace(
          'vec4 diffuseColor = vec4( diffuse, opacity );',
          `vec4 diffuseColor = vec4( diffuse, opacity );
           vec3 c = diffuse;
           // a faintly golden underside where it sits on the coffee
           c = mix(vec3(0.84, 0.72, 0.53), c, smoothstep(0.0, 0.07, vY));
           c *= 1.0 + snoise(vP * 14.0) * 0.015;
           // microfoam: dense fine pores everywhere, bigger open bubbles
           // clustered where the cream meets the coffee and the glass
           float near = 1.0 - smoothstep(0.0, 0.09, vY);
           vec2 b1 = cell3(vP * 46.0);
           vec2 b2 = cell3(vP * 17.0 + 3.0);
           float pore = (1.0 - smoothstep(0.18, 0.34, b1.x)) * step(0.45, b1.y);
           float big = (1.0 - smoothstep(0.22, 0.42, b2.x)) * step(0.72 - near * 0.4, b2.y);
           float rim = smoothstep(0.16, 0.3, b2.x) * (1.0 - smoothstep(0.3, 0.44, b2.x));
           c *= 1.0 - pore * 0.07 - big * (0.12 + 0.1 * near);
           c += rim * big * 0.05;
           float top = max(step(0.001, vDome), smoothstep(uBodyH - 0.025, uBodyH, vY));
           // the fine fraction of the sifted matcha: a thin, uneven film the
           // instanced grains (MatchaPowder) pile up on
           float cover = smoothstep(-0.35, 0.25, fbm(vP * 5.0) + (uCocoa - 0.6) * 1.6);
           float speck = snoise(vP * 120.0) * 0.5 + 0.5;
           vec3 powder = mix(vec3(0.36, 0.49, 0.16), vec3(0.6, 0.7, 0.33), speck);
           c = mix(c, powder, top * cover * uCocoa * (0.55 + 0.25 * speck));
           diffuseColor.rgb = c;`
        )
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.95, uCocoa * step(0.001, vDome));')
    }
    m.customProgramCacheKey = () => 'cream-v3'
    return m
  }, [uniforms])

  useFrame(() => {
    const vis = D.creamH > 0.004
    if (!mesh.current) return
    mesh.current.visible = vis
    if (!vis) return
    uniforms.uBodyH.value = D.creamH
    uniforms.uDomeH.value = D.domeH
    uniforms.uBase.value = D.surface
    uniforms.uCocoa.value = D.cocoa
    mesh.current.position.y = INNER.y0 + D.surface - 0.004
  })

  return <mesh ref={mesh} geometry={geom} material={mat} visible={false} />
}
