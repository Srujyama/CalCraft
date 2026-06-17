import * as THREE from 'three';

const MAX_PARTICLES = 250;
const QUAD_SIZE = 0.12;
const GRAVITY = 16;

/**
 * Lightweight world-space particle system: short-lived billboard sprites for
 * block-break bursts and small mining/footstep puffs.
 *
 * Each particle is a THREE.Sprite (so it always faces the camera for free)
 * sharing one cached SpriteMaterial per block id, built from the same
 * iconCanvasFor() icons the inventory uses — so the dust matches the block
 * color. Particles are pooled into a flat array, capped at MAX_PARTICLES;
 * spawning past the cap recycles the oldest. They fall under gravity with a
 * little drag, then shrink and fade out over a short lifetime before
 * despawning.
 */
export class Particles {
  constructor(scene, atlas) {
    this.scene = scene;
    this.atlas = atlas;
    this.active = [];
    this._spriteMaterials = new Map(); // block id -> SpriteMaterial
  }

  /**
   * Block-break burst: ~10-16 dust particles popping out of the block center.
   * @param {number} x block coordinate
   * @param {number} y block coordinate
   * @param {number} z block coordinate
   * @param {number} blockId source block (its icon supplies the texture)
   */
  blockBreak(x, y, z, blockId) {
    _center.set(x + 0.5, y + 0.5, z + 0.5);
    const count = 10 + Math.floor(Math.random() * 7);
    this.spawn(_center, count, { spriteId: blockId, life: 0.7, speed: 2.4 });
  }

  /**
   * Small 3-4 particle puff for mining feedback / footsteps.
   * @param {number} x block coordinate
   * @param {number} y block coordinate
   * @param {number} z block coordinate
   * @param {number} blockId source block (its icon supplies the texture)
   */
  hit(x, y, z, blockId) {
    _center.set(x + 0.5, y + 0.5, z + 0.5);
    const count = 3 + Math.floor(Math.random() * 2);
    this.spawn(_center, count, { spriteId: blockId, life: 0.5, speed: 1.4 });
  }

  /**
   * Generic spawner used by the helpers above.
   * @param {THREE.Vector3} pos burst origin (copied, not retained)
   * @param {number} count particles to emit
   * @param {object} [opts]
   * @param {number} [opts.spriteId] block id whose icon textures the particles
   * @param {number|THREE.Color} [opts.color] solid color when no spriteId
   * @param {number} [opts.life] lifetime in seconds (jittered per particle)
   * @param {number} [opts.speed] outward velocity scale
   */
  spawn(pos, count, opts = {}) {
    const life = opts.life ?? 0.8;
    const speed = opts.speed ?? 2;
    // Tolerate a plain {x,y,z} as well as a THREE.Vector3.
    const ox = pos.x, oy = pos.y, oz = pos.z;
    const baseMaterial = this._materialFor(opts);
    for (let i = 0; i < count; i++) {
      if (this.active.length >= MAX_PARTICLES) this._remove(0);
      // Per-sprite material clone so each particle fades independently —
      // the texture map is shared, so this is cheap.
      const material = baseMaterial.clone();
      const sprite = new THREE.Sprite(material);
      const size = QUAD_SIZE * (0.7 + Math.random() * 0.6);
      sprite.scale.setScalar(size);
      sprite.position.set(ox, oy, oz);
      this.scene.add(sprite);
      this.active.push({
        sprite,
        baseSize: size,
        pos: new THREE.Vector3(ox, oy, oz),
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * speed,
          Math.random() * speed * 0.8 + speed * 0.3,
          (Math.random() - 0.5) * speed
        ),
        age: 0,
        life: life * (0.7 + Math.random() * 0.6),
      });
    }
  }

  /**
   * Integrate, age, scale-down and cull all active particles.
   * @param {number} dt frame delta in seconds
   */
  update(dt) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.age += dt;
      if (p.age >= p.life) {
        this._remove(i);
        continue;
      }
      p.vel.y -= GRAVITY * dt;
      const drag = 1 / (1 + 3 * dt);
      p.vel.x *= drag;
      p.vel.z *= drag;
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      p.pos.z += p.vel.z * dt;
      p.sprite.position.copy(p.pos);
      // Shrink toward the end of life so they fizzle out rather than blink.
      const t = 1 - p.age / p.life;
      p.sprite.scale.setScalar(p.baseSize * (0.3 + 0.7 * t));
      p.sprite.material.opacity = Math.min(1, t * 2);
    }
  }

  /** SpriteMaterial for a spawn request: cached per block id, or a one-off color. */
  _materialFor(opts) {
    if (opts.spriteId !== undefined) {
      const id = opts.spriteId;
      let mat = this._spriteMaterials.get(id);
      if (!mat) {
        const tex = new THREE.CanvasTexture(this.atlas.iconCanvasFor(id));
        tex.magFilter = THREE.NearestFilter;
        tex.minFilter = THREE.NearestFilter;
        tex.generateMipmaps = false;
        mat = new THREE.SpriteMaterial({ map: tex, transparent: true, alphaTest: 0.1 });
        this._spriteMaterials.set(id, mat);
      }
      return mat;
    }
    // Colored particles get a throwaway material (disposed with the sprite).
    return new THREE.SpriteMaterial({ color: opts.color ?? 0xffffff, transparent: true });
  }

  _remove(i) {
    const p = this.active[i];
    this.scene.remove(p.sprite);
    // Each sprite owns a cloned material; dispose it (the texture map is
    // shared with the cache, so never dispose that here).
    p.sprite.material?.dispose();
    this.active.splice(i, 1);
  }

  /** Remove all particles and dispose cached materials and their textures. */
  dispose() {
    while (this.active.length) this._remove(this.active.length - 1);
    for (const mat of this._spriteMaterials.values()) {
      mat.map?.dispose();
      mat.dispose();
    }
    this._spriteMaterials.clear();
  }
}

const _center = new THREE.Vector3();
