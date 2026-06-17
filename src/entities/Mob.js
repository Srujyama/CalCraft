import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { moveWithCollisions } from '../core/physics.js';
import { findPath } from './Pathfinder.js';

const M = CONFIG.mobs;

/**
 * Base class for walking mobs: AABB physics shared with the player,
 * A* path following with jumps and stuck detection, health/knockback,
 * and a red flash on damage. Subclasses (Pig, Zombie) supply the model,
 * AI think step, and drops.
 */
export class Mob {
  constructor(world, x, y, z, maxHealth) {
    this.world = world;
    this.position = new THREE.Vector3(x, y, z); // feet center
    this.velocity = new THREE.Vector3();
    this.yaw = Math.random() * Math.PI * 2;
    this.onGround = false;
    this.dead = false;

    this.maxHealth = maxHealth;
    this.health = maxHealth;
    this._hurtFlash = 0;

    this.state = 'idle';
    this._stateTimer = 1 + Math.random() * 3;
    this._path = null;
    this._pathIndex = 0;
    this._stuckTimer = 0;
    this._walkPhase = 0;

    /** Movement speed while path-following; subclasses override. */
    this.moveSpeed = M.walkSpeed;
    /** Box size for physics; subclasses may override before first update. */
    this.halfW = M.width / 2;
    this.height = M.height;

    this.object = null; // set by subclass
    this._tintables = []; // materials cloned per-mob for the hurt flash

    // --- breeding (passive animals only) ---
    /** Item id that puts this animal into love mode (null = can't breed). */
    this.breedFood = null;
    /** Seconds of remaining "in love" state (hearts shown, seeks a mate). */
    this.loveTimer = 0;
    /** Cooldown after breeding before it can breed again. */
    this.breedCooldown = 0;
    /** A baby: smaller, can't breed, grows up over time. */
    this.baby = false;
    /** Seconds until a baby grows into an adult. */
    this.growTimer = 0;
  }

  /** Mark this mob as a baby: shrink the model and start the grow timer. */
  makeBaby() {
    this.baby = true;
    this.growTimer = 24 + Math.random() * 12; // ~half a minute to grow
    if (this.object) this.object.scale.setScalar(0.55);
  }

  /** @param {object} ctx {playerPos, daylight, dt, onSound} */
  update(dt, ctx) {
    if (!this.world.isReadyAt(this.position.x, this.position.z)) return;
    // Every subclass think() dereferences ctx.playerPos; bail safely if the
    // context isn't fully wired yet (defensive — MobManager always sets it).
    if (!ctx || !ctx.playerPos) return;

    // Breeding timers.
    if (this.loveTimer > 0) this.loveTimer -= dt;
    if (this.breedCooldown > 0) this.breedCooldown -= dt;
    if (this.baby) {
      this.growTimer -= dt;
      if (this.growTimer <= 0) {
        this.baby = false;
        this.object.scale.setScalar(1);
      }
    }

    this._stateTimer -= dt;
    this.think(dt, ctx); // subclass AI

    // Physics. Capture intent before collisions zero blocked velocity.
    const beforeX = this.position.x;
    const beforeZ = this.position.z;
    const wanted = Math.hypot(this.velocity.x, this.velocity.z) * dt;
    this.velocity.y = Math.max(this.velocity.y - M.gravity * dt, -50);
    const res = moveWithCollisions(
      this.world, this.position, this.velocity, this.halfW, this.height, dt
    );
    this.onGround = res.onGround;

    // Stuck detection: wanted vs ACTUAL displacement after collisions.
    if (this.state === 'walk' || this.state === 'chase') {
      const moved = Math.hypot(this.position.x - beforeX, this.position.z - beforeZ);
      this._stuckTimer = wanted > 1e-4 && moved < wanted * 0.3
        ? this._stuckTimer + dt
        : Math.max(0, this._stuckTimer - dt);
      if (this._stuckTimer > 1.2) this.stopWalking();
    }

    // Friction when not actively walking.
    if (this.state !== 'walk' && this.state !== 'chase') {
      this.velocity.x *= 1 / (1 + 8 * dt);
      this.velocity.z *= 1 / (1 + 8 * dt);
    }

    // Hurt flash decay.
    if (this._hurtFlash > 0) {
      this._hurtFlash = Math.max(0, this._hurtFlash - dt * 3);
      const t = this._hurtFlash;
      for (const m of this._tintables) {
        m.color.copy(m.userData.baseColor).lerp(RED, t);
      }
    }

    // Visuals.
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    this._walkPhase += speed * dt * 5;
    this.object.position.copy(this.position);
    this.object.rotation.y = this.yaw;
    const swing = Math.sin(this._walkPhase) * Math.min(1, speed) * 0.7;
    const legs = this.object.userData.legs ?? [];
    for (let i = 0; i < legs.length; i++) {
      legs[i].rotation.x = (i % 2 === 0 ? 1 : -1) * swing;
    }
  }

  /** Subclass AI hook. */
  think(_dt, _ctx) {}

  /**
   * @param {number} amount
   * @param {THREE.Vector3|null} fromDir horizontal direction of the blow
   */
  hurt(amount, fromDir) {
    if (this.dead) return;
    this.health -= amount;
    this._hurtFlash = 1;
    if (fromDir) {
      const kb = CONFIG.mobsCombat.knockback;
      this.velocity.x += fromDir.x * kb;
      this.velocity.z += fromDir.z * kb;
      this.velocity.y = Math.max(this.velocity.y, 4.5);
    }
    if (this.health <= 0) this.dead = true;
    this.onHurt?.();
  }

  /** @returns {Array<{id:number,count:number}>} item drops on death. */
  drops() {
    return [];
  }

  // ---- shared movement helpers ----------------------------------------------

  walkTo(target, speedOverride = null) {
    this._path = findPath(this.world, this.position, target);
    if (this._path && this._path.length > 0) {
      this._pathIndex = 0;
      this._stuckTimer = 0;
      if (speedOverride !== null) this.moveSpeed = speedOverride;
      return true;
    }
    return false;
  }

  followPath(dt) {
    const wp = this._path?.[this._pathIndex];
    if (!wp) return this.stopWalking();

    const dx = wp.x - this.position.x;
    const dz = wp.z - this.position.z;
    const dist = Math.hypot(dx, dz);

    if (dist < 0.35 && Math.abs(wp.y - this.position.y) < 1.2) {
      this._pathIndex++;
      if (this._pathIndex >= this._path.length) return this.stopWalking();
      return;
    }

    this.yaw = lerpAngle(this.yaw, Math.atan2(dx, dz), Math.min(1, dt * 8));
    this.velocity.x = (dx / dist) * this.moveSpeed;
    this.velocity.z = (dz / dist) * this.moveSpeed;

    if (wp.y > this.position.y + 0.5 && this.onGround) {
      this.velocity.y = M.jumpSpeed;
    }
  }

  stopWalking() {
    this.state = 'idle';
    this._path = null;
    this._stateTimer = 2 + Math.random() * 4;
    this.velocity.x = 0;
    this.velocity.z = 0;
  }

  faceToward(point, dt, rate = 5) {
    const ty = Math.atan2(point.x - this.position.x, point.z - this.position.z);
    this.yaw = lerpAngle(this.yaw, ty, Math.min(1, dt * rate));
  }

  /** Random reachable wander target near the mob, snapped to the surface. */
  pickWanderTarget(range = 16) {
    const tx = this.position.x + (Math.random() - 0.5) * range;
    const tz = this.position.z + (Math.random() - 0.5) * range;
    const sy = this.world.findSurfaceY(Math.floor(tx), Math.floor(tz));
    if (sy < 0) return null;
    return new THREE.Vector3(tx, sy + 1, tz);
  }

  // ---- model helpers -----------------------------------------------------------

  /** Clone a material per-mob so the hurt flash doesn't tint the species. */
  tintable(material) {
    const m = material.clone();
    m.userData.baseColor = m.color.clone();
    this._tintables.push(m);
    return m;
  }

  dispose() {
    this.object.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
    });
    for (const m of this._tintables) m.dispose();
  }
}

const RED = new THREE.Color(0xff3030);

export function lerpAngle(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/** Box-part helper shared by mob model builders. */
export function part(group, material, w, h, d, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  group.add(m);
  return m;
}
