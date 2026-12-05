import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { INNER, seg, smooth } from '../lib/dims'
import { NOISE } from '../lib/glsl'
import { rng } from '../lib/textures'
import { D, ICE } from './drinkState'
import { iceGeometry, ICE_SEED } from './iceShape'

/*
  Tray-frozen ice cubes.

  Shape (iceGeometry): a cube from a silicone/plastic tray is not a box. Its
  sides taper (the mould has draft), the bottom edges are rounded by the
  mould, and the top is the free surface that froze last: water expands as
  it freezes, so it bulges into a low dome with a ridge. A few minutes out of
  the freezer the edges have already melted round.

  Look (material): a refracting, transmissive body (IOR 1.31) with
  - a clear outer shell (it froze first, slowly, pushing air inwards),
  - a milky, feathery core where that air was finally trapped, with a
    seam of fine bubbles through the centre,
  - radial threads of beaded bubbles pointing at the core,
  - one or two thermal-shock cracks that flash silver at grazing angles
    (total internal reflection),
  - frost rime while it is dry and freezer-cold, which clears to a wet gloss
    with melt ripples once liquid reaches it, and a thin milk film on parts
    that have been dunked and stick out again.
  The interior is raymarched in object space along the refracted ray, so
  the core and cracks have real parallax as the cube turns.
*/

export const ICE_IOR = 1.31

const VERT_PARS = /* glsl */ `
varying vec3 vIceP;
varying vec3 vIceN;
varying vec3 vIceCam;
varying vec3 vIceW;
varying vec3 vIceBx;
varying vec3 vIceBy;
varying vec3 vIceBz;`
const VERT_MAIN = /* glsl */ `
vIceP = position;
vIceN = normal;
vIceCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
vIceW = (modelMatrix * vec4(position, 1.0)).xyz;
// object → view basis, for object-space normal detail
vIceBx = normalMatrix * vec3(1.0, 0.0, 0.0);
vIceBy = normalMatrix * vec3(0.0, 1.0, 0.0);
vIceBz = normalMatrix * vec3(0.0, 0.0, 1.0);`

const FRAG_PARS = /* glsl */ `
uniform float uSeed, uFrost, uLevel, uMilked, uTime;
uniform vec3 uMilkCol;
uniform vec4 uCrack[2];
uniform vec2 uCrackR;
varying vec3 vIceP;
varying vec3 vIceN;
varying vec3 vIceCam;
varying vec3 vIceW;
varying vec3 vIceBx;
varying vec3 vIceBy;
varying vec3 vIceBz;
float iceHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
${NOISE}`

// surface state (computed with the base colour, before roughness/normals)
const FRAG_STATE = /* glsl */ `
  float iceSub = smoothstep(-0.006, 0.012, uLevel - vIceW.y);   // under the liquid
  float iceAbove = 1.0 - iceSub;
  // freezer rime: a thin haze that clings to edges and corners and burns
  // off in the room air within moments; only where still dry
  vec3 ia = abs(vIceP);
  float iceEdge = smoothstep(0.3, 0.46, ia.x + ia.y + ia.z - max(ia.x, max(ia.y, ia.z)));
  float icePatch = smoothstep(0.1, 0.7, snoise(vIceP * 5.5 + uSeed) * 0.6 + snoise(vIceP * 17.0 - uSeed) * 0.4 + 0.2);
  float iceFrost = uFrost * iceAbove * clamp(iceEdge * 0.75 + icePatch * 0.35, 0.0, 1.0) * 0.6;
  // milk film left on dunked parts that stick out again: drains in streaks
  float drip = snoise(vec3(vIceP.x * 14.0, vIceP.y * 2.2 - uTime * 0.02, vIceP.z * 14.0) + uSeed);
  float iceFilm = uMilked * iceAbove * (1.0 - smoothstep(0.0, 0.16, vIceW.y - uLevel)) * (0.55 + 0.45 * smoothstep(-0.4, 0.6, drip));`
// after normals: melt ripples when wet, rough rime when frosted
const FRAG_SURFACE = /* glsl */ `
  {
    mat3 o2v = mat3(vIceBx, vIceBy, vIceBz);
    vec3 gp = vIceP * 7.0 + uSeed;
    vec3 rip = vec3(snoise(gp), snoise(gp + 17.3), snoise(gp + 41.7));
    vec3 fp = vIceP * 38.0 + uSeed;
    vec3 rime = vec3(snoise(fp), snoise(fp + 5.1), snoise(fp + 9.7));
    normal = normalize(normal + o2v * (rip * 0.05 * (1.0 - iceFrost) + rime * 0.22 * iceFrost));
  }`

// the volume: raymarched along the refracted ray, in object space
const FRAG_VOLUME = /* glsl */ `
  vec3 iceRd0 = normalize(vIceP - vIceCam);
  vec3 iceRd = refract(iceRd0, normalize(vIceN), 1.0 / ${ICE_IOR.toFixed(2)});
  if (dot(iceRd, iceRd) < 0.5) iceRd = iceRd0;
  vec3 iInv = 1.0 / iceRd;
  vec3 it1 = (vec3(-0.58) - vIceP) * iInv;
  vec3 it2 = (vec3(0.58) - vIceP) * iInv;
  vec3 itm = max(it1, it2);
  float iceFar = clamp(min(min(itm.x, itm.y), itm.z), 0.0, 1.7);
  const int ICE_N = 22;
  float iceDt = iceFar / float(ICE_N);
  float iceT = 1.0;
  float jit = iceHash(vIceP * 91.0 + uTime * 0.0);
  for (int i = 0; i < ICE_N; i++) {
    vec3 p = vIceP + iceRd * (float(i) + jit) * iceDt;
    // clear shell: nothing within ~0.13 of the surface
    vec3 pa = abs(p) - vec3(0.36, 0.34, 0.36);
    float shell = length(max(pa, 0.0)) + min(max(pa.x, max(pa.y, pa.z)), 0.0);
    if (shell > 0.0) continue;
    // milky core, feathered, sitting a touch low (the last water to freeze)
    vec3 c = (p - vec3(0.0, -0.06, 0.0)) * vec3(1.0 / 0.21, 1.0 / 0.25, 1.0 / 0.21);
    // dendritic feathers: high-contrast fronds rather than a soft glow
    float feather = snoise(p * 6.5 + uSeed) * 0.5 + snoise(p * 16.0 - uSeed) * 0.3 + snoise(p * 37.0 + uSeed * 2.0) * 0.2;
    float core = smoothstep(1.0, 0.6, length(c) + feather * 0.75) * (0.55 + 0.45 * smoothstep(-0.1, 0.4, feather));
    // a seam of fine bubbles through the centre plane
    float seam = exp(-pow(p.x * 16.0 + snoise(p * 3.0 + uSeed) * 2.0, 2.0)) * smoothstep(0.36, 0.12, abs(p.y + 0.04)) * smoothstep(0.38, 0.2, abs(p.z));
    // radial threads of beaded bubbles, aimed at the core
    float rl = length(p);
    vec3 dir = p / max(rl, 1e-3);
    float thread = smoothstep(0.62, 0.86, snoise(dir * 11.0 + uSeed * 3.1)) * smoothstep(0.12, 0.2, rl) * (1.0 - smoothstep(0.3, 0.4, rl));
    float bead = smoothstep(0.55, 0.9, sin(rl * 120.0 + snoise(dir * 6.0) * 6.0) * 0.5 + 0.5);
    float dens = core * 3.0 + seam * 1.8 + thread * bead * 5.5;
    iceT *= exp(-dens * iceDt * 0.9);
  }
  // thermal-shock cracks: planar, ragged-edged, silver at grazing angles
  vec3 iceGlint = vec3(0.0);
  for (int k = 0; k < 2; k++) {
    vec3 cn = uCrack[k].xyz;
    float dn = dot(iceRd, cn);
    if (abs(dn) < 1e-3) continue;
    float tc = (uCrack[k].w - dot(vIceP, cn)) / dn;
    if (tc <= 0.0 || tc >= iceFar) continue;
    vec3 pc = vIceP + iceRd * tc;
    float reach = uCrackR[k] * (1.0 + 0.35 * snoise(pc * 5.0 + uSeed + float(k) * 7.0));
    float inC = 1.0 - smoothstep(reach - 0.06, reach, length(pc - cn * uCrack[k].w));
    float tir = 0.18 + 1.4 * pow(1.0 - abs(dn), 4.0);
    // fracture surfaces are stepped: a fine rainbow-free shimmer
    float hackle = 0.75 + 0.25 * snoise(pc * 40.0);
    iceGlint += vec3(0.94, 0.97, 1.0) * inC * tir * hackle;
  }
  float iceCloud = 1.0 - iceT;`

function makeIceMaterial(shared, seed) {
  const r = rng(seed * 13 + 5)
  const crack = () => {
    const n = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize()
    return new THREE.Vector4(n.x, n.y, n.z, (r() - 0.5) * 0.3)
  }
  const own = {
    uSeed: { value: seed * 3.7 },
    uCrack: { value: [crack(), crack()] },
    // one or two cracks; some cubes have none
    uCrackR: { value: new THREE.Vector2(r() < 0.75 ? 0.18 + r() * 0.22 : 0, r() < 0.35 ? 0.12 + r() * 0.15 : 0) },
  }
  const m = new THREE.MeshPhysicalMaterial({
    color: '#f4f9fb',
    transmission: 1,
    thickness: 0.7,
    roughness: 0.03,
    ior: ICE_IOR,
    metalness: 0,
    specularIntensity: 1,
    envMapIntensity: 1.4,
    attenuationColor: new THREE.Color('#e4f1f5'),
    attenuationDistance: 2.5,
  })
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, own)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_MAIN}`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FRAG_SURFACE}`)
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         roughnessFactor = mix(roughnessFactor, 0.5, iceFrost);
         roughnessFactor = mix(roughnessFactor, 0.22, iceFilm * 0.6);`
      )
      .replace(
        'vec4 diffuseColor = vec4( diffuse, opacity );',
        `vec4 diffuseColor = vec4( diffuse, opacity );
         ${FRAG_STATE}
         diffuseColor.rgb = mix(diffuseColor.rgb, uMilkCol, iceFilm * 0.7);`
      )
      .replace(
        '#include <transmission_fragment>',
        `${FRAG_VOLUME}
         ${THREE.ShaderChunk.transmission_fragment.replace(
           'material.transmission = transmission;',
           // the cloudy core, rime and milk film scatter instead of transmitting
           'material.transmission = transmission * iceT * (1.0 - iceFrost * 0.7) * (1.0 - iceFilm * 0.75);'
         )}
         // light caught by the core and cracks (a fraction of the room light)
         totalDiffuse += iceGlint * 0.32 * (1.0 - iceFrost * 0.6);
         // rime sparkle: tiny facets catching the light
         float spk = step(0.994, iceHash(floor(vIceP * 70.0) + uSeed)) * iceFrost;
         totalSpecular += vec3(spk * 0.9);`
      )
  }
  m.customProgramCacheKey = () => 'ice-v4'
  return m
}

export default function Ice() {
  const cubes = useRef([])
  const geoms = useMemo(() => ICE.map((_, i) => iceGeometry(ICE_SEED(i))), [])
  const shared = useMemo(
    () => ({
      uFrost: { value: 1 },
      uLevel: { value: -10 },
      uMilked: { value: 0 },
      uTime: { value: 0 },
      uMilkCol: { value: new THREE.Color('#f3f0e8') },
    }),
    []
  )
  const mats = useMemo(() => ICE.map((_, i) => makeIceMaterial(shared, i + 1)), [shared])
  if (import.meta.env.DEV) window.__ice = { shared, mats }

  useFrame((state) => {
    // freezer-cold rime while dry; it melts off over the milk gesture
    // rime is thickest straight from the freezer and sublimates within the drop
    shared.uFrost.value = 1 - smooth(seg(D.P, 0.15, 1.6))
    shared.uLevel.value = INNER.y0 + D.surface
    shared.uMilked.value = smooth(seg(D.P, 1.2, 1.6))
    shared.uTime.value = state.clock.elapsedTime
    if (D.milkColor) shared.uMilkCol.value.copy(D.milkColor)
    D.ice.forEach((c, i) => {
      const m = cubes.current[i]
      if (!m) return
      m.visible = !!c.vis
      m.position.copy(c.pos)
      m.quaternion.copy(c.quat)
      m.scale.setScalar(c.s)
    })
  })

  return (
    <group position={[0, INNER.y0, 0]}>
      {ICE.map((c, i) => (
        <group key={i} ref={(el) => (cubes.current[i] = el)} visible={false}>
          <mesh geometry={geoms[i]} material={mats[i]} renderOrder={3} />
        </group>
      ))}
    </group>
  )
}
