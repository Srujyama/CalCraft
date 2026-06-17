import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { ITEM } from '../world/Block.js';
import { Mob, part } from './Mob.js';

const MC = CONFIG.mobsCombat;

let baseMaterials = null;

/**
 * The creeper: hostile, spawns at night, chases players silently and
 * detonates when close — a fuse hisses, the body swells, then it
 * explodes. Survives daylight. Drops gunpowder.
 */
export class Creeper extends Mob {
  constructor(world, x, y, z) {
    super(world, x, y, z, MC.creeperHealth);
    this.halfW = 0.3;
    this.height = 1.7;
    this.moveSpeed = MC.creeperSpeed;
    this.object = this._buildModel();
    this.object.position.copy(this.position);
    this._repathTimer = 0;
    this._fuse = 0;
    this._tickTimer = 0;
  }

  /** ctx: {playerPos, daylight, playerDead, playerCreative, onExplode, onSound} */
  think(dt, ctx) {
    this._repathTimer -= dt;

    const dist = this.position.distanceTo(ctx.playerPos);
    const targetable = !ctx.playerDead && !ctx.playerCreative;

    // Fuse: arm within blast range, defuse if the player escapes.
    if (targetable && dist < MC.creeperBlastRange) {
      if (this._fuse <= 0) {
        ctx.onSound?.('creeperHiss');
        this._tickTimer = 0;
      }
      this._fuse += dt;
      this._tickTimer -= dt;
      if (this._tickTimer <= 0) {
        this._tickTimer = 0.4;
        ctx.onSound?.('fuse');
      }
      // Stand still and face the player while priming.
      this.state = 'idle';
      this._path = null;
      this.velocity.x = 0;
      this.velocity.z = 0;
      this.faceToward(ctx.playerPos, dt, 10);
      if (this._fuse >= MC.creeperFuseSec) {
        ctx.onExplode?.(this.position.x, this.position.y, this.position.z, MC.creeperPower);
        this.dead = true;
      }
      this._applySwell();
      return;
    } else if (this._fuse > 0) {
      this._fuse = 0;
      this._applySwell();
    }

    // Chase: repath periodically with a straight-shamble fallback.
    if (targetable && dist < MC.zombieAggroRange) {
      if (this._repathTimer <= 0) {
        this._repathTimer = 1.2;
        this.state = this.walkTo(ctx.playerPos, MC.creeperSpeed) ? 'chase' : 'shamble';
      }
      if (this.state === 'chase') {
        this.followPath(dt);
      } else {
        this.faceToward(ctx.playerPos, dt, 8);
        const dir = ctx.playerPos.clone().sub(this.position).setY(0).normalize();
        this.velocity.x = dir.x * MC.creeperSpeed * 0.7;
        this.velocity.z = dir.z * MC.creeperSpeed * 0.7;
        if (this.onGround && Math.random() < 0.04) this.velocity.y = CONFIG.mobs.jumpSpeed;
      }
      return;
    }

    // No target: slow wander.
    if (this.state === 'idle' && this._stateTimer <= 0) {
      const target = this.pickWanderTarget(12);
      if (target && this.walkTo(target, MC.creeperSpeed * 0.5)) this.state = 'walk';
      else this._stateTimer = 1 + Math.random() * 3;
    } else if (this.state === 'walk' || this.state === 'chase') {
      this.followPath(dt);
    }
  }

  /** Swell the body in proportion to fuse progress. */
  _applySwell() {
    const progress = Math.min(1, this._fuse / MC.creeperFuseSec);
    this.object.scale.setScalar(1 + progress * 0.3);
  }

  drops() {
    return [{ id: ITEM.GUNPOWDER, count: 1 + Math.floor(Math.random() * 2) }];
  }

  _buildModel() {
    if (!baseMaterials) {
      baseMaterials = {
        body: new THREE.MeshLambertMaterial({ color: 0x4a8a3a }),
        head: new THREE.MeshLambertMaterial({ color: 0x3a7a2a }),
        face: new THREE.MeshLambertMaterial({ color: 0x101010 }),
      };
    }
    const body = this.tintable(baseMaterials.body);
    const headM = this.tintable(baseMaterials.head);

    const g = new THREE.Group();
    // Forward is +Z.
    part(g, body, 0.5, 0.78, 0.3, 0, 1.05, 0); // tall torso
    const head = part(g, headM, 0.46, 0.46, 0.46, 0, 1.62, 0);

    // Face: two dark eyes and a frowning mouth.
    for (const ex of [-0.11, 0.11]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.04), baseMaterials.face);
      eye.position.set(ex, 0.06, 0.23);
      head.add(eye);
    }
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.04), baseMaterials.face);
    mouth.position.set(0, -0.12, 0.23);
    head.add(mouth);
    for (const mx of [-0.1, 0.1]) {
      const jowl = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.04), baseMaterials.face);
      jowl.position.set(mx, -0.04, 0.23);
      head.add(jowl);
    }

    // Four short legs (two front, two back) at the corners.
    const legs = [];
    for (const [lx, lz] of [[-0.14, 0.16], [0.14, 0.16], [-0.14, -0.16], [0.14, -0.16]]) {
      const pivot = new THREE.Group();
      pivot.position.set(lx, 0.46, lz);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.46, 0.18), body);
      leg.position.y = -0.23;
      pivot.add(leg);
      g.add(pivot);
      legs.push(pivot);
    }
    g.userData.legs = legs;
    return g;
  }
}
