import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { ITEM } from '../world/Block.js';
import { Mob, part } from './Mob.js';

const MC = CONFIG.mobsCombat;

let baseMaterials = null;

/**
 * The spider: hostile at night, neutral by day. Fast melee that leaps
 * and clambers toward players; drops string and the occasional eye.
 */
export class Spider extends Mob {
  constructor(world, x, y, z) {
    super(world, x, y, z, MC.spiderHealth);
    this.halfW = 0.5;
    this.height = 0.7;
    this.moveSpeed = MC.spiderSpeed;
    this.object = this._buildModel();
    this.object.position.copy(this.position);
    this._repathTimer = 0;
    this._attackTimer = 0;
  }

  /** ctx: {playerPos, daylight, onAttackPlayer, onSound} */
  think(dt, ctx) {
    this._attackTimer -= dt;
    this._repathTimer -= dt;

    const dist = this.position.distanceTo(ctx.playerPos);

    // Spiders only turn hostile after dark; by day they just wander.
    const aggressive = ctx.daylight <= 0.5;

    if (aggressive && dist < MC.zombieAggroRange && !ctx.playerDead && !ctx.playerCreative) {
      // Attack when adjacent.
      if (dist < MC.spiderAttackRange) {
        this.state = 'idle';
        this._path = null;
        this.velocity.x = 0;
        this.velocity.z = 0;
        this.faceToward(ctx.playerPos, dt, 10);
        if (this._attackTimer <= 0) {
          this._attackTimer = MC.spiderAttackCooldown;
          const dir = ctx.playerPos.clone().sub(this.position).setY(0).normalize();
          ctx.onAttackPlayer?.(MC.spiderDamage, dir);
        }
        return;
      }
      // Chase: repath periodically.
      if (this._repathTimer <= 0) {
        this._repathTimer = 1.2;
        this.state = this.walkTo(ctx.playerPos, MC.spiderSpeed) ? 'chase' : 'shamble';
      }
      if (this.state === 'chase') {
        this.followPath(dt);
      } else {
        // No path: scramble straight at the player every tick (friction
        // would otherwise bleed off a once-per-repath impulse).
        this.faceToward(ctx.playerPos, dt, 8);
        const dir = ctx.playerPos.clone().sub(this.position).setY(0).normalize();
        this.velocity.x = dir.x * MC.spiderSpeed * 0.7;
        this.velocity.z = dir.z * MC.spiderSpeed * 0.7;
      }
      // Frequent hops simulate climbing and leaping.
      if (this.onGround && Math.random() < 0.1) this.velocity.y = CONFIG.mobs.jumpSpeed;
      return;
    }

    // No target: slow wander.
    if (this.state === 'idle' && this._stateTimer <= 0) {
      const target = this.pickWanderTarget(12);
      if (target && this.walkTo(target, MC.spiderSpeed * 0.5)) this.state = 'walk';
      else this._stateTimer = 1 + Math.random() * 3;
    } else if (this.state === 'walk' || this.state === 'chase') {
      this.followPath(dt);
    }
  }

  drops() {
    return [
      { id: ITEM.STRING, count: 1 + Math.floor(Math.random() * 2) },
      { id: ITEM.SPIDER_EYE, count: Math.random() < 0.4 ? 1 : 0 },
    ].filter((d) => d.count > 0);
  }

  _buildModel() {
    if (!baseMaterials) {
      baseMaterials = {
        body: new THREE.MeshLambertMaterial({ color: 0x2a2222 }),
        eye: new THREE.MeshLambertMaterial({ color: 0xd02020 }),
      };
    }
    const body = this.tintable(baseMaterials.body);

    const g = new THREE.Group();
    // Forward is +Z.
    part(g, body, 0.7, 0.34, 0.7, 0, 0.4, -0.1); // wide flat abdomen
    const head = part(g, body, 0.42, 0.3, 0.34, 0, 0.4, 0.42); // head segment at front
    for (const ex of [-0.11, 0.11]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.04), baseMaterials.eye);
      eye.position.set(ex, 0.05, 0.18);
      head.add(eye);
    }

    // Eight legs grouped into four animated pivots (one per side-pair),
    // each a thin box angled out to the side and down to the ground.
    const legs = [];
    for (const lz of [0.22, 0.07, -0.08, -0.23]) {
      for (const side of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.position.set(side * 0.34, 0.42, lz);
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.08), body);
        leg.position.set(side * 0.25, -0.18, 0);
        leg.rotation.z = side * 0.9;
        pivot.add(leg);
        g.add(pivot);
        legs.push(pivot);
      }
    }
    g.userData.legs = legs;
    return g;
  }
}
