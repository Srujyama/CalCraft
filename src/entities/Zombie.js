import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { ITEM } from '../world/Block.js';
import { Mob, part } from './Mob.js';

const MC = CONFIG.mobsCombat;

let baseMaterials = null;

/**
 * The zombie: hostile, spawns at night, chases players in range and
 * melees them, burns away in daylight.
 */
export class Zombie extends Mob {
  constructor(world, x, y, z) {
    super(world, x, y, z, MC.zombieHealth);
    this.halfW = 0.3;
    this.height = 1.8;
    this.moveSpeed = MC.zombieSpeed;
    this.object = this._buildModel();
    this.object.position.copy(this.position);
    this._repathTimer = 0;
    this._attackTimer = 0;
    this._burnAccum = 0;
    this._groanTimer = 3 + Math.random() * 8;
  }

  /** ctx: {playerPos, daylight, onAttackPlayer, onSound} */
  think(dt, ctx) {
    // Daylight burns zombies away.
    if (ctx.daylight > 0.5) {
      this._burnAccum += dt * MC.zombieBurnPerSec;
      if (this._burnAccum >= 1) {
        this.hurt(Math.floor(this._burnAccum), null);
        this._burnAccum %= 1;
      }
    }

    this._attackTimer -= dt;
    this._repathTimer -= dt;
    this._groanTimer -= dt;

    const dist = this.position.distanceTo(ctx.playerPos);

    if (this._groanTimer <= 0 && dist < 16) {
      this._groanTimer = 5 + Math.random() * 9;
      ctx.onSound?.('zombie');
    }

    // Creative players are invisible to hostiles, like Minecraft.
    if (dist < MC.zombieAggroRange && !ctx.playerDead && !ctx.playerCreative) {
      // Attack when adjacent.
      if (dist < MC.zombieAttackRange) {
        this.state = 'idle';
        this._path = null;
        this.velocity.x = 0;
        this.velocity.z = 0;
        this.faceToward(ctx.playerPos, dt, 10);
        if (this._attackTimer <= 0) {
          this._attackTimer = MC.zombieAttackCooldown;
          const dir = ctx.playerPos.clone().sub(this.position).setY(0).normalize();
          ctx.onAttackPlayer?.(MC.zombieDamage, dir);
        }
        return;
      }
      // Chase: repath periodically.
      if (this._repathTimer <= 0) {
        this._repathTimer = 1.2;
        this.state = this.walkTo(ctx.playerPos, MC.zombieSpeed) ? 'chase' : 'shamble';
      }
      if (this.state === 'chase') {
        this.followPath(dt);
      } else {
        // No path: shamble straight at the player every tick (friction
        // would otherwise bleed off a once-per-repath impulse).
        this.faceToward(ctx.playerPos, dt, 8);
        const dir = ctx.playerPos.clone().sub(this.position).setY(0).normalize();
        this.velocity.x = dir.x * MC.zombieSpeed * 0.7;
        this.velocity.z = dir.z * MC.zombieSpeed * 0.7;
        if (this.onGround && Math.random() < 0.04) this.velocity.y = CONFIG.mobs.jumpSpeed;
      }
      return;
    }

    // No target: slow wander.
    if (this.state === 'idle' && this._stateTimer <= 0) {
      const target = this.pickWanderTarget(12);
      if (target && this.walkTo(target, MC.zombieSpeed * 0.5)) this.state = 'walk';
      else this._stateTimer = 1 + Math.random() * 3;
    } else if (this.state === 'walk' || this.state === 'chase') {
      this.followPath(dt);
    }
  }

  drops() {
    const count = Math.random() < 0.7 ? 1 + Math.floor(Math.random() * 2) : 0;
    return count > 0 ? [{ id: ITEM.ROTTEN_FLESH, count }] : [];
  }

  _buildModel() {
    if (!baseMaterials) {
      baseMaterials = {
        skin: new THREE.MeshLambertMaterial({ color: 0x4e9450 }),
        shirt: new THREE.MeshLambertMaterial({ color: 0x2e8b8b }),
        pants: new THREE.MeshLambertMaterial({ color: 0x4a3a8a }),
        eye: new THREE.MeshLambertMaterial({ color: 0x101010 }),
      };
    }
    const skin = this.tintable(baseMaterials.skin);
    const shirt = this.tintable(baseMaterials.shirt);
    const pants = this.tintable(baseMaterials.pants);

    const g = new THREE.Group();
    // Forward is +Z.
    part(g, shirt, 0.5, 0.66, 0.26, 0, 1.05, 0); // torso
    const head = part(g, skin, 0.42, 0.42, 0.42, 0, 1.6, 0);
    for (const ex of [-0.1, 0.1]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.04), baseMaterials.eye);
      eye.position.set(ex, 0.04, 0.22);
      head.add(eye);
    }

    // Arms stretched forward, classic zombie.
    for (const ax of [-0.32, 0.32]) {
      const pivot = new THREE.Group();
      pivot.position.set(ax, 1.3, 0.05);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.6, 0.14), skin);
      arm.position.y = -0.26;
      pivot.add(arm);
      pivot.rotation.x = -Math.PI / 2.2;
      g.add(pivot);
    }

    // Legs pivot at the hip.
    const legs = [];
    for (const lx of [-0.13, 0.13]) {
      const pivot = new THREE.Group();
      pivot.position.set(lx, 0.72, 0);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.72, 0.18), pants);
      leg.position.y = -0.36;
      pivot.add(leg);
      g.add(pivot);
      legs.push(pivot);
    }
    g.userData.legs = legs;
    return g;
  }
}
