import * as THREE from 'three';
import { CONFIG, SETTINGS } from '../config.js';

const DAY_SKY = new THREE.Color(0x87ceeb);
const NIGHT_SKY = new THREE.Color(0x0a1228);
const SUNSET_SKY = new THREE.Color(0xff9a5a);
const UNDERWATER = new THREE.Color(0x10406e);
const STORM_SKY = new THREE.Color(0x4a4f57);

const SUN_DAY = new THREE.Color(0xfff3d6);
const SUN_LOW = new THREE.Color(0xffb066);

/**
 * Day/night cycle: drives sun & ambient lights (for entities), sky and fog
 * colors, and the terrain shader's uDayLight/uTime/fog uniforms.
 *
 * time 0 = midnight, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset.
 */
export class SkySystem {
  constructor(scene, terrainUniforms) {
    this.scene = scene;
    this.uniforms = terrainUniforms;

    this.hemi = new THREE.HemisphereLight(0xcfe5ff, 0x6b5b43, 0.9);
    this.sun = new THREE.DirectionalLight(0xfff3d6, 1.4);
    scene.add(this.hemi, this.sun);

    scene.background = new THREE.Color(0x87ceeb);

    this._sky = new THREE.Color();
    this._sun = new THREE.Color();

    this._buildStars();
    this._buildMoon();
    /** Latest daylight factor (read by Game for mob AI / weather). */
    this.daylight = 1;
  }

  _buildStars() {
    // A dome of points that fades in at night and rotates with the sky.
    const N = 700;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      // Upper hemisphere only.
      const u = Math.random();
      const v = Math.random() * 0.5; // 0..0.5 → upper half
      const theta = u * Math.PI * 2;
      const phi = Math.acos(1 - 2 * v);
      const r = 300;
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.cos(phi);
      pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this._starMat = new THREE.PointsMaterial({
      color: 0xffffff, size: 1.6, sizeAttenuation: false,
      transparent: true, opacity: 0, depthWrite: false,
    });
    this.stars = new THREE.Points(geo, this._starMat);
    this.stars.frustumCulled = false;
    this.scene.add(this.stars);
  }

  _buildMoon() {
    const geo = new THREE.SphereGeometry(8, 16, 12);
    this._moonMat = new THREE.MeshBasicMaterial({ color: 0xdfe6f0, fog: false });
    this.moon = new THREE.Mesh(geo, this._moonMat);
    this.moon.frustumCulled = false;
    this.scene.add(this.moon);
  }

  /**
   * @param {number} time world.time in [0,1)
   * @param {number} dt frame delta (drives water animation)
   * @param {THREE.Vector3} playerPos
   * @param {boolean} underwater camera is inside a water block
   */
  update(time, dt, playerPos, underwater, weatherDim = 0) {
    const angle = (time - 0.25) * Math.PI * 2;
    const sunEl = Math.sin(angle); // -1..1, >0 means sun above horizon
    let daylight = smoothstep(-0.08, 0.18, sunEl);
    // Rain/snow darkens the sky.
    daylight *= 1 - weatherDim * 0.55;
    this.daylight = daylight;
    const sunset = Math.max(0, 1 - Math.abs(sunEl) / 0.22) * 0.6 * (1 - weatherDim);

    // Sky color: night -> day, tinted toward orange near the horizon.
    this._sky.copy(NIGHT_SKY).lerp(DAY_SKY, daylight).lerp(SUNSET_SKY, sunset * daylight);
    if (weatherDim > 0) this._sky.lerp(STORM_SKY, weatherDim * 0.6);
    this.scene.background.copy(underwater ? UNDERWATER : this._sky);

    // Stars fade in at night; moon rides opposite the sun.
    const starAlpha = Math.max(0, 1 - daylight * 2.2) * (1 - weatherDim);
    this._starMat.opacity = starAlpha * 0.9;
    this.stars.position.copy(playerPos);
    this.stars.rotation.z = angle;
    const moonEl = Math.sin(angle + Math.PI);
    this.moon.position.set(
      playerPos.x - Math.cos(angle) * 200,
      playerPos.y + moonEl * 200,
      playerPos.z + 40
    );
    this.moon.visible = moonEl > -0.1 && !underwater;
    this._moonMat.opacity = Math.max(0, 1 - daylight * 1.6);
    this._moonMat.transparent = true;

    // Lights (entities only; terrain lighting is the shader uniform).
    this._sun.copy(SUN_LOW).lerp(SUN_DAY, daylight);
    this.sun.color.copy(this._sun);
    this.sun.intensity = 0.25 + 1.25 * daylight;
    this.sun.position.set(
      playerPos.x + Math.cos(angle) * 100,
      playerPos.y + Math.max(0.15, sunEl) * 120,
      playerPos.z + 30
    );
    this.sun.target.position.copy(playerPos);
    this.sun.target.updateMatrixWorld();
    this.hemi.intensity = 0.25 + 0.7 * daylight;

    // Terrain uniforms.
    const u = this.uniforms;
    const night = CONFIG.light.nightLight;
    u.uDayLight.value = night + (1 - night) * daylight;
    // Wrap at a period where both shader scroll phases (x0.03, x0.021)
    // are integral, so fract() is seamless and float32 precision never
    // degrades in long sessions.
    u.uTime.value = (u.uTime.value + dt) % (1000 / 3);

    if (underwater) {
      u.uFogColor.value.copy(UNDERWATER);
      u.uFogNear.value = 2;
      u.uFogFar.value = 16;
    } else {
      const viewDist = SETTINGS.renderDistance * CONFIG.world.chunkSize;
      u.uFogColor.value.copy(this._sky);
      u.uFogNear.value = viewDist * 0.55;
      u.uFogFar.value = viewDist * 0.98;
    }
  }
}

function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
