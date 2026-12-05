import { useEffect, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

/*
  Lens depth of field for the macro shots.

  The scene is rendered linear (HDR) into a multisampled target with a
  depth texture; a full-screen pass then computes each pixel's circle of
  confusion from a thin-lens model and gathers a disc of samples on a
  golden-angle spiral. Samples only contribute where their own blur is
  large enough to reach the centre pixel, so a sharp subject doesn't smear
  over a blurred background. Tone mapping and sRGB happen in that pass.

  `dof` is written by CameraRig every frame: focus distance (world units)
  and aperture (0 = everything sharp).
*/
export const dof = { focus: 7, aperture: 0 }

const vert = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`

const frag = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uRes;
uniform float uNear, uFar, uFocus, uAperture, uMaxPx;
varying vec2 vUv;

float viewZ(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  float z = d * 2.0 - 1.0;
  return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
}
// thin lens: CoC grows with |1/focus - 1/z|; in pixels, signed (near < 0)
float coc(float z) {
  float c = uAperture * (1.0 / uFocus - 1.0 / z) * uFocus;
  return clamp(c, -1.0, 1.0) * uMaxPx;
}

void main() {
  vec4 base = texture2D(tColor, vUv);
  float cc = coc(viewZ(vUv));
  float r0 = abs(cc);
  vec3 acc = base.rgb;
  float wsum = 1.0;
  if (uAperture > 0.0005) {
    const int N = 36;
    float ga = 2.39996323;
    for (int i = 1; i < N; i++) {
      float fi = float(i);
      float rr = sqrt(fi / float(N));
      float a = fi * ga;
      // spiral radius: the larger of this pixel's blur and a generous
      // search radius, so blurred foreground can still reach in
      vec2 off = vec2(cos(a), sin(a)) * rr * max(r0, uMaxPx * 0.35) / uRes;
      vec2 uv = vUv + off;
      float cs = coc(viewZ(uv));
      float dist = rr * max(r0, uMaxPx * 0.35);
      // a sample counts if its own blur disc covers this pixel; foreground
      // (negative CoC) may spill over sharper things behind it
      float reach = cs < 0.0 ? abs(cs) : min(abs(cs), r0 + 1.0);
      float w = smoothstep(dist - 1.5, dist + 0.5, reach);
      acc += texture2D(tColor, uv).rgb * w;
      wsum += w;
    }
  }
  gl_FragColor = vec4(acc / wsum, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

export default function DepthOfField({ enabled = true }) {
  const { gl, size, scene, camera } = useThree()
  const dpr = gl.getPixelRatio()
  const rt = useMemo(() => {
    const t = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: 4,
      depthTexture: new THREE.DepthTexture(1, 1),
    })
    t.depthTexture.type = THREE.UnsignedIntType
    return t
  }, [])
  useEffect(() => () => rt.dispose(), [rt])
  useEffect(() => {
    rt.setSize(Math.round(size.width * dpr), Math.round(size.height * dpr))
  }, [rt, size, dpr])

  const { quad, qCam, mat } = useMemo(() => {
    const mat = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: {
        tColor: { value: rt.texture },
        tDepth: { value: rt.depthTexture },
        uRes: { value: new THREE.Vector2() },
        uNear: { value: 0.1 },
        uFar: { value: 60 },
        uFocus: { value: 7 },
        uAperture: { value: 0 },
        uMaxPx: { value: 14 },
      },
      depthTest: false,
      depthWrite: false,
    })
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat)
    quad.frustumCulled = false
    const qScene = new THREE.Scene()
    qScene.add(quad)
    return { quad: qScene, qCam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), mat }
  }, [rt])

  // priority 1: this takes over rendering from R3F
  useFrame(() => {
    if (!enabled) {
      gl.setRenderTarget(null)
      gl.render(scene, camera)
      return
    }
    gl.setRenderTarget(rt)
    gl.clear()
    gl.render(scene, camera)
    gl.setRenderTarget(null)
    const u = mat.uniforms
    u.uRes.value.set(rt.width, rt.height)
    u.uNear.value = camera.near
    u.uFar.value = camera.far
    u.uFocus.value = Math.max(0.5, dof.focus)
    u.uAperture.value = dof.aperture
    u.uMaxPx.value = 15 * dpr * (size.height / 900)
    gl.render(quad, qCam)
  }, 1)

  return null
}
