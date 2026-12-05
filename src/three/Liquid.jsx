import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { INNER, innerRadiusAt } from '../lib/dims'
import { useDyeSim, simFrameAt, tileFor, useSurfaceSim, surfaceFrameAt } from './simData'
import { NOISE } from '../lib/glsl'
import { D } from './drinkState'

/*
  One opaque liquid column. Its height is the mesh's Y scale. Its colour is
  the baked Mantaflow dye field (simData.js): matcha plunging, rebounding and
  fingering down through the milk, hot espresso floating into a layer, all
  sampled on the wall (what you see through the glass) and under the
  surface. Ice "ghosts", micro-bubbles and crema are layered on top.
*/
function liquidGeometry(seg = 72) {
  const r = INNER.rB - 0.006
  const side = new THREE.CylinderGeometry(r, r, 1, seg, 28, true)
  side.translate(0, 0.5, 0)
  // fine polar cap: it carries the simulated free surface
  const cap = new THREE.RingGeometry(0.0001, r, seg, 28)
  cap.rotateX(-Math.PI / 2)
  cap.translate(0, 1, 0)
  const g = mergeGeometries([side, cap], false)
  const sideCount = side.attributes.position.count
  const flag = new Float32Array(g.attributes.position.count)
  for (let i = sideCount; i < flag.length; i++) flag[i] = 1
  g.setAttribute('aCap', new THREE.BufferAttribute(flag, 1))
  side.dispose()
  cap.dispose()
  return g
}

const VERT_PARS = /* glsl */ `
uniform float uH;
uniform sampler2D uSurf;
uniform vec4 uSurfA;   // atlas w, h, tiles per row, tile size
uniform vec3 uSurfF;   // frame a, frame b, blend
uniform vec2 uSurfK;   // decode range, extent (radius covered)
float surfTap(float k, vec2 xz) {
  float row = floor(k / uSurfA.z);
  float col = k - row * uSurfA.z;
  vec2 px = clamp((xz / uSurfK.y * 0.5 + 0.5) * uSurfA.w, vec2(0.5), vec2(uSurfA.w - 0.5));
  return (texture2D(uSurf, vec2((col * uSurfA.w + px.x) / uSurfA.x, (row * uSurfA.w + px.y) / uSurfA.y)).r - 0.5) * 2.0 * uSurfK.x;
}
float surfH(vec2 xz) { return mix(surfTap(uSurfF.x, xz), surfTap(uSurfF.y, xz), uSurfF.z); }
uniform float uTaper;
uniform float uTime;
uniform float uAgitate;
attribute float aCap;
varying vec3 vObj;
varying float vCap;
`
const FRAG_PARS = /* glsl */ `
uniform float uH, uTime, uAgitate, uSweet, uDyeOn, uLevelSim, uMilkH, uYMax;
uniform vec3 uMilkCol;
uniform vec4 uIce[5];
uniform vec4 uIceQ[5];
uniform sampler2D uDye;
uniform vec4 uAtlas;   // atlas w, h, tiles per row, rows per tile
uniform vec4 uTileG;   // theta samples, padded width, wall rows, cap rows
uniform vec3 uFrame;   // tile a, tile b, blend
uniform float uCapR;   // inner radius at the surface
varying vec3 vObj;
varying float vCap;
${NOISE}

vec2 tileUV(float k, vec2 px) {
  float row = floor(k / uAtlas.z);
  float col = k - row * uAtlas.z;
  return vec2((col * uTileG.y + px.x) / uAtlas.x, (row * uAtlas.w + px.y) / uAtlas.y);
}
// decoded (matcha, espresso, deep) at a tile-space pixel, blended across frames
vec3 dyeAt(vec2 px) {
  vec3 a = texture2D(uDye, tileUV(uFrame.x, px)).rgb;
  vec3 b = texture2D(uDye, tileUV(uFrame.y, px)).rgb;
  vec3 e = mix(a, b, uFrame.z);
  return e * e; // sqrt-encoded
}
// colour constants below are picked as sRGB; the shader works in linear
vec3 s2l(vec3 c) { return pow(c, vec3(2.2)); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
`

const FRAG_COLOR = /* glsl */ `
  float y = vObj.y;
  float surface = uH;
  float ang = atan(vObj.z, vObj.x);
  float theta = ang < 0.0 ? ang + 6.2831853 : ang;
  vec3 milk = uMilkCol;
  // milk is a touch creamier low down, brighter towards the light at the top
  vec3 col = milk * (0.965 + 0.035 * smoothstep(0.0, 0.9, y));

  // ── Baked dye (Mantaflow): where the sim thinks this pixel is ─────────
  // Above the milk line, web heights are remapped onto the sim's level so
  // the extra-shot scale and pour timing always meet the real surface.
  float ys = y;
  if (y > uMilkH && surface > uMilkH + 0.002) ys = uMilkH + (y - uMilkH) * (uLevelSim - uMilkH) / (surface - uMilkH);
  // a slow living drift once the pour is over: the dye keeps creeping
  float drift = snoise(vec3(theta * 0.6, ys * 1.8, uTime * 0.05)) * 0.6;
  vec3 dye = vec3(0.0);
  vec3 capDye = vec3(0.0);
  if (uDyeOn > 0.5) {
    float px = 1.0 + (theta / 6.2831853) * uTileG.x + drift;
    float py = clamp(ys / uYMax * uTileG.z, 0.5, uTileG.z - 0.5);
    dye = dyeAt(vec2(clamp(px, 0.5, uTileG.y - 0.5), py));
    float rho = clamp(length(vObj.xz) / uCapR, 0.0, 1.0);
    capDye = dyeAt(vec2(clamp(px, 0.5, uTileG.y - 0.5), uTileG.z + clamp(rho * uTileG.w, 0.5, uTileG.w - 0.5)));
  }
  vec3 d = mix(dye, capDye, vCap);
  float m = d.r, e = d.g, deep = d.b;

  // matcha: dense cores are deep jade, thin wisps a pale milky celadon
  vec3 mDeep = s2l(mix(vec3(0.42, 0.58, 0.2), vec3(0.36, 0.52, 0.17), uSweet));
  vec3 mLight = s2l(vec3(0.78, 0.84, 0.58));
  vec3 mCol = mix(mLight, mDeep, smoothstep(0.06, 0.55, m));
  // espresso: caramel where it mixes, near-black where it's neat
  vec3 eCol = s2l(mix(vec3(0.7, 0.5, 0.32), vec3(0.24, 0.13, 0.06), smoothstep(0.1, 0.7, e)));
  // dye further in shows faintly through the milk's scattering
  float hidden = smoothstep(0.03, 0.6, deep) * (1.0 - smoothstep(0.0, 0.25, m + e));
  vec3 deepTint = s2l(mix(vec3(0.84, 0.88, 0.74), vec3(0.74, 0.64, 0.54), smoothstep(0.0, 0.6, e / (m + e + 0.02))));
  col = mix(col, col * deepTint / 0.8, hidden * 0.35);
  float am = 1.0 - exp(-5.5 * m);
  float ae = 1.0 - exp(-6.0 * e);
  col = mix(col, mCol, am);
  col = mix(col, eCol, ae);

  // ── Ice pressed against the glass reads as paler, cooler patches ──────
  float ghost = 0.0;
  for (int i = 0; i < 5; i++) {
    // into the cube's own frame (inverse rotation), so tumbled cubes print true
    vec3 rel = vObj - uIce[i].xyz;
    vec4 iq = vec4(-uIceQ[i].xyz, uIceQ[i].w);
    rel = rel + 2.0 * cross(iq.xyz, cross(iq.xyz, rel) + iq.w * rel);
    vec3 dd = abs(rel) - vec3(uIce[i].w * 0.48);
    float sd = length(max(dd, 0.0)) + min(max(dd.x, max(dd.y, dd.z)), 0.0);
    float body = 1.0 - smoothstep(0.02, 0.2, sd);
    float rim = (1.0 - smoothstep(0.0, 0.03, abs(sd - 0.1))) * 0.6;
    ghost = max(ghost, max(body * 0.55, rim));
  }
  ghost *= step(0.01, uIce[0].w);
  float lum = dot(col, vec3(0.3, 0.59, 0.11));
  vec3 iceTint = mix(col, vec3(lum) * vec3(0.98, 1.0, 1.02), 0.3) + (0.06 + (1.0 - lum) * 0.25);
  col = mix(col, iceTint, ghost * (1.0 - vCap) * 0.7);

  // ── Micro-bubbles: trapped against the wall, rising while it's poured ──
  if (vCap < 0.5) {
    vec2 g = vec2(theta * 34.0, y * 30.0 - uTime * uAgitate * 0.9);
    vec2 cell = floor(g);
    vec2 f = fract(g) - 0.5;
    float h = hash12(cell);
    vec2 o = vec2(hash12(cell + 7.1), hash12(cell + 3.7)) - 0.5;
    float r = 0.06 + 0.12 * hash12(cell + 1.3);
    float dist = length(f - o * 0.6);
    float near = smoothstep(surface - 0.5, surface - 0.02, y) * (1.0 - smoothstep(surface - 0.02, surface, y));
    float live = step(0.82 - 0.25 * uAgitate - 0.1 * ghost, h) * (0.35 + 0.65 * max(near, uAgitate * 0.6));
    float ring = (1.0 - smoothstep(r * 0.65, r, dist)) * smoothstep(r * 0.2, r * 0.7, dist);
    col = mix(col, col * 1.08 + 0.05, ring * live * 0.8);
  }

  // ── Surface: crema where the coffee floats, matcha bloom before it ─────
  float cn = snoise(vec3(vObj.xz * 9.0, uTime * 0.03)) * 0.5 + 0.5;
  vec3 crema = s2l(mix(vec3(0.52, 0.33, 0.17), vec3(0.72, 0.52, 0.31), cn));
  crema = mix(crema, s2l(vec3(0.82, 0.66, 0.45)), smoothstep(0.7, 0.95, cn) * 0.5); // fine tiger flecks
  vec3 capCol = mix(col, crema, smoothstep(0.08, 0.5, e) * vCap);
  col = mix(col, capCol, vCap);

  diffuseColor.rgb = col;
`

export default function Liquid({ quality = 1 }) {
  const sim = useDyeSim()
  const surf = useSurfaceSim()
  const tile = useMemo(() => ({ a: 0, b: 0, t: 0, level: 1 }), [])
  const mesh = useRef()
  const geom = useMemo(() => liquidGeometry(quality > 0.6 ? 80 : 48), [quality])
  const uniforms = useMemo(
    () => ({
      uH: { value: 0.001 },
      uMilkH: { value: 0 },
      uDyeOn: { value: 0 },
      uLevelSim: { value: 1 },
      uYMax: { value: sim.meta.yMax },
      uDye: { value: sim.tex[0] },
      uAtlas: { value: new THREE.Vector4(sim.meta.atlases[0].w, sim.meta.atlases[0].h, sim.meta.perRow, sim.meta.rows) },
      uTileG: { value: new THREE.Vector4(sim.meta.tileW, sim.meta.tileWPadded, sim.meta.wallRows, sim.meta.capRows) },
      uFrame: { value: new THREE.Vector3() },
      uCapR: { value: INNER.rB },
      uTime: { value: 0 },
      uAgitate: { value: 0 },
      uSweet: { value: 0 },
      uTaper: { value: (INNER.rT - INNER.rB) / INNER.rB / INNER.H },
      uMilkCol: { value: new THREE.Color('#f3f0e8') },
      uIce: { value: Array.from({ length: 5 }, () => new THREE.Vector4()) },
      uIceQ: { value: Array.from({ length: 5 }, () => new THREE.Vector4(0, 0, 0, 1)) },
      uSurf: { value: surf.tex },
      uSurfA: { value: new THREE.Vector4(surf.meta.w, surf.meta.h, surf.meta.perRow, surf.meta.hf) },
      uSurfF: { value: new THREE.Vector3(0, 0, 0) },
      uSurfK: { value: new THREE.Vector2(surf.meta.range, surf.meta.extent) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sim, surf]
  )

  const mat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.42, metalness: 0, envMapIntensity: 0.7 })
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, uniforms)
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
        .replace(
          '#include <beginnormal_vertex>',
          `#include <beginnormal_vertex>
           // surface normal from the simulated heightfield (object space is
           // y-scaled by the level; the normal matrix undoes that)
           if (aCap > 0.5 && uH > 0.03) {
             float e = 0.02;
             float dx = (surfH(position.xz + vec2(e, 0.0)) - surfH(position.xz - vec2(e, 0.0))) / (2.0 * e);
             float dz = (surfH(position.xz + vec2(0.0, e)) - surfH(position.xz - vec2(0.0, e))) / (2.0 * e);
             objectNormal = vec3(-dx / uH, 1.0 / uH, -dz / uH);
           }`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float hy = position.y * uH;
           transformed.xz *= 1.0 + uTaper * hy;
           // the simulated free surface: cavity, rings, run-up, slosh
           // (cap fully; the wall's top band follows it at the glass)
           float band = mix(smoothstep(1.0 - 0.1 / max(uH, 0.1), 1.0, position.y), 1.0, aCap);
           float sh = surfH(transformed.xz) * band * step(0.03, uH);
           // the very bottom of a thin layer can't dip through the floor
           sh = max(sh, -uH * 0.8);
           transformed.y += sh / max(uH, 0.02);
           // + capillary shimmer the sim grid is too coarse to carry
           float rr = length(position.xz);
           transformed.y += aCap * uAgitate * 0.004 * sin(rr * 60.0 - uTime * 14.0) / max(uH, 0.05);
           vObj = vec3(transformed.x, hy, transformed.z);
           vCap = aCap;`
        )
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
        .replace('vec4 diffuseColor = vec4( diffuse, opacity );', `vec4 diffuseColor = vec4( diffuse, opacity );\n${FRAG_COLOR}`)
        // milk scatters light: a little of it glows back out of the body,
        // strongest where the liquid is thin and lit (near the surface)
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           totalEmissiveRadiance += diffuseColor.rgb * (0.045 + 0.05 * smoothstep(uH - 0.5, uH, vObj.y)) * (1.0 - vCap * 0.5);`
        )
    }
    m.customProgramCacheKey = () => 'liquid-sim-v5'
    return m
  }, [uniforms])


  useFrame((_, dt) => {
    const u = uniforms
    u.uTime.value += Math.min(dt, 0.05)
    const h = Math.max(D.surface, 0.0001)
    u.uH.value = h
    u.uMilkH.value = D.milkH
    const f = simFrameAt(D.P, sim.meta)
    u.uDyeOn.value = f > 0 ? 1 : 0
    if (f > 0) {
      tileFor(f, sim.meta, tile)
      u.uFrame.value.set(tile.a, tile.b, tile.t)
      u.uLevelSim.value = tile.level
    }
    u.uCapR.value = innerRadiusAt(h) - 0.006
    const sf = surfaceFrameAt(D.P, surf.meta) - 1
    const sa = Math.max(0, Math.floor(sf))
    u.uSurfF.value.set(sa, Math.min(surf.meta.frames - 1, sa + 1), sf - sa)
    // the pour stream follows the sim's emitter path
    u.uAgitate.value = D.agitate
    if (D.milkColor) u.uMilkCol.value.copy(D.milkColor)
    u.uSweet.value = D.sweet || 0
    D.ice.forEach((c, i) => {
      // shader space is relative to the inner floor
      u.uIce.value[i].set(c.pos.x, c.pos.y, c.pos.z, c.vis ? c.s : 0)
      u.uIceQ.value[i].set(c.quat.x, c.quat.y, c.quat.z, c.quat.w)
    })
    if (mesh.current) {
      mesh.current.visible = D.surface > 0.004
      mesh.current.scale.y = h
    }
  })

  return <mesh ref={mesh} geometry={geom} material={mat} position={[0, INNER.y0 + 0.002, 0]} castShadow />
}
