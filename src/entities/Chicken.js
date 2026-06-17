import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { ITEM } from '../world/Block.js';
import { Mob, part } from './Mob.js';

const MC = CONFIG.mobsCombat;

let baseMaterials = null;

/**
 * The chicken: small passive wanderer. Flees when hurt, periodically lays
 * eggs, and drops raw chicken and feathers.
 */
export class Chicken extends Mob {
  constructor(world, x, y, z) {
    super(world, x, y, z, MC.chickenHealth);
    this.halfW = 0.22;
    this.height = 0.6;
    this.moveSpeed = CONFIG.mobs.walkSpeed * 0.9;
    this.breedFood = ITEM.SEEDS;
    this.object = this._buildModel();
    this.object.position.copy(this.position);
    this._fleeTimer = 0;
    this._eggTimer = 30 + Math.random() * 30;
    this.onHurt = () => {
      this._fleeTimer = MC.pigFleeSec;
      this.state = 'idle';
      this._stateTimer = 0;
      this._path = null;
    };
  }

  think(dt, ctx) {
    this._eggTimer -= dt;
    if (this._eggTimer <= 0) {
      this._eggTimer = 60 + Math.random() * 60;
      if (!this.baby) ctx.onLayEgg?.(this.position); // chicks don't lay eggs
    }

    const fleeing = this._fleeTimer > 0;
    if (fleeing) this._fleeTimer -= dt;

    if (this.state === 'idle') {
      if (!fleeing && this.position.distanceTo(ctx.playerPos) < 5) {
        this.faceToward(ctx.playerPos, dt);
      }
      if (this._stateTimer <= 0) {
        let target;
        if (fleeing) {
          // Run directly away from the player.
          const away = this.position.clone().sub(ctx.playerPos).setY(0).normalize();
          target = this.pickWanderTargetInDirection(away, 10);
        } else {
          target = this.pickWanderTarget(16);
        }
        if (target && this.walkTo(target, fleeing ? MC.chickenFleeSpeed ?? 3.4 : CONFIG.mobs.walkSpeed * 0.9)) {
          this.state = 'walk';
        } else {
          this._stateTimer = 0.6 + Math.random() * 2;
        }
      }
    } else if (this.state === 'walk') {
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
      { id: ITEM.CHICKEN_RAW, count: 1 },
      { id: ITEM.FEATHER, count: Math.floor(Math.random() * 3) },
    ].filter((d) => d.count > 0);
  }

  _buildModel() {
    if (!baseMaterials) {
      baseMaterials = {
        body: new THREE.MeshLambertMaterial({ color: 0xf5f5f5 }),
        comb: new THREE.MeshLambertMaterial({ color: 0xd03030 }),
        beak: new THREE.MeshLambertMaterial({ color: 0xe8a030 }),
        leg: new THREE.MeshLambertMaterial({ color: 0xe8a030 }),
        eye: new THREE.MeshLambertMaterial({ color: 0x1a1a1a }),
      };
    }
    const body = this.tintable(baseMaterials.body);

    const g = new THREE.Group();
    // Forward is +Z (rotation.y = atan2(dx, dz) faces the move direction).
    part(g, body, 0.32, 0.32, 0.42, 0, 0.36, 0); // body
    const head = part(g, body, 0.26, 0.26, 0.24, 0, 0.5, 0.26);

    const comb = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.18), baseMaterials.comb);
    comb.position.set(0, 0.17, 0);
    head.add(comb);

    const beak = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 0.1), baseMaterials.beak);
    beak.position.set(0, -0.02, 0.16);
    head.add(beak);

    for (const ex of [-0.09, 0.09]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.04), baseMaterials.eye);
      eye.position.set(ex, 0.05, 0.12);
      head.add(eye);
    }

    // Tiny flat wings on the sides.
    for (const wx of [-0.18, 0.18]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.2, 0.3), body);
      wing.position.set(wx, 0.36, 0);
      g.add(wing);
    }

    // Two thin orange legs pivoting at the hip.
    const legs = [];
    for (const lx of [-0.08, 0.08]) {
      const pivot = new THREE.Group();
      pivot.position.set(lx, 0.2, 0);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.2, 0.05), baseMaterials.leg);
      leg.position.y = -0.1;
      pivot.add(leg);
      g.add(pivot);
      legs.push(pivot);
    }
    g.userData.legs = legs;
    return g;
  }
}
