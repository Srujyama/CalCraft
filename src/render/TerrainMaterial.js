import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { TILE_UV } from '../world/TextureAtlas.js';

/**
 * Custom shaders for chunk meshes.
 *
 * A custom material (rather than MeshLambert) because greedy meshing needs
 * UVs that tile across merged quads: the vertex carries tile-local UVs
 * (which can exceed 1) plus the atlas tile offset, and the fragment shader
 * does `tileOffset + fract(uv) * TILE_UV` — repeat semantics inside an
 * atlas, which fixed-function materials can't express.
 *
 * Lighting is baked per-vertex by the mesher into two scalar attributes:
 *   aShade — face-direction shading x ambient occlusion (static)
 *   aLight — sky light 0..1 (scaled by the day/night uniform at runtime)
 * Fog is computed manually and fed the current sky colors each frame.
 */

const VERTEX = /* glsl */ `
attribute vec2 aTileOffset;
attribute float aShade;
attribute float aSky;
attribute float aBlockLight;
attribute vec3 aColor; // per-vertex tint (biome grass/leaves; white otherwise)

varying vec2 vUv;
varying vec2 vTileOffset;
varying float vShade;
varying float vSky;
varying float vBlockLight;
varying vec3 vColor;
varying float vFogDepth;

void main() {
  vUv = uv;
  vTileOffset = aTileOffset;
  vShade = aShade;
  vSky = aSky;
  vBlockLight = aBlockLight;
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vFogDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uAtlas;
uniform float uDayLight;
uniform float uAmbient;
uniform float uTime;
uniform float uOpacity;
uniform float uUvScroll;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;

varying vec2 vUv;
varying vec2 vTileOffset;
varying float vShade;
varying float vSky;
varying float vBlockLight;
varying vec3 vColor;
varying float vFogDepth;

const float TILE = ${TILE_UV};

void main() {
  vec2 tuv = vUv;
  // Water UV drift. fract() below keeps it inside the tile.
  tuv += uUvScroll * vec2(uTime * 0.03, uTime * 0.021);
  vec2 uv = vTileOffset + fract(tuv) * TILE;
  vec4 tex = texture2D(uAtlas, uv);

  // Cutout transparency (leaf holes, glass, torches) in the opaque pass.
  if (uOpacity >= 1.0 && tex.a < 0.5) discard;

  // Two light channels: sky light follows the day/night cycle, block
  // light (torches) does not. A cell glows with whichever is stronger.
  float lightLevel = max(vSky * uDayLight, vBlockLight);
  float brightness = uAmbient + (1.0 - uAmbient) * lightLevel;
  vec3 col = tex.rgb * vColor * vShade * brightness;

  float fogF = smoothstep(uFogNear, uFogFar, vFogDepth);
  col = mix(col, uFogColor, fogF);

  float alpha = uOpacity >= 1.0 ? 1.0 : uOpacity * tex.a;
  gl_FragColor = vec4(col, alpha);

  #include <colorspace_fragment>
}
`;

/**
 * Builds the opaque + water material pair. They share uniform OBJECTS, so
 * SkySystem updates (day light, fog, time) apply to both with one write.
 */
export function createTerrainMaterials(atlasTexture) {
  const shared = {
    uAtlas: { value: atlasTexture },
    uDayLight: { value: 1.0 },
    uAmbient: { value: CONFIG.light.ambient },
    uTime: { value: 0 },
    uFogColor: { value: new THREE.Color(0x87ceeb) },
    uFogNear: { value: 80 },
    uFogFar: { value: 200 },
  };

  const opaque = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { ...shared, uOpacity: { value: 1.0 }, uUvScroll: { value: 0 } },
    side: THREE.FrontSide,
  });

  const water = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { ...shared, uOpacity: { value: 0.72 }, uUvScroll: { value: 1 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  return { opaque, water, shared };
}
