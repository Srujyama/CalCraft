import * as THREE from 'three';
import { CONFIG, SETTINGS } from '../config.js';
import { B } from '../world/Block.js';
import { CS } from '../world/Chunk.js';
import { moveWithCollisions, bodyContacts } from '../core/physics.js';

/** XP required to reach the NEXT level from the given level (MC-like-ish). */
export function xpToNext(level) {
  if (level < 16) return 2 * level + 7;
  if (level < 31) return 5 * level - 38;
  return 9 * level - 158;
}

const PITCH_LIMIT = Math.PI / 2 - 0.001;
const P = CONFIG.player;

/**
 * First-person player controller.
 *
 * Physics (gravity, jumping, collisions, swimming) runs on the fixed
 * timestep in `update`. Mouse look and the camera transform run per
 * rendered frame in `updateLook`, with the camera position interpolated
 * between the last two physics states so 60 Hz physics renders smoothly
 * on high-refresh displays.
 *
 * `F` toggles fly mode (creative-style: Space up, C down, no gravity).
 */
export class Player {
  constructor(world, input, aspect) {
    this.world = world;
    this.input = input;

    this.camera = new THREE.PerspectiveCamera(
      SETTINGS.fov, aspect, CONFIG.camera.near, CONFIG.camera.far
    );
    this.camera.rotation.order = 'YXZ';

    this.position = new THREE.Vector3(8.5, 40, 8.5); // feet, bottom-center
    this.velocity = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = 0;
    this.fly = false;
    this.onGround = false;
    this.inWater = false;
    this.sprinting = false;
    this.sneaking = false;

    /** Creative mode: no damage/hunger, flight allowed. Set by Game. */
    this.creative = false;

    // Survival stats.
    const S = CONFIG.survival;
    this.health = S.maxHealth;
    this.hunger = S.maxHunger;
    this.air = S.maxAirSec;
    this.dead = false;
    this._exhaustion = 0;
    this._invuln = 0;
    this._regenTimer = 0;
    this._starveTimer = 0;
    this._drownTimer = 0;
    this._peakY = -Infinity; // highest point of the current fall

    // Experience.
    this.level = 0;
    this.xpProgress = 0; // fraction toward next level [0,1)
    this._xp = 0; // raw XP within the current level
    this.totalXp = 0;

    // Armor: defense points contributed by equipped armor (set by Game).
    this.armorPoints = 0;

    // Fire / lava burning.
    this._fireTimer = 0; // seconds of remaining burn
    this._burnTickTimer = 0;
    this.inLava = false;

    /** Hooks the Game wires to audio/UI. */
    this.events = { step: null, land: null, splash: null, hurt: null, death: null, levelUp: null, burn: null };

    this._prevPos = this.position.clone();
    this._stepDistance = 0;
    this._wasInWater = false;
    this._fovCurrent = SETTINGS.fov;

    // Scratch
    this._fwd = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._wish = new THREE.Vector3();
  }

  /** Find a safe, dry, walkable column near the given x/z and stand on it. */
  spawn(wx = 8.5, wz = 8.5) {
    const cx = Math.floor(wx);
    const cz = Math.floor(wz);
    // Expanding square rings: covers all quadrants, nearest columns first.
    for (let r = 0; r <= 14; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue; // ring shell only
          if (this._tryStandAt(cx + dx, cz + dz)) return;
        }
      }
    }
    // Nothing standable nearby (all ocean / unloaded): float at sea level.
    this.position.set(wx, CONFIG.world.seaLevel + 2, wz);
    this._prevPos.copy(this.position);
  }

  _tryStandAt(px, pz) {
    const y = this.world.findSurfaceY(px, pz);
    if (y <= CONFIG.world.seaLevel) return false; // unloaded (-1) or wet
    // Ground must be real terrain — never a tree canopy or trunk top.
    const surface = this.world.getBlock(px, y, pz);
    if (surface !== B.GRASS && surface !== B.SAND && surface !== B.STONE) return false;
    if (this.world.getBlock(px, y + 1, pz) !== B.AIR) return false;
    if (this.world.getBlock(px, y + 2, pz) !== B.AIR) return false;
    this.position.set(px + 0.5, y + 1.01, pz + 0.5);
    this.velocity.set(0, 0, 0);
    this._prevPos.copy(this.position);
    return true;
  }

  /** Fixed-timestep physics. Only called while state === 'playing'. */
  update(dt) {
    this._prevPos.copy(this.position);
    if (this.dead) return;

    // Fell out of the world (dug through the floor, glitched)? Respawn
    // on the nearest safe column instead of falling forever. Creative
    // flyers are exempt — they can dip below the world freely.
    if (this.position.y < -16 && !this.creative) {
      this.spawn(this.position.x, this.position.z);
      return;
    }

    this._invuln = Math.max(0, this._invuln - dt);

    const halfW = P.width / 2;

    // Don't integrate while any part of the AABB overhangs a still-loading
    // chunk: missing chunks read as air, so we'd fall through terrain that
    // hasn't generated yet (or get embedded when it does).
    if (
      !this.world.isReadyAt(this.position.x - halfW, this.position.z - halfW) ||
      !this.world.isReadyAt(this.position.x + halfW, this.position.z - halfW) ||
      !this.world.isReadyAt(this.position.x - halfW, this.position.z + halfW) ||
      !this.world.isReadyAt(this.position.x + halfW, this.position.z + halfW)
    ) {
      return;
    }

    const input = this.input;

    const contacts = bodyContacts(this.world, this.position, halfW, P.height * 0.7);
    this.inWater = contacts.water;
    this.inLava = contacts.lava;
    // Lava moves you like a thick fluid (handled in _updateSwim via a flag).
    const inFluid = this.inWater || this.inLava;

    // --- wish direction from keys, on the yaw plane ---
    this._fwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    // Camera-right = forward x up = (-fwd.z, 0, fwd.x).
    this._right.set(-this._fwd.z, 0, this._fwd.x);
    this._wish.set(0, 0, 0);
    if (input.isDown('KeyW')) this._wish.add(this._fwd);
    if (input.isDown('KeyS')) this._wish.sub(this._fwd);
    if (input.isDown('KeyD')) this._wish.add(this._right);
    if (input.isDown('KeyA')) this._wish.sub(this._right);
    const moving = this._wish.lengthSq() > 0;
    if (moving) this._wish.normalize();

    const wantSprint = input.isDown('ShiftLeft') || input.isDown('ShiftRight');
    this.sneaking =
      (input.isDown('AltLeft') || input.isDown('AltRight')) &&
      !this.fly && !inFluid;
    this.sprinting = wantSprint && moving && !inFluid && !this.sneaking;

    if (this.fly) {
      this._updateFly(dt, moving, wantSprint);
    } else if (inFluid) {
      this._updateSwim(dt, moving, this.inLava);
    } else {
      this._updateWalk(dt, moving);
    }

    const wasOnGround = this.onGround;
    const fallSpeed = this.velocity.y;
    const res = moveWithCollisions(
      this.world, this.position, this.velocity, halfW, P.height, dt
    );
    this.onGround = res.onGround;

    // Fall damage: track the apex of the fall, settle the bill on landing.
    if (!this.onGround && !this.inWater && !this.fly) {
      this._peakY = Math.max(this._peakY, this.position.y);
    } else {
      if (
        this.onGround && !wasOnGround && !this.fly &&
        this._peakY > -Infinity && !this.creative
      ) {
        const fall = this._peakY - this.position.y;
        const dmg = Math.floor(fall - CONFIG.survival.fallSafeBlocks);
        if (dmg > 0) this.damage(dmg);
      }
      this._peakY = this.inWater || this.fly ? -Infinity : this.position.y;
    }

    // Landing thump after a real fall.
    if (!wasOnGround && this.onGround && fallSpeed < -8 && this.events.land) {
      this.events.land(this._groundBlock());
    }
    // Splash on water entry.
    if (this.inWater && !this._wasInWater && this.events.splash) {
      this.events.splash();
    }
    this._wasInWater = this.inWater;

    this._updateSurvivalStats(dt, moving, contacts);

    // Footsteps by distance travelled on the ground.
    if (this.onGround && moving && !this.inWater) {
      this._stepDistance += Math.hypot(
        this.position.x - this._prevPos.x,
        this.position.z - this._prevPos.z
      );
      if (this._stepDistance > 2.1) {
        this._stepDistance = 0;
        if (this.events.step) this.events.step(this._groundBlock());
      }
    }
  }

  _updateWalk(dt, moving) {
    const S = CONFIG.survival;
    const speed = this.sneaking ? S.sneakSpeed : this.sprinting ? P.sprintSpeed : P.walkSpeed;
    const accel = this.onGround ? 10 : 2.5; // weaker air control
    this.velocity.x = approach(this.velocity.x, this._wish.x * speed, accel * speed * dt);
    this.velocity.z = approach(this.velocity.z, this._wish.z * speed, accel * speed * dt);

    // Sneak edge guard: cancel motion that would carry the feet off the
    // ledge entirely.
    if (this.sneaking && this.onGround) {
      const hw = P.width / 2;
      if (this.velocity.x !== 0 &&
          !this._hasGroundAt(this.position.x + this.velocity.x * dt, this.position.z, hw)) {
        this.velocity.x = 0;
      }
      if (this.velocity.z !== 0 &&
          !this._hasGroundAt(this.position.x, this.position.z + this.velocity.z * dt, hw)) {
        this.velocity.z = 0;
      }
    }

    this.velocity.y -= P.gravity * dt;
    if (this.input.isDown('Space') && this.onGround) {
      this.velocity.y = P.jumpSpeed;
      this._exhaustion += 0.2;
    }
    // Terminal velocity keeps fall speed under one block per physics step.
    this.velocity.y = Math.max(this.velocity.y, -50);
  }

  /** Any solid ground under the candidate footprint? (sneak edge guard) */
  _hasGroundAt(x, z, hw) {
    const y = Math.floor(this.position.y - 0.4);
    return (
      this.world.isSolidAt(Math.floor(x - hw), y, Math.floor(z - hw)) ||
      this.world.isSolidAt(Math.floor(x + hw), y, Math.floor(z - hw)) ||
      this.world.isSolidAt(Math.floor(x - hw), y, Math.floor(z + hw)) ||
      this.world.isSolidAt(Math.floor(x + hw), y, Math.floor(z + hw))
    );
  }

  // ---- survival stats ---------------------------------------------------------

  _updateSurvivalStats(dt, moving, contacts = null) {
    if (this.creative) return;
    const S = CONFIG.survival;

    // Lava: ignite + immediate damage. Cactus: prickle damage. Water douses.
    if (contacts) {
      if (contacts.lava) {
        this._fireTimer = Math.max(this._fireTimer, 6);
        this._burnTickTimer += dt;
        if (this._burnTickTimer >= 0.5) { this._burnTickTimer = 0; this.damage(2); }
      }
      if (contacts.cactus) {
        this._burnTickTimer += dt;
        if (this._burnTickTimer >= 0.5) { this._burnTickTimer = 0; this.damage(1); }
      }
      if (contacts.water) this._fireTimer = 0;
    }
    // Burning out over time (fire from lava lingers a few seconds).
    if (this._fireTimer > 0) {
      this._fireTimer = Math.max(0, this._fireTimer - dt);
      this.events.burn?.(this._fireTimer > 0);
      this._burnTickTimer += dt;
      if (this._burnTickTimer >= 0.5) { this._burnTickTimer = 0; this.damage(1); }
    } else {
      this.events.burn?.(false);
    }

    // Exhaustion from activity drains hunger.
    this._exhaustion += dt * 0.006; // baseline metabolism
    if (this.sprinting && moving) this._exhaustion += dt * 0.1 * P.sprintSpeed;
    if (this._exhaustion >= S.exhaustionPerHunger) {
      this._exhaustion -= S.exhaustionPerHunger;
      this.hunger = Math.max(0, this.hunger - 1);
    }

    // Drowning.
    if (this.isEyeUnderwater()) {
      this.air = Math.max(0, this.air - dt);
      if (this.air <= 0) {
        this._drownTimer += dt;
        if (this._drownTimer >= 1) {
          this._drownTimer -= 1;
          this.damage(CONFIG.survival.drownDamagePerSec);
        }
      }
    } else {
      this.air = Math.min(S.maxAirSec, this.air + dt * 4);
      this._drownTimer = 0;
    }

    // Regeneration / starvation.
    if (this.hunger >= S.regenHungerMin && this.health < S.maxHealth) {
      this._regenTimer += dt;
      if (this._regenTimer >= S.regenIntervalSec) {
        this._regenTimer = 0;
        this.health = Math.min(S.maxHealth, this.health + 1);
        this._exhaustion += 1.5;
      }
    } else if (this.hunger <= 0) {
      this._starveTimer += dt;
      if (this._starveTimer >= S.starveIntervalSec) {
        this._starveTimer = 0;
        if (this.health > 1) this.damage(1); // starvation stops at half a heart
      }
    } else {
      this._regenTimer = 0;
      this._starveTimer = 0;
    }
  }

  /**
   * @param {number} amount half-hearts
   * @param {THREE.Vector3|null} knockbackDir horizontal push direction
   */
  damage(amount, knockbackDir = null) {
    if (this.creative || this.dead || this._invuln > 0 || amount <= 0) return;
    // Armor reduces incoming damage (each point ~4%, capped at 80%).
    if (this.armorPoints > 0) {
      const reduction = Math.min(0.8, this.armorPoints * 0.04);
      amount = amount * (1 - reduction);
    }
    this.health = Math.max(0, this.health - amount);
    this._invuln = CONFIG.survival.invulnSec;
    if (knockbackDir) {
      this.velocity.x += knockbackDir.x * 7;
      this.velocity.z += knockbackDir.z * 7;
      this.velocity.y = Math.max(this.velocity.y, 4);
    }
    if (this.events.hurt) this.events.hurt(this.health);
    if (this.health <= 0) {
      this.dead = true;
      if (this.events.death) this.events.death();
    }
  }

  /**
   * @param {number} foodPoints hunger restored
   * @param {number} heal half-hearts of instant healing (golden apple)
   * @returns {boolean} true if the food was consumed.
   */
  eat(foodPoints, heal = 0) {
    if (this.creative) return false;
    const full = this.hunger >= CONFIG.survival.maxHunger;
    // A golden apple (heal > 0) can be eaten even when full.
    if (full && heal <= 0) return false;
    this.hunger = Math.min(CONFIG.survival.maxHunger, this.hunger + foodPoints);
    if (heal > 0) this.heal(heal);
    return true;
  }

  heal(amount) {
    if (this.dead) return;
    this.health = Math.min(CONFIG.survival.maxHealth, this.health + amount);
  }

  /** Add experience; rolls levels and fires the levelUp event. */
  addXp(amount) {
    if (amount <= 0) return;
    this._xp += amount;
    this.totalXp += amount;
    let leveled = false;
    while (this._xp >= xpToNext(this.level)) {
      this._xp -= xpToNext(this.level);
      this.level++;
      leveled = true;
    }
    this.xpProgress = this._xp / xpToNext(this.level);
    if (leveled) this.events.levelUp?.(this.level);
  }

  /** Spend levels (enchanting). Returns true if affordable. */
  spendLevels(n) {
    if (this.level < n) return false;
    this.level -= n;
    this._xp = Math.min(this._xp, xpToNext(this.level) - 1);
    if (this._xp < 0) this._xp = 0;
    this.xpProgress = this._xp / xpToNext(this.level);
    return true;
  }

  setOnFire(seconds) {
    this._fireTimer = Math.max(this._fireTimer, seconds);
  }

  get onFire() {
    return this._fireTimer > 0;
  }

  /** Reset stats and stand at the given point (respawn after death). */
  respawn(spawnPoint) {
    const S = CONFIG.survival;
    this.health = S.maxHealth;
    this.hunger = S.maxHunger;
    this.air = S.maxAirSec;
    this.dead = false;
    this._invuln = 1;
    this._exhaustion = 0;
    this._peakY = -Infinity;
    this._fireTimer = 0;
    this.velocity.set(0, 0, 0);
    this.spawn(spawnPoint.x, spawnPoint.z);
  }

  _updateSwim(dt, moving, lava = false) {
    // Lava is thicker: more drag, weaker upward swim.
    const dragCoef = lava ? P.waterDrag * 2.2 : P.waterDrag;
    const swim = lava ? P.swimSpeed * 0.45 : P.swimSpeed;
    const upSpeed = lava ? P.swimUpSpeed * 0.5 : P.swimUpSpeed;
    const drag = 1 / (1 + dragCoef * dt);
    this.velocity.x = (this.velocity.x + this._wish.x * swim * 4 * dt) * drag;
    this.velocity.z = (this.velocity.z + this._wish.z * swim * 4 * dt) * drag;
    this.velocity.y = (this.velocity.y - P.waterGravity * dt) * drag;
    if (this.input.isDown('Space')) {
      this.velocity.y = approach(this.velocity.y, upSpeed, 20 * dt);
    }
  }

  _updateFly(dt, moving, sprint) {
    const speed = P.flySpeed * (sprint ? P.flySprintMultiplier : 1);
    const target = this._wish.clone().multiplyScalar(speed);
    if (this.input.isDown('Space')) target.y += speed * 0.8;
    if (this.input.isDown('KeyC')) target.y -= speed * 0.8;
    this.velocity.x = approach(this.velocity.x, target.x, speed * 8 * dt);
    this.velocity.y = approach(this.velocity.y, target.y, speed * 8 * dt);
    this.velocity.z = approach(this.velocity.z, target.z, speed * 8 * dt);
  }

  toggleFly() {
    if (!this.creative) return; // flight is a creative-mode power
    this.fly = !this.fly;
    if (this.fly) this.velocity.y = 0;
  }

  /**
   * Per-frame look + camera placement.
   * @param {number} delta frame seconds
   * @param {number} alpha interpolation between previous and current
   *                       physics positions
   * @param {boolean} acceptLook whether mouse look is active (pointer locked)
   */
  updateLook(delta, alpha, acceptLook) {
    if (acceptLook) {
      const { dx, dy } = this.input.consumeMouseDelta();
      const sens = 0.0022 * SETTINGS.mouseSensitivity;
      this.yaw -= dx * sens;
      this.pitch -= dy * sens;
      this.pitch = THREE.MathUtils.clamp(this.pitch, -PITCH_LIMIT, PITCH_LIMIT);
    }
    this.camera.rotation.set(this.pitch, this.yaw, 0);

    // While physics isn't running (menu/inventory), _prevPos goes stale;
    // interpolating against it with a cycling alpha would jitter the
    // camera. Snap to the authoritative position instead.
    const a = acceptLook ? Math.min(alpha, 1) : 1;
    const eye = P.eyeHeight - (this.sneaking ? 0.12 : 0);
    this.camera.position.set(
      this._prevPos.x + (this.position.x - this._prevPos.x) * a,
      this._prevPos.y + (this.position.y - this._prevPos.y) * a + eye,
      this._prevPos.z + (this.position.z - this._prevPos.z) * a
    );

    // Sprint FOV kick.
    const targetFov = SETTINGS.fov + (this.sprinting ? P.sprintFovKick : 0);
    this._fovCurrent += (targetFov - this._fovCurrent) * Math.min(1, delta * 10);
    if (Math.abs(this.camera.fov - this._fovCurrent) > 0.01) {
      this.camera.fov = this._fovCurrent;
      this.camera.updateProjectionMatrix();
    }
  }

  isEyeUnderwater() {
    return this.world.isWaterAt(
      this.camera.position.x, this.camera.position.y, this.camera.position.z
    );
  }

  chunkCoords() {
    return [Math.floor(this.position.x / CS), Math.floor(this.position.z / CS)];
  }

  _groundBlock() {
    return this.world.getBlock(
      Math.floor(this.position.x),
      Math.floor(this.position.y - 0.5),
      Math.floor(this.position.z)
    );
  }

  setAspect(aspect) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  serialize() {
    return {
      pos: this.position.toArray(),
      yaw: this.yaw,
      pitch: this.pitch,
      fly: this.fly,
      health: this.health,
      hunger: this.hunger,
      air: this.air,
      level: this.level,
      xp: this._xp,
      totalXp: this.totalXp,
    };
  }

  restore(data) {
    if (!data) return;
    this.position.fromArray(data.pos);
    this._prevPos.copy(this.position);
    this.yaw = data.yaw ?? 0;
    this.pitch = data.pitch ?? 0;
    this.fly = !!data.fly;
    const S = CONFIG.survival;
    this.health = data.health ?? S.maxHealth;
    this.hunger = data.hunger ?? S.maxHunger;
    this.air = data.air ?? S.maxAirSec;
    this.level = data.level ?? 0;
    this._xp = data.xp ?? 0;
    this.totalXp = data.totalXp ?? 0;
    this.xpProgress = this._xp / xpToNext(this.level);
    this.dead = this.health <= 0;
  }
}

function approach(current, target, maxDelta) {
  const d = target - current;
  if (Math.abs(d) <= maxDelta) return target;
  return current + Math.sign(d) * maxDelta;
}
