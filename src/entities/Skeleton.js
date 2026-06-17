import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { ITEM } from '../world/Block.js';
import { Mob, part } from './Mob.js';

const MC = CONFIG.mobsCombat;

let baseMaterials = null;

/**
 * The skeleton: hostile ranged archer, spawns at night, kites the player
 * while loosing arrows, burns away in daylight.
 */
export class Skeleton extends Mob {
  constructor(world, x, y, z) {
    super(world, x, y, z, MC.skeletonHealth);
    this.halfW = 0.3;
    this.height = 1.8;
    this.moveSpeed = MC.skeletonSpeed;
    this.object = this._buildModel();
    this.object.position.copy(this.position);
    this._repathTimer = 0;
    this._shootTimer = 0;
    this._burnAccum = 0;
    this._rattleTimer = 3 + Math.random() * 8;
  }

  /** ctx: {playerPos, daylight, onShootArrow, onSound} */
  think(dt, ctx) {
    // Daylight burns skeletons away.
    if (ctx.daylight > 0.5) {
      this._burnAccum += dt * MC.skeletonBurnPerSec;
      if (this._burnAccum >= 1) {
        this.hurt(Math.floor(this._burnAccum), null);
        this._burnAccum %= 1;
      }
    }

    this._shootTimer -= dt;
    this._repathTimer -= dt;
    this._rattleTimer -= dt;

    const dist = this.position.distanceTo(ctx.playerPos);

    if (this._rattleTimer <= 0 && dist < 16) {
      this._rattleTimer = 5 + Math.random() * 9;
      ctx.onSound?.('skeleton');
    }

    // Creative/dead players are invisible to hostiles, like Minecraft.
    if (dist < MC.skeletonShootRange && !ctx.playerDead && !ctx.playerCreative) {
      // Too close: kite away from the player.
      if (dist < 5) {
        const away = this.position.clone().sub(ctx.playerPos).setY(0).normalize();
        if (this._repathTimer <= 0) {
          this._repathTimer = 1.2;
          const target = this.pickWanderTargetInDirection(away, 8);
          this.state = target && this.walkTo(target, MC.skeletonSpeed) ? 'walk' : 'idle';
        }
        if (this.state === 'walk') this.followPath(dt);
        this.faceToward(ctx.playerPos, dt, 8);
      } else {
        // In range: hold position, face the player, loose arrows.
        this.state = 'idle';
        this._path = null;
        this.velocity.x = 0;
        this.velocity.z = 0;
        this.faceToward(ctx.playerPos, dt, 10);
      }

      // Fire on cooldown whenever the player is in shooting range.
      if (this._shootTimer <= 0) {
        this._shootTimer = MC.skeletonShootCooldown;
        ctx.onShootArrow?.(this.position, ctx.playerPos);
      }
      return;
    }

    // Out of range but aware: approach to within shoot range, repath periodically.
    if (dist < MC.skeletonShootRange * 2 && !ctx.playerDead && !ctx.playerCreative) {
      if (this._repathTimer <= 0) {
        this._repathTimer = 1.2;
        this.state = this.walkTo(ctx.playerPos, MC.skeletonSpeed) ? 'chase' : 'idle';
      }
      if (this.state === 'chase') this.followPath(dt);
      return;
    }

    // No target: slow wander.
    if (this.state === 'idle' && this._stateTimer <= 0) {
      const target = this.pickWanderTarget(12);
      if (target && this.walkTo(target, MC.skeletonSpeed * 0.5)) this.state = 'walk';
      else this._stateTimer = 1 + Math.random() * 3;
    } else if (this.state === 'walk' || this.state === 'chase') {
      this.followPath(dt);
    }
  }

  pickWanderTargetInDirection(dir, dist) {
    const tx = this.position.x + dir.x * dist + (Math.random() - 0.5) * 4;
    const tz = this.position.z + dir.z * dist + (Math.random() - 0.5) * 4;
    const sy = this.world.findSurfaceY(Math.floor(tx), Math.floor(tz));
    if (sy < 0) return null;
    return new THREE.Vector3(tx, sy + 1, tz);
  }

  drops() {
    return [
      { id: ITEM.BONE, count: 1 + Math.floor(Math.random() * 2) },
      { id: ITEM.ARROW, count: Math.floor(Math.random() * 3) },
    ].filter((d) => d.count > 0);
  }

  _buildModel() {
    if (!baseMaterials) {
      baseMaterials = {
        bone: new THREE.MeshLambertMaterial({ color: 0xe8e8e0 }),
        eye: new THREE.MeshLambertMaterial({ color: 0x101010 }),
      };
    }
    const bone = this.tintable(baseMaterials.bone);

    const g = new THREE.Group();
    // Forward is +Z.
    part(g, bone, 0.4, 0.66, 0.22, 0, 1.05, 0); // torso
    const head = part(g, bone, 0.42, 0.42, 0.42, 0, 1.6, 0);
    for (const ex of [-0.1, 0.1]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.04), baseMaterials.eye);
      eye.position.set(ex, 0.02, 0.22);
      head.add(eye);
    }

    // Left arm at the side, right arm raised forward as if drawing a bow.
    for (const ax of [-0.3, 0.3]) {
      const pivot = new THREE.Group();
      pivot.position.set(ax, 1.3, 0);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.6, 0.1), bone);
      arm.position.y = -0.26;
      pivot.add(arm);
      if (ax > 0) pivot.rotation.x = -Math.PI / 2.2;
      g.add(pivot);
    }

    // Legs pivot at the hip.
    const legs = [];
    for (const lx of [-0.1, 0.1]) {
      const pivot = new THREE.Group();
      pivot.position.set(lx, 0.72, 0);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.72, 0.12), bone);
      leg.position.y = -0.36;
      pivot.add(leg);
      g.add(pivot);
      legs.push(pivot);
    }
    g.userData.legs = legs;
    return g;
  }
}
