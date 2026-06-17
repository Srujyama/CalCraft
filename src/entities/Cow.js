import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { ITEM } from '../world/Block.js';
import { Mob, part } from './Mob.js';

const MC = CONFIG.mobsCombat;

let baseMaterials = null;

/**
 * The cow: passive wanderer. Curious about nearby players; flees when
 * hurt; drops beef and leather.
 */
export class Cow extends Mob {
  constructor(world, x, y, z) {
    super(world, x, y, z, MC.cowHealth);
    this.halfW = 0.45;
    this.height = 1.3;
    this.moveSpeed = CONFIG.mobs.walkSpeed;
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
        if (target && this.walkTo(target, fleeing ? MC.cowFleeSpeed ?? 3.2 : CONFIG.mobs.walkSpeed)) {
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
    const stacks = [
      { id: ITEM.BEEF, count: 1 + Math.floor(Math.random() * 2) },
      { id: ITEM.LEATHER, count: Math.floor(Math.random() * 3) },
    ];
    return stacks.filter((s) => s.count > 0);
  }

  _buildModel() {
    if (!baseMaterials) {
      baseMaterials = {
        body: new THREE.MeshLambertMaterial({ color: 0x6b4a2f }),
        patch: new THREE.MeshLambertMaterial({ color: 0xe8e0d0 }),
        horn: new THREE.MeshLambertMaterial({ color: 0xd8d0c0 }),
        eye: new THREE.MeshLambertMaterial({ color: 0x1a1a1a }),
      };
    }
    const body = this.tintable(baseMaterials.body);
    const patch = this.tintable(baseMaterials.patch);

    const g = new THREE.Group();
    // Forward is +Z (rotation.y = atan2(dx, dz) faces the move direction).
    part(g, body, 0.7, 0.6, 1.1, 0, 0.75, 0); // body
    const head = part(g, patch, 0.52, 0.5, 0.46, 0, 0.85, 0.74);

    const snout = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.1), baseMaterials.eye);
    snout.position.set(0, -0.1, 0.26);
    head.add(snout);
    for (const ex of [-0.14, 0.14]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.04), baseMaterials.eye);
      eye.position.set(ex, 0.1, 0.24);
      head.add(eye);
    }
    // Two small horns on top of the head.
    for (const hx of [-0.16, 0.16]) {
      const horn = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.08), baseMaterials.horn);
      horn.position.set(hx, 0.28, 0.02);
      head.add(horn);
    }

    const legs = [];
    for (const [lx, lz] of [[-0.22, 0.34], [0.22, 0.34], [-0.22, -0.34], [0.22, -0.34]]) {
      const pivot = new THREE.Group();
      pivot.position.set(lx, 0.45, lz);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.46, 0.2), body);
      leg.position.y = -0.23;
      pivot.add(leg);
      g.add(pivot);
      legs.push(pivot);
    }
    g.userData.legs = legs;
    return g;
  }
}
