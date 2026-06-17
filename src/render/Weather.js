import * as THREE from 'three';
import { CONFIG } from '../config.js';

/**
 * Biome-driven precipitation: a single THREE.Points cloud that rains or snows
 * through a box volume tracking the camera. Particles recycle to the top of
 * the volume when they fall out the bottom, so the cloud is fixed-size and
 * allocation-free per frame.
 *
 * Weather state is self-managed: an internal timer flips between CLEAR and
 * PRECIPITATING for random durations, with `CONFIG.weather.rainChance` biasing
 * how often a CLEAR spell rolls into rain. Deserts stay dry, snowy biomes get
 * snow, everywhere else gets rain.
 */

// Half-extent of the cube of particles centered on the camera.
const HALF = 15;
const SPAN = HALF * 2;

const RAIN_COLOR = new THREE.Color(0xaac4e8);
const SNOW_COLOR = new THREE.Color(0xffffff);
const RAIN_FALL = 16; // m/s
const SNOW_FALL = 3;

export class Weather {
  constructor(scene, audio) {
    this.scene = scene;
    this.audio = audio;

    // ---- particle cloud ----------------------------------------------------
    const n = CONFIG.weather.particleCount;
    const positions = new Float32Array(n * 3);
    // Seed an initial spread so the first reveal isn't a single horizontal sheet.
    for (let i = 0; i < n; i++) {
      positions[i * 3] = (Math.random() - 0.5) * SPAN;
      positions[i * 3 + 1] = (Math.random() - 0.5) * SPAN;
      positions[i * 3 + 2] = (Math.random() - 0.5) * SPAN;
    }
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    this.material = new THREE.PointsMaterial({
      color: RAIN_COLOR,
      size: 0.12,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      sizeAttenuation: true,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.visible = false;
    scene.add(this.points);

    // ---- state -------------------------------------------------------------
    this.state = 'clear'; // 'clear' | 'precipitating'
    this.timer = randDuration();
    this.active = false; // precip currently falling (false in deserts)
    this._mode = null; // 'rain' | 'snow' | null
    this.fallSpeed = RAIN_FALL;

    // Ramped output levels.
    this.rainLevel = 0; // -> audio.setRain
    this.dim = 0; // -> skyDim

    // Lightning.
    this.flashThisFrame = false;
    this._thunderTimer = randThunder();
  }

  /**
   * @param {number} dt frame delta in seconds
   * @param {number} time day/night phase in [0,1) (reserved for future tuning)
   * @param {THREE.Vector3} cameraPos
   * @param {string} biome biome key under the player
   */
  update(dt, time, cameraPos, biome) {
    this.flashThisFrame = false;

    // ---- weather state machine --------------------------------------------
    this.timer -= dt;
    if (this.timer <= 0) {
      if (this.state === 'clear') {
        // Roll for rain; if it misses, stay clear another spell.
        if (Math.random() < CONFIG.weather.rainChance) {
          this.state = 'precipitating';
        }
        this.timer = randDuration();
      } else {
        this.state = 'clear';
        this.timer = randDuration();
      }
    }

    // Resolve mode from biome while precipitating. Deserts never precipitate.
    if (this.state === 'precipitating') {
      this._mode = biome === 'snowy' ? 'snow' : biome === 'desert' ? null : 'rain';
    } else {
      this._mode = null;
    }
    this.active = this._mode !== null;

    // ---- visual mode -------------------------------------------------------
    if (this._mode === 'snow') {
      this.material.color.copy(SNOW_COLOR);
      this.material.size = 0.22;
      this.material.opacity = 0.85;
      this.fallSpeed = SNOW_FALL;
    } else {
      this.material.color.copy(RAIN_COLOR);
      this.material.size = 0.12;
      this.material.opacity = 0.6;
      this.fallSpeed = RAIN_FALL;
    }

    this.points.visible = this.active;

    // ---- simulate particles ------------------------------------------------
    if (this.active) {
      const arr = this.geometry.attributes.position.array;
      const cx = cameraPos.x;
      const cy = cameraPos.y;
      const cz = cameraPos.z;
      const drop = this.fallSpeed * dt;
      const snow = this._mode === 'snow';

      for (let i = 0; i < arr.length; i += 3) {
        let y = arr[i + 1] - drop;
        if (snow) {
          // Gentle horizontal drift; cheap per-particle phase from index.
          arr[i] += Math.sin(time * 6.283 + i) * dt * 0.4;
          arr[i + 2] += Math.cos(time * 6.283 + i * 1.3) * dt * 0.4;
        }
        // Recycle below the volume back to a random spot near the top.
        if (y < cy - HALF) {
          arr[i] = cx + (Math.random() - 0.5) * SPAN;
          y = cy + HALF - Math.random() * 2;
          arr[i + 2] = cz + (Math.random() - 0.5) * SPAN;
        }
        // Keep particles inside the horizontal slab as the camera moves.
        if (arr[i] < cx - HALF || arr[i] > cx + HALF) arr[i] = cx + (Math.random() - 0.5) * SPAN;
        if (arr[i + 2] < cz - HALF || arr[i + 2] > cz + HALF) arr[i + 2] = cz + (Math.random() - 0.5) * SPAN;
        arr[i + 1] = y;
      }
      this.geometry.attributes.position.needsUpdate = true;
    }

    // ---- audio level + sky dim (ramped) -----------------------------------
    const targetLevel = this.active ? (this._mode === 'rain' ? 1 : 0.3) : 0;
    this.rainLevel += (targetLevel - this.rainLevel) * Math.min(1, dt * 0.6);
    this.audio.setRain(this.rainLevel);

    const targetDim = this.active ? (this._mode === 'rain' ? 0.35 : 0.2) : 0;
    this.dim += (targetDim - this.dim) * Math.min(1, dt * 0.5);

    // ---- thunder (rain only) ----------------------------------------------
    if (this.active && this._mode === 'rain') {
      this._thunderTimer -= dt;
      if (this._thunderTimer <= 0) {
        this.audio.thunder();
        this.flashThisFrame = true;
        this._thunderTimer = randThunder();
      }
    }
  }

  get isPrecipitating() {
    return this.active;
  }

  get mode() {
    return this._mode;
  }

  get skyDim() {
    return this.dim;
  }

  get flash() {
    return this.flashThisFrame;
  }

  serialize() {
    return { state: this.state, timer: this.timer };
  }

  restore(data) {
    if (!data) return;
    if (data.state === 'clear' || data.state === 'precipitating') this.state = data.state;
    if (typeof data.timer === 'number') this.timer = data.timer;
  }

  dispose() {
    this.scene.remove(this.points);
    this.geometry.dispose();
    this.material.dispose();
  }
}

function randDuration() {
  const { minDurationSec, maxDurationSec } = CONFIG.weather;
  return minDurationSec + Math.random() * (maxDurationSec - minDurationSec);
}

function randThunder() {
  return 8 + Math.random() * 12; // every ~8-20s
}
