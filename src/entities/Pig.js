import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { ITEM } from '../world/Block.js';
import { Mob, part } from './Mob.js';

const MC = CONFIG.mobsCombat;

let baseMaterials = null;

/**
 * The pig: passive wanderer. Curious about nearby players; flees when
 * hurt; drops porkchops.
 */
export class Pig extends Mob {
  constructor(world, x, y, z) {
    super(world, x, y, z, MC.pigHealth);
    this.breedFood = ITEM.WHEAT_ITEM; // wheat tempts/breeds pigs in this build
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
        if (target && this.walkTo(target, fleeing ? MC.pigFleeSpeed ?? 3.2 : CONFIG.mobs.walkSpeed)) {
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
    return [{ id: ITEM.PORKCHOP, count: 1 + Math.floor(Math.random() * 2) }];
  }

  _buildModel() {
    if (!baseMaterials) {
      baseMaterials = {
        body: new THREE.MeshLambertMaterial({ color: 0xe8949e }),
        snout: new THREE.MeshLambertMaterial({ color: 0xd87880 }),
        eye: new THREE.MeshLambertMaterial({ color: 0x1a1a1a }),
      };
    }
    const body = this.tintable(baseMaterials.body);
    const snoutM = this.tintable(baseMaterials.snout);

    const g = new THREE.Group();
    // Forward is +Z (rotation.y = atan2(dx, dz) faces the move direction).
    part(g, body, 0.62, 0.5, 0.92, 0, 0.55, 0); // body
    const head = part(g, body, 0.5, 0.46, 0.42, 0, 0.62, 0.62);

    const snout = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.14, 0.08), snoutM);
    snout.position.set(0, -0.05, 0.24);
    head.add(snout);
    for (const ex of [-0.13, 0.13]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.04), baseMaterials.eye);
      eye.position.set(ex, 0.08, 0.22);
      head.add(eye);
    }

    const legs = [];
    for (const [lx, lz] of [[-0.18, 0.28], [0.18, 0.28], [-0.18, -0.28], [0.18, -0.28]]) {
      const pivot = new THREE.Group();
      pivot.position.set(lx, 0.32, lz);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.34, 0.16), body);
      leg.position.y = -0.17;
      pivot.add(leg);
      g.add(pivot);
      legs.push(pivot);
    }
    g.userData.legs = legs;
    return g;
  }
}
