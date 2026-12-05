import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { STEPS } from '../data/steps'
import { makeWordTexture } from '../lib/textures'
import { motion } from '../lib/scroll'
import { seg, smooth } from '../lib/dims'

/*
  The giant italic words ("on ice", "pistachio", "espresso" …) live in the
  3D scene between the wall and the glass. They are drawn in the opaque pass
  with real alpha blending (CustomBlending), so the transmission buffer sees
  them and the glass genuinely refracts the type, as in the reference.

  Choreography per word: a hairline outline writes on left→right, the fill
  floods in behind it while the ingredient pours, then the word wipes away.
*/
const vert = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`
const frag = /* glsl */ `
uniform sampler2D uTex;
uniform vec3 uColor;
uniform float uIn, uFill, uOut, uOpacity, uPad, uOutlineOnly;
varying vec2 vUv;
float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
void main(){
  vec2 t = texture2D(uTex, vUv).rg;
  float x = (vUv.x - uPad) / (1.0 - 2.0 * uPad);
  // soft, slightly ragged write-on fronts
  float wob = (hash(floor(vUv * vec2(18.0, 5.0))) - 0.5) * 0.03;
  float fIn = uIn * 1.25 - 0.12;
  float outline = 1.0 - smoothstep(fIn - 0.1, fIn + wob, x);
  float fFill = uFill * 1.3 - 0.15;
  float fill = 1.0 - smoothstep(fFill - 0.18, fFill + wob, x);
  float fOut = uOut * 1.3 - 0.15;
  float keep = smoothstep(fOut - 0.14, fOut + wob, x);
  float aOutline = t.r * outline * 0.85;
  float aFill = t.g * fill * mix(0.68, 0.0, uOutlineOnly);
  float a = max(aOutline, aFill) * keep * uOpacity;
  if (a < 0.003) discard;
  gl_FragColor = vec4(uColor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

function Word({ word, color, index, outlineOnly, fontsReady }) {
  const mesh = useRef()
  const data = useMemo(() => (fontsReady ? makeWordTexture(word) : null), [word, fontsReady])
  useEffect(() => () => data?.tex.dispose(), [data])
  const viewport = useThree((s) => s.size)

  const mat = useMemo(() => {
    if (!data) return null
    return new THREE.ShaderMaterial({
      uniforms: {
        uTex: { value: data.tex },
        uColor: { value: new THREE.Color(color) },
        uIn: { value: 0 },
        uFill: { value: 0 },
        uOut: { value: 0 },
        uOpacity: { value: 1 },
        uPad: { value: data.padFrac },
        uOutlineOnly: { value: outlineOnly ? 1 : 0 },
      },
      vertexShader: vert,
      fragmentShader: frag,
      transparent: false, // stay in the opaque list → visible to transmission
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendEquation: THREE.AddEquation,
      // keep the framebuffer opaque, or the page shows through the canvas
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      toneMapped: true,
    })
  }, [data, color, outlineOnly])

  useFrame(() => {
    const m = mesh.current
    if (!m || !mat) return
    const P = motion.P
    let vIn, vFill, vOut
    if (index === 'enjoy') {
      vIn = seg(motion.serve, 0.15, 0.75)
      vFill = seg(motion.serve, 0.35, 1)
      vOut = 0
    } else {
      const i = index
      vIn = i === 0 ? motion.intro : seg(P, i - 0.5, i - 0.04)
      vFill = seg(P, i + 0.02, i + 0.5)
      vOut = Math.max(seg(P, i + 0.6, i + 0.9), seg(motion.serve, 0, 0.3))
    }
    const vis = vIn > 0.001 && vOut < 0.999
    m.visible = vis
    if (!vis) return
    mat.uniforms.uIn.value = smooth(vIn)
    mat.uniforms.uFill.value = smooth(vFill)
    mat.uniforms.uOut.value = smooth(vOut)
    // drift: rises in, keeps a slow lateral slide through its gesture
    const aspect = viewport.width / viewport.height
    const k = THREE.MathUtils.clamp(aspect / 1.65, 0.42, 1)
    const h = 2.3 * k
    m.scale.set(h * data.aspect, h, 1)
    const local = index === 'enjoy' ? motion.serve : P - index
    m.position.set(0.15 - local * 0.35, 1.32 - (1 - smooth(vIn)) * 0.22 + smooth(vOut) * 0.18, -1.95)
  })

  if (!data || !mat) return null
  return (
    <mesh ref={mesh} material={mat} renderOrder={1} visible={false}>
      <planeGeometry args={[1, 1]} />
    </mesh>
  )
}

export default function BackdropWords({ fontsReady }) {
  return (
    <group>
      {STEPS.map((s, i) => (
        <Word key={s.key} word={s.word} color={s.wordColor} index={i} outlineOnly={s.outlineOnly} fontsReady={fontsReady} />
      ))}
      <Word word="enjoy" color="#aeb88c" index="enjoy" fontsReady={fontsReady} />
    </group>
  )
}
