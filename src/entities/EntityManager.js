import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { B, FALLS, BLOCKS, SUPPORTED, isSolid, isOpaque } from '../world/Block.js';
import { TILE_UV } from '../world/TextureAtlas.js';
import { moveWithCollisions } from '../core/physics.js';

const ITEM_HALF = 0.12;
const ITEM_HEIGHT = 0.25;
const ITEM_DESPAWN_SEC = 300;
const PICKUP_DIST = 1.0;
const MAGNET_DIST = 2.2;
const MAX_ITEMS = 200;
const XP = CONFIG.xp;
const PROJ = CONFIG.projectile;

/**
 * Non-mob world entities:
 *  - dropped item stacks (billboard sprites with physics, magnetized
 *    toward the player, picked up on contact)
 *  - falling sand/gravel blocks (become a block again where they land)
 *
 * Also owns the "gravity check": whenever a block changes, any FALLS
 * block left unsupported above it converts into a falling entity, which
 * cascades naturally as each conversion triggers another change.
 */
export class EntityManager {
  constructor(world, scene, atlas, chunkManager, audio) {
    this.world = world;
    this.scene = scene;
    this.atlas = atlas;
    this.chunkManager = chunkManager;
    this.audio = audio;
    this.items = [];
    this.falling = [];
    this.orbs = []; // XP orbs
    this.arrows = []; // projectiles
    this.tnts = []; // primed TNT
    this._spriteMaterials = new Map();
    this._blockGeoCache = new Map();
    this._blockMaterial = null;
    this._orbGeo = null;
    this._orbMat = null;
    this._arrowGeo = null;
    this._arrowMat = null;

    // Wired by Game so orbs/arrows can affect the player & mobs.
    this.onXpCollected = null; // (amount) => void
    this.getMobs = null; // () => Mob[]
    this.onExplodePlayer = null; // (damage, dir) => void
    this.onArrowHitPlayer = null; // (damage, dir) => void
    this.playerPosRef = null; // THREE.Vector3 (for arrow targeting)
  }

  // ---- item drops ----------------------------------------------------------

  /**
   * @param {object} stack {id, count, dur?}
   * @param {boolean} scatter randomize a small pop velocity
   * @param {THREE.Vector3|null} velocity explicit throw velocity (Q drop)
   */
  spawnItem(x, y, z, stack, scatter = true, velocity = null) {
    if (this.items.length >= MAX_ITEMS) this._removeItem(0);
    const sprite = new THREE.Sprite(this._spriteMaterial(stack.id));
    sprite.scale.setScalar(0.42);
    const entity = {
      stack,
      pos: new THREE.Vector3(x, y, z),
      vel: velocity
        ? velocity.clone()
        : new THREE.Vector3(
            scatter ? (Math.random() - 0.5) * 2.4 : 0,
            scatter ? 2.6 + Math.random() * 1.4 : 0,
            scatter ? (Math.random() - 0.5) * 2.4 : 0
          ),
      age: 0,
      pickupDelay: velocity ? 1.2 : 0.5, // thrown items aren't instantly re-grabbed
      sprite,
    };
    sprite.position.copy(entity.pos);
    this.scene.add(sprite);
    this.items.push(entity);
    return entity;
  }

  _spriteMaterial(id) {
    if (!this._spriteMaterials.has(id)) {
      const tex = new THREE.CanvasTexture(this.atlas.iconCanvasFor(id));
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      this._spriteMaterials.set(
        id,
        new THREE.SpriteMaterial({ map: tex, transparent: true, alphaTest: 0.1 })
      );
    }
    return this._spriteMaterials.get(id);
  }

  // ---- falling blocks --------------------------------------------------------

  spawnFalling(x, y, z, blockId) {
    const mesh = new THREE.Mesh(this._blockGeometry(blockId), this._terrainBasicMaterial());
    const entity = {
      blockId,
      pos: new THREE.Vector3(x + 0.5, y, z + 0.5),
      vel: new THREE.Vector3(0, 0, 0),
      mesh,
    };
    mesh.position.copy(entity.pos);
    this.scene.add(mesh);
    this.falling.push(entity);
  }

  _terrainBasicMaterial() {
    if (!this._blockMaterial) {
      this._blockMaterial = new THREE.MeshLambertMaterial({ map: this.atlas.texture });
    }
    return this._blockMaterial;
  }

  /** Unit cube with UVs remapped onto the block's side tile. */
  _blockGeometry(blockId) {
    if (this._blockGeoCache.has(blockId)) return this._blockGeoCache.get(blockId);
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const [u0, v0] = this.atlas.tileUV(BLOCKS[blockId].tiles.side);
    const tile = TILE_UV;
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, u0 + uv.getX(i) * tile, v0 + uv.getY(i) * tile);
    }
    uv.needsUpdate = true;
    this._blockGeoCache.set(blockId, geo);
    return geo;
  }

  // ---- XP orbs ---------------------------------------------------------------

  /** Spawn `amount` XP worth of orbs at a position. */
  spawnXp(x, y, z, amount) {
    if (amount <= 0) return;
    // Split into a few orbs for visual flair.
    let left = amount;
    let guard = 0;
    while (left > 0 && guard++ < 20) {
      const v = Math.min(left, 1 + Math.floor(Math.random() * 4));
      left -= v;
      this._spawnOrb(x, y, z, v);
    }
  }

  _spawnOrb(x, y, z, value) {
    if (!this._orbGeo) {
      this._orbGeo = new THREE.SphereGeometry(0.12, 6, 5);
      this._orbMat = new THREE.MeshBasicMaterial({ color: 0x8fff3a });
    }
    const mesh = new THREE.Mesh(this._orbGeo, this._orbMat);
    const e = {
      value,
      pos: new THREE.Vector3(x, y + 0.3, z),
      vel: new THREE.Vector3((Math.random() - 0.5) * 2, 2 + Math.random() * 1.5, (Math.random() - 0.5) * 2),
      age: 0,
      mesh,
    };
    mesh.position.copy(e.pos);
    this.scene.add(mesh);
    this.orbs.push(e);
  }

  // ---- arrows ----------------------------------------------------------------

  /**
   * Fire an arrow. `fromPlayer` arrows hurt mobs; mob arrows hurt the player.
   * @param {THREE.Vector3} origin
   * @param {THREE.Vector3} dir normalized
   */
  spawnArrow(origin, dir, { fromPlayer = true, damage = PROJ.arrowDamage, speed = PROJ.arrowSpeed } = {}) {
    if (!this._arrowGeo) {
      this._arrowGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.6, 5);
      this._arrowGeo.rotateX(Math.PI / 2); // point along +z
      this._arrowMat = new THREE.MeshBasicMaterial({ color: 0x6b5b45 });
    }
    const mesh = new THREE.Mesh(this._arrowGeo, this._arrowMat);
    const e = {
      pos: origin.clone(),
      vel: dir.clone().multiplyScalar(speed),
      fromPlayer,
      damage,
      age: 0,
      stuck: false,
      mesh,
    };
    mesh.position.copy(e.pos);
    this.scene.add(mesh);
    this.arrows.push(e);
    return e;
  }

  // ---- explosions ------------------------------------------------------------

  /**
   * Prime a TNT block: replace it with a flashing, falling primed-TNT entity
   * that explodes after `fuse` seconds. Reuses the block-cube geometry.
   */
  primeTnt(x, y, z, fuse = 3) {
    const mesh = new THREE.Mesh(this._blockGeometry(B.TNT), this._terrainBasicMaterial());
    const e = {
      pos: new THREE.Vector3(x + 0.5, y, z + 0.5),
      vel: new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.6, (Math.random() - 0.5) * 0.4),
      fuse,
      blink: 0,
      mesh,
    };
    mesh.position.copy(e.pos);
    this.scene.add(mesh);
    this.tnts.push(e);
    this.audio.ignite();
  }

  /**
   * Spherical block-destroying explosion centered at (x,y,z) with `power`
   * radius. Damages the player if close. Drops some destroyed blocks.
   * Any TNT block caught in the blast is chain-primed with a short fuse.
   */
  explode(x, y, z, power) {
    const r = Math.ceil(power);
    const affected = new Set();
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dz = -r; dz <= r; dz++) {
          const dist = Math.hypot(dx, dy, dz);
          if (dist > power) continue;
          const bx = Math.floor(x) + dx, by = Math.floor(y) + dy, bz = Math.floor(z) + dz;
          const id = this.world.getBlock(bx, by, bz);
          if (id === B.AIR || id === B.BEDROCK || id === B.WATER) continue;
          if (id === B.OBSIDIAN && dist > power * 0.5) continue; // obsidian resists
          // Chain reaction: caught TNT primes with a short, jittered fuse.
          if (id === B.TNT) {
            const chunks = this.world.setBlock(bx, by, bz, B.AIR);
            for (const c of chunks) affected.add(c);
            this.primeTnt(bx, by, bz, 0.2 + Math.random() * 0.4);
            continue;
          }
          // Chests spill their contents before being destroyed.
          if (id === B.CHEST) {
            const ce = this.world.getBlockEntity(bx, by, bz);
            if (ce?.type === 'chest') {
              for (const s of ce.slots) if (s) this.spawnItem(bx + 0.5, by + 0.5, bz + 0.5, s);
              this.world.removeBlockEntity(bx, by, bz);
            }
          }
          const chunks = this.world.setBlock(bx, by, bz, B.AIR);
          for (const c of chunks) affected.add(c);
          // ~30% of destroyed blocks drop.
          const def = BLOCKS[id];
          if (def?.drops != null && Math.random() < 0.3) {
            const dropId = def.drops;
            this.spawnItem(bx + 0.5, by + 0.5, bz + 0.5, { id: dropId, count: def.dropCount ?? 1 });
          }
          this.onBlockChanged(bx, by, bz);
        }
      }
    }
    if (affected.size) this.chunkManager.remeshNow([...affected]);
    this.audio.explosion();

    // Player damage by proximity.
    if (this.onExplodePlayer && this.playerPosRef) {
      const d = this.playerPosRef.distanceTo(new THREE.Vector3(x, y, z));
      if (d < power * 2.2) {
        const dmg = Math.max(1, Math.round((1 - d / (power * 2.2)) * 14));
        const dir = this.playerPosRef.clone().sub(new THREE.Vector3(x, y, z)).setY(0);
        if (dir.lengthSq() > 0) dir.normalize();
        this.onExplodePlayer(dmg, dir);
      }
    }
  }

  /**
   * Block-change hook: convert unsupported sand/gravel into falling
   * entities, and pop torches/plants/snow whose support vanished. Checks
   * the changed cell itself (a just-placed faller) and the cell above.
   */
  onBlockChanged(x, y, z) {
    this._checkFall(x, y, z);
    this._checkFall(x, y + 1, z);
    this._checkSupport(x, y + 1, z);
  }

  /** Pop a support-needing block (torch, plant, snow, cactus, crop). */
  _checkSupport(x, y, z) {
    const id = this.world.getBlock(x, y, z);
    if (!SUPPORTED.has(id)) return;
    // Cactus stacks on cactus; everything else needs a solid block below.
    const below = this.world.getBlock(x, y - 1, z);
    const supported = id === B.CACTUS ? (isSolid(below) || below === B.CACTUS) : isSolid(below);
    if (supported) return;
    const affected = this.world.setBlock(x, y, z, B.AIR);
    if (affected.length === 0) return;
    this.chunkManager.remeshNow(affected);
    const def = BLOCKS[id];
    if (def?.drops != null) {
      this.spawnItem(x + 0.5, y + 0.3, z + 0.5, { id: def.drops, count: def.dropCount ?? 1 });
    }
    // Cascade up (a plant on a popped block, stacked cactus).
    this._checkSupport(x, y + 1, z);
  }

  _checkFall(x, y, z) {
    const id = this.world.getBlock(x, y, z);
    if (!FALLS.has(id)) return;
    const below = this.world.getBlock(x, y - 1, z);
    if (isSolid(below)) return;
    const affected = this.world.setBlock(x, y, z, B.AIR);
    if (affected.length === 0) return;
    this.chunkManager.remeshNow(affected);
    this.spawnFalling(x, y, z, id);
    // The removal above re-triggers onBlockChanged for the cell over it,
    // but only through our caller; cascade explicitly:
    this._checkFall(x, y + 1, z);
  }

  // ---- per-tick --------------------------------------------------------------

  /**
   * @param {number} dt fixed timestep
   * @param {THREE.Vector3} playerPos feet position
   * @param {import('../items/Inventory.js').Inventory} inventory
   * @param {boolean} canPickUp false while dead
   */
  update(dt, playerPos, inventory, canPickUp) {
    // Items
    for (let i = this.items.length - 1; i >= 0; i--) {
      const e = this.items[i];
      e.age += dt;
      e.pickupDelay -= dt;
      if (e.age > ITEM_DESPAWN_SEC || e.pos.y < -32) {
        this._removeItem(i);
        continue;
      }

      // Magnet toward a nearby player.
      const d = e.pos.distanceTo(playerPos);
      if (canPickUp && e.pickupDelay <= 0 && d < MAGNET_DIST) {
        const pull = 14 * dt;
        e.vel.x += ((playerPos.x - e.pos.x) / d) * pull;
        e.vel.y += ((playerPos.y + 0.8 - e.pos.y) / d) * pull;
        e.vel.z += ((playerPos.z - e.pos.z) / d) * pull;
      }

      e.vel.y = Math.max(e.vel.y - 22 * dt, -40);
      e.vel.x *= 1 / (1 + 4 * dt);
      e.vel.z *= 1 / (1 + 4 * dt);
      if (this.world.isReadyAt(e.pos.x, e.pos.z)) {
        moveWithCollisions(this.world, e.pos, e.vel, ITEM_HALF, ITEM_HEIGHT, dt);
      }

      // Pickup.
      if (canPickUp && e.pickupDelay <= 0 && d < PICKUP_DIST) {
        const leftover = inventory.add(e.stack.id, e.stack.count, e.stack.dur);
        if (leftover < e.stack.count) {
          this.audio.pop();
          if (leftover === 0) {
            this._removeItem(i);
            continue;
          }
          e.stack.count = leftover;
        }
      }

      e.sprite.position.set(e.pos.x, e.pos.y + 0.22 + Math.sin(e.age * 2.2) * 0.06, e.pos.z);
    }

    // XP orbs
    for (let i = this.orbs.length - 1; i >= 0; i--) {
      const e = this.orbs[i];
      e.age += dt;
      if (e.age > XP.orbDespawnSec || e.pos.y < -32) { this._removeOrb(i); continue; }
      const d = e.pos.distanceTo(playerPos);
      if (canPickUp && d < XP.orbPickupDist) {
        this.onXpCollected?.(e.value);
        this.audio.xpPickup();
        this._removeOrb(i);
        continue;
      }
      if (canPickUp && d < XP.orbMagnetDist) {
        const pull = 16 * dt;
        e.vel.x += ((playerPos.x - e.pos.x) / d) * pull;
        e.vel.y += ((playerPos.y + 0.8 - e.pos.y) / d) * pull;
        e.vel.z += ((playerPos.z - e.pos.z) / d) * pull;
      }
      e.vel.y = Math.max(e.vel.y - 18 * dt, -30);
      e.vel.x *= 1 / (1 + 4 * dt);
      e.vel.z *= 1 / (1 + 4 * dt);
      if (this.world.isReadyAt(e.pos.x, e.pos.z)) {
        moveWithCollisions(this.world, e.pos, e.vel, 0.1, 0.2, dt);
      }
      e.mesh.position.set(e.pos.x, e.pos.y + 0.15 + Math.sin(e.age * 4) * 0.05, e.pos.z);
    }

    // Arrows
    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const e = this.arrows[i];
      e.age += dt;
      if (e.age > PROJ.arrowDespawnSec) { this._removeArrow(i); continue; }
      if (e.stuck) continue;

      e.vel.y -= PROJ.arrowGravity * dt;
      const next = e.pos.clone().addScaledVector(e.vel, dt);

      // Block hit → stick, then despawn after a short grace.
      if (isOpaque(this.world.getBlock(Math.floor(next.x), Math.floor(next.y), Math.floor(next.z)))) {
        e.stuck = true;
        e.pos.copy(next);
        e.mesh.position.copy(e.pos);
        e.age = PROJ.arrowDespawnSec - 8;
        this.audio.arrowHit();
        continue;
      }

      // Entity hit.
      let consumed = false;
      if (e.fromPlayer && this.getMobs) {
        for (const mob of this.getMobs()) {
          if (mob.dead) continue;
          if (pointInMob(next, mob)) {
            mob.hurt(e.damage, e.vel.clone().setY(0).normalize());
            this.audio.arrowHit();
            this._removeArrow(i);
            consumed = true;
            break;
          }
        }
      } else if (!e.fromPlayer && this.playerPosRef) {
        const head = this.playerPosRef.clone().add(UP1);
        if (next.distanceTo(head) < 0.7) {
          this.onArrowHitPlayer?.(e.damage, e.vel.clone().setY(0).normalize());
          this.audio.arrowHit();
          this._removeArrow(i);
          consumed = true;
        }
      }
      if (consumed) continue;

      e.pos.copy(next);
      e.mesh.position.copy(e.pos);
      e.mesh.lookAt(e.pos.clone().add(e.vel));
    }

    // Primed TNT: fall, blink, fuse, then explode.
    for (let i = this.tnts.length - 1; i >= 0; i--) {
      const e = this.tnts[i];
      e.fuse -= dt;
      e.blink += dt;
      // Gravity + simple ground collision.
      e.vel.y = Math.max(e.vel.y - 22 * dt, -40);
      const ny = e.pos.y + e.vel.y * dt;
      if (e.vel.y < 0 && isSolid(this.world.getBlock(Math.floor(e.pos.x), Math.floor(ny), Math.floor(e.pos.z)))) {
        e.pos.y = Math.floor(ny) + 1;
        e.vel.y = 0;
      } else {
        e.pos.y = ny;
        e.pos.x += e.vel.x * dt;
        e.pos.z += e.vel.z * dt;
      }
      // Flash white near detonation.
      const flash = Math.sin(e.blink * 18) > 0;
      e.mesh.position.set(e.pos.x, e.pos.y + 0.5, e.pos.z);
      e.mesh.scale.setScalar(flash ? 1.12 : 1.0);
      if (e.fuse <= 0) {
        this.explode(e.pos.x, e.pos.y, e.pos.z, CONFIG.mobsCombat.creeperPower + 0.6);
        this._removeTnt(i);
      }
    }

    // Falling blocks
    for (let i = this.falling.length - 1; i >= 0; i--) {
      const e = this.falling[i];
      e.vel.y = Math.max(e.vel.y - 22 * dt, -40);
      e.pos.y += e.vel.y * dt;

      const cellY = Math.floor(e.pos.y - 0.5);
      const cx = Math.floor(e.pos.x);
      const cz = Math.floor(e.pos.z);
      if (e.pos.y < -32) {
        this._removeFalling(i);
        continue;
      }
      if (isSolid(this.world.getBlock(cx, cellY, cz))) {
        // Landed: solidify in the cell above the obstruction.
        const restY = cellY + 1;
        const occupant = this.world.getBlock(cx, restY, cz);
        if (occupant === B.AIR || occupant === B.WATER || occupant === B.TORCH) {
          // A torch we overwrite pops as its drop instead of vanishing.
          if (occupant === B.TORCH && BLOCKS[B.TORCH].drops != null) {
            this.spawnItem(cx + 0.5, restY + 0.3, cz + 0.5, { id: BLOCKS[B.TORCH].drops, count: 1 });
          }
          const affected = this.world.setBlock(cx, restY, cz, e.blockId);
          this.chunkManager.remeshNow(affected);
          this.audio.blockPlace(BLOCKS[e.blockId].sound);
        } else {
          this.spawnItem(e.pos.x, restY + 0.5, e.pos.z, { id: e.blockId, count: 1 });
        }
        this._removeFalling(i);
        continue;
      }
      e.mesh.position.set(e.pos.x, e.pos.y + 0.5, e.pos.z);
    }
  }

  _removeItem(i) {
    this.scene.remove(this.items[i].sprite);
    this.items.splice(i, 1);
  }

  _removeFalling(i) {
    this.scene.remove(this.falling[i].mesh);
    this.falling.splice(i, 1);
  }

  _removeOrb(i) {
    this.scene.remove(this.orbs[i].mesh);
    this.orbs.splice(i, 1);
  }

  _removeArrow(i) {
    this.scene.remove(this.arrows[i].mesh);
    this.arrows.splice(i, 1);
  }

  _removeTnt(i) {
    this.scene.remove(this.tnts[i].mesh);
    this.tnts.splice(i, 1);
  }

  /** Persist dropped items so death drops survive a reload (with ench/dur). */
  serializeItems() {
    return this.items.map((e) => [
      e.stack.id, e.stack.count, e.stack.dur ?? null, e.stack.ench ?? null,
      +e.pos.x.toFixed(2), +e.pos.y.toFixed(2), +e.pos.z.toFixed(2),
    ]);
  }

  restoreItems(list) {
    for (const entry of list) {
      // New 7-field layout [id,count,dur,ench,x,y,z]; legacy 6-field
      // [id,count,dur,x,y,z] (no ench) stays loadable by length.
      let id, count, dur, ench, x, y, z;
      if (entry.length >= 7) {
        [id, count, dur, ench, x, y, z] = entry;
      } else {
        [id, count, dur, x, y, z] = entry;
        ench = null;
      }
      const stack = { id, count };
      if (dur !== null && dur !== undefined) stack.dur = dur;
      if (ench) stack.ench = ench;
      this.spawnItem(x, y, z, stack, false);
    }
  }

  dispose() {
    while (this.items.length) this._removeItem(this.items.length - 1);
    while (this.falling.length) this._removeFalling(this.falling.length - 1);
    while (this.orbs.length) this._removeOrb(this.orbs.length - 1);
    while (this.arrows.length) this._removeArrow(this.arrows.length - 1);
    while (this.tnts.length) this._removeTnt(this.tnts.length - 1);
  }
}

const UP1 = new THREE.Vector3(0, 1, 0);

/** Point-inside-mob-AABB test for arrow collisions. */
function pointInMob(p, mob) {
  return (
    Math.abs(p.x - mob.position.x) < mob.halfW + 0.15 &&
    Math.abs(p.z - mob.position.z) < mob.halfW + 0.15 &&
    p.y > mob.position.y - 0.1 &&
    p.y < mob.position.y + mob.height + 0.1
  );
}
