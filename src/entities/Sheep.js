import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { B, ITEM } from '../world/Block.js';
import { Mob, part } from './Mob.js';

const MC = CONFIG.mobsCombat;

let baseMaterials = null;

/**
 * The sheep: passive wanderer. Curious about nearby players; flees when
 * hurt; can be sheared for wool and drops mutton.
 */
export class Sheep extends Mob {
  constructor(world, x, y, z) {
    super(world, x, y, z, MC.sheepHealth);
    this.halfW = 0.42;
    this.height = 1.2;
    this.moveSpeed = CONFIG.mobs.walkSpeed;
    this.sheared = false;
    this.breedFood = ITEM.WHEAT_ITEM;
    this.object = this._buildModel();
    this.object.position.copy(this.position);
    this._fleeTimer = 0;
    this.onHurt = () => {
      this._fleeTimer = MC.pigFleeSec;
      this.state = 'idle';
      this._stateTimer = 0;
      this._path = null;
    };
  }

  think(dt, ctx) {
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
        if (target && this.walkTo(target, fleeing ? MC.sheepFleeSpeed ?? 3.0 : CONFIG.mobs.walkSpeed)) {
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

  /** Right-clicked with shears: returns wool drops once, then bald. */
  shear() {
    if (this.baby || this.sheared) return []; // lambs can't be sheared
    this.sheared = true;
    return [{ id: B.WOOL_WHITE, count: 1 + Math.floor(Math.random() * 2) }];
  }

  drops() {
    if (this.sheared) return [{ id: ITEM.MUTTON_RAW, count: 1 }];
    return [
      { id: ITEM.MUTTON_RAW, count: 1 },
      { id: B.WOOL_WHITE, count: 1 },
    ];
  }

  _buildModel() {
    if (!baseMaterials) {
      baseMaterials = {
        wool: new THREE.MeshLambertMaterial({ color: 0xf0f0f0 }),
        head: new THREE.MeshLambertMaterial({ color: 0xe8e0d8 }),
        leg: new THREE.MeshLambertMaterial({ color: 0x504030 }),
        eye: new THREE.MeshLambertMaterial({ color: 0x1a1a1a }),
      };
    }
    const wool = this.tintable(baseMaterials.wool);
    const headM = this.tintable(baseMaterials.head);
    const legM = this.tintable(baseMaterials.leg);

    const g = new THREE.Group();
    // Forward is +Z (rotation.y = atan2(dx, dz) faces the move direction).
    part(g, wool, 0.7, 0.65, 0.95, 0, 0.6, 0); // woolly body
    const head = part(g, headM, 0.42, 0.4, 0.4, 0, 0.7, 0.66);
    for (const ex of [-0.11, 0.11]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.04), baseMaterials.eye);
      eye.position.set(ex, 0.06, 0.21);
      head.add(eye);
    }

    const legs = [];
    for (const [lx, lz] of [[-0.2, 0.3], [0.2, 0.3], [-0.2, -0.3], [0.2, -0.3]]) {
      const pivot = new THREE.Group();
      pivot.position.set(lx, 0.32, lz);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.34, 0.16), legM);
      leg.position.y = -0.17;
      pivot.add(leg);
      g.add(pivot);
      legs.push(pivot);
    }
    g.userData.legs = legs;
    return g;
  }
}
