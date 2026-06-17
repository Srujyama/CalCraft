import * as THREE from 'three';
import { CONFIG } from '../config.js';
import {
  B, ITEM, BLOCKS, ITEMS, isPlaceable, isSolid, isCross, breakTime, dropsWith,
  attackDamage, foodValue, itemDef, placedBlockFor, MINING_XP, CROSS_BLOCKS,
} from '../world/Block.js';
import { createFurnace, furnaceContents } from '../items/Furnace.js';
import { boxOverlapsCell } from '../core/physics.js';
import { applyEnchantStats, unbreakingSkip } from '../items/Enchanting.js';
import { Sheep } from '../entities/Sheep.js';

const P = CONFIG.player;

/** Roman-ish range roll for MINING_XP table. */
function rollXp(range) {
  const [lo, hi] = range;
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}

/**
 * Block targeting, mining, placing, melee combat, and "use" actions.
 *
 * Survival mining is timed: holding the left button accumulates progress
 * scaled by block hardness and the held tool (crack overlay shows the
 * stages); switching targets resets it. Creative breaks instantly.
 * Left-clicking a mob within reach attacks it instead. Right mouse eats
 * (food in hand), opens crafting tables/furnaces, or places the selected
 * block. Drops in survival pop out as item entities.
 */
export class Interaction {
  /**
   * @param {object} deps {world, player, input, inventory, chunkManager,
   *   scene, atlas, entityManager, mobs (MobManager), audio,
   *   onOpenCraftingTable(), onOpenFurnace(pos)}
   */
  constructor(deps) {
    Object.assign(this, deps);

    /** Hooks wired by Game (audio, particles, FP hand swing, fluids, UI). */
    this.events = { broke: null, placed: null };
    this.onSwing = null; // () => void, FP hand animation
    this.onBreakParticles = null; // (x,y,z,blockId) => void
    this.onFluidPlaced = null; // (x,y,z,fluidId) => void, FluidSim hook
    this.onOpenEnchant = null; // (pos) => void
    this.onOpenChest = null; // (pos) => void
    this.onSleep = null; // (x,y,z) => void, bed
    this.onThrow = null; // (kind, origin, dir) => void, eggs/pearls

    this.highlight = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)),
      new THREE.LineBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.7 })
    );
    this.highlight.visible = false;
    this.scene.add(this.highlight);

    // Crack overlay: a cube skin that swaps through the 4 crack textures.
    this._crackMaterial = new THREE.MeshBasicMaterial({
      map: this.atlas.crackTexture(0),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.crackMesh = new THREE.Mesh(new THREE.BoxGeometry(1.004, 1.004, 1.004), this._crackMaterial);
    this.crackMesh.visible = false;
    this.scene.add(this.crackMesh);

    this.hit = null;
    this.mobHit = null;
    this._breakProgress = 0;
    this._breakTarget = null; // "x,y,z" being mined
    this._instantCooldown = 0; // creative repeat
    this._placeCooldown = 0;
    this._attackCooldown = 0;
    this._miningSoundTimer = 0;

    this._dir = new THREE.Vector3();
  }

  /** Per-frame. `active` is true only in the 'playing' state. */
  update(delta, active) {
    this._instantCooldown -= delta;
    this._placeCooldown -= delta;
    this._attackCooldown -= delta;

    if (!active) {
      this._setIdleVisuals();
      this.hit = null;
      this.mobHit = null;
      this._bowCharge = 0; // don't carry a half-drawn bow across UI sessions
      this._placeCooldown = 0;
      return;
    }

    this.player.camera.getWorldDirection(this._dir);
    // Creative players holding water can target (and erase) water cells.
    const hitWater =
      this.player.creative && this.inventory.selectedBlockId() === B.WATER;
    this.hit = this.world.raycast(this.player.camera.position, this._dir, P.reach, hitWater);
    this.mobHit = this._raycastMobs(
      this.player.camera.position, this._dir,
      this.hit ? this.hit.dist : P.reach
    );

    if (this.hit && !this.mobHit) {
      this.highlight.visible = true;
      this.highlight.position.set(this.hit.x + 0.5, this.hit.y + 0.5, this.hit.z + 0.5);
    } else {
      this.highlight.visible = false;
    }

    if (this.input.isMouseDown(0)) {
      if (this.mobHit) {
        this._resetBreaking();
        this._tryAttack();
      } else if (this.hit) {
        this._mine(delta);
      } else {
        this._resetBreaking();
      }
    } else {
      this._resetBreaking();
      this._instantCooldown = 0;
    }

    // Right mouse: a held bow draws/charges (firing on release); everything
    // else uses or places on each repeat.
    const rmb = this.input.isMouseDown(2);
    const drawingBow = this._updateBow(delta, rmb);
    if (rmb) {
      if (!drawingBow) this._tryUseOrPlace();
    } else {
      this._placeCooldown = 0;
    }

    if (this.input.isMouseDown(1)) {
      if (!this._pickHeld) {
        this._pickHeld = true;
        this._pickBlock();
      }
    } else {
      this._pickHeld = false;
    }
  }

  /** Middle-click: pull the targeted block into the hotbar (MC staple). */
  _pickBlock() {
    if (!this.hit) return;
    const id = this.hit.id;
    // Already on the hotbar? Just select it.
    for (let i = 0; i < 9; i++) {
      if (this.inventory.get(i)?.id === id) {
        this.inventory.setHotbarIndex(i);
        return;
      }
    }
    if (!this.player.creative) return; // survival only selects
    // Creative: conjure a stack into the selected slot (prefer an empty one).
    for (let i = 0; i < 9; i++) {
      if (!this.inventory.get(i)) {
        this.inventory.setHotbarIndex(i);
        break;
      }
    }
    this.inventory.set(this.inventory.hotbarIndex, { id, count: 64 });
  }

  // ---- combat ---------------------------------------------------------------

  /** Nearest mob whose AABB the view ray enters within maxDist. */
  _raycastMobs(origin, dir, maxDist) {
    let best = null;
    let bestT = maxDist;
    for (const mob of this.mobs.mobs) {
      const t = rayAABB(
        origin, dir,
        mob.position.x - mob.halfW, mob.position.y, mob.position.z - mob.halfW,
        mob.position.x + mob.halfW, mob.position.y + mob.height, mob.position.z + mob.halfW
      );
      if (t !== null && t < bestT) {
        bestT = t;
        best = mob;
      }
    }
    return best;
  }

  _tryAttack() {
    if (this._attackCooldown > 0 || !this.mobHit) return;
    this._attackCooldown = CONFIG.interaction.attackCooldownSec;

    const held = this.inventory.selected();
    const ench = applyEnchantStats(held);
    const dmg = attackDamage(held?.id, ench.sharpness);
    const dir = this.mobHit.position.clone().sub(this.player.position).setY(0).normalize();
    this.mobHit.hurt(dmg, dir);
    this.audio.attack();
    this.onSwing?.();
    this._damageTool(held, 'sword');
  }

  // ---- mining ---------------------------------------------------------------

  _mine(delta) {
    const { x, y, z, id } = this.hit;

    // Bottom layer is bedrock-like: breakable floors with nothing below
    // would drop the player out of the world.
    if (y <= 0) {
      this._resetBreaking();
      return;
    }

    if (this.player.creative) {
      if (this._instantCooldown > 0) return;
      this._instantCooldown = CONFIG.interaction.breakRepeatSec;
      this.onSwing?.();
      this._doBreak(x, y, z, id, false);
      return;
    }

    const key = `${x},${y},${z}`;
    if (this._breakTarget !== key) {
      this._breakTarget = key;
      this._breakProgress = 0;
    }

    const held = this.inventory.selected();
    const ench = applyEnchantStats(held);
    const time = breakTime(id, held?.id, ench.efficiency);
    if (time === Infinity) return;
    this._breakProgress += time <= 0 ? 1 : delta / time;

    // Mining crunch loop + hand swing.
    this._miningSoundTimer -= delta;
    if (this._miningSoundTimer <= 0) {
      this._miningSoundTimer = 0.25;
      this.audio.mining(BLOCKS[id]?.sound);
      this.onSwing?.();
      this.onBreakParticles?.(x, y, z, id); // light puffs while mining
    }

    if (this._breakProgress >= 1) {
      this._doBreak(x, y, z, id, true);
      this._resetBreaking();
      return;
    }

    // Crack overlay.
    const stage = Math.min(3, Math.floor(this._breakProgress * 4));
    this.crackMesh.visible = true;
    this.crackMesh.position.set(x + 0.5, y + 0.5, z + 0.5);
    this._crackMaterial.map = this.atlas.crackTexture(stage);
  }

  _doBreak(x, y, z, id, survival) {
    // Furnaces spill their contents.
    const entity = this.world.getBlockEntity(x, y, z);

    const affected = this.world.setBlock(x, y, z, B.AIR);
    if (affected.length === 0) return;
    this.chunkManager.remeshNow(affected);
    this.entityManager.onBlockChanged(x, y, z);
    this.onBreakParticles?.(x, y, z, id);

    if (survival) {
      const held = this.inventory.selected();
      const ench = applyEnchantStats(held);
      this._spawnDrops(x, y, z, id, held, ench.fortune);
      this._damageTool(held, 'mine', id);

      // Ore XP.
      const xpRange = MINING_XP[id];
      if (xpRange && dropsWith(id, held?.id)) {
        this.entityManager.spawnXp(x + 0.5, y + 0.4, z + 0.5, rollXp(xpRange));
      }

      if (entity?.type === 'furnace') {
        for (const stack of furnaceContents(entity)) {
          this.entityManager.spawnItem(x + 0.5, y + 0.5, z + 0.5, stack);
        }
      }
      if (entity?.type === 'chest') {
        for (const stack of entity.slots) {
          if (stack) this.entityManager.spawnItem(x + 0.5, y + 0.5, z + 0.5, stack);
        }
      }
    }
    if (entity) this.world.removeBlockEntity(x, y, z);

    // This frame's raycast is now stale (the block is gone) — never let a
    // same-frame place/use act on it.
    this.hit = null;
    this.highlight.visible = false;

    if (this.events.broke) this.events.broke(id);
  }

  /** Spawn the item drops for a broken block (handles tool gating, fortune,
   *  shears on leaves/wool, leaf saplings/apples). */
  _spawnDrops(x, y, z, id, held, fortune = 0) {
    const def = BLOCKS[id];
    const heldDef = held ? itemDef(held.id) : null;
    const shears = heldDef?.tool?.type === 'shears';
    const px = x + 0.5, py = y + 0.3, pz = z + 0.5;

    // Leaves: shears drop the leaf block; otherwise chance of sapling/apple.
    if (id === B.LEAVES || id === B.BIRCH_LEAVES) {
      if (shears) {
        this.entityManager.spawnItem(px, py, pz, { id, count: 1 });
      } else {
        if (Math.random() < 0.06) {
          const sap = id === B.BIRCH_LEAVES ? B.BIRCH_SAPLING : B.SAPLING;
          this.entityManager.spawnItem(px, py, pz, { id: sap, count: 1 });
        }
        if (id === B.LEAVES && Math.random() < 0.04) {
          this.entityManager.spawnItem(px, py, pz, { id: ITEM.APPLE, count: 1 });
        }
      }
      return;
    }

    if (def.drops === null) return;
    if (!dropsWith(id, held?.id)) return;

    let count = def.dropCount ?? 1;
    // Fortune multiplies ore-style drops (coal/diamond/redstone/lapis ores).
    if (fortune > 0 && MINING_XP[id]) {
      count += Math.floor(Math.random() * (fortune + 1));
    }
    this.entityManager.spawnItem(px, py, pz, { id: def.drops, count });
  }

  /** Wear the held tool: swords on attacks, everything else on mining. */
  _damageTool(held, use, blockId = 0) {
    if (!held || this.player.creative) return;
    const tool = itemDef(held.id)?.tool;
    if (!tool) return;
    if (use === 'sword' && tool.type !== 'sword') return;
    if (use === 'mine' && tool.type === 'sword') return;
    // Instant-break blocks (torches) cost no durability, like Minecraft.
    if (use === 'mine' && (BLOCKS[blockId]?.hardness ?? 1) < 0.1) return;
    // Unbreaking probabilistically skips the durability hit.
    const ench = applyEnchantStats(held);
    if (ench.unbreaking > 0 && unbreakingSkip(ench.unbreaking)) return;
    this._wearItem(held, tool.durability);
  }

  /** Decrement an item's durability, breaking it (clears slot) at 0. */
  _wearItem(held, maxDur) {
    held.dur = (held.dur ?? maxDur) - 1;
    if (held.dur <= 0) {
      this.inventory.set(this.inventory.hotbarIndex, null);
      this.audio.toolBreak();
    } else {
      this.inventory.touch();
    }
  }

  _resetBreaking() {
    this._breakTarget = null;
    this._breakProgress = 0;
    this.crackMesh.visible = false;
    this._miningSoundTimer = 0;
  }

  _setIdleVisuals() {
    this.highlight.visible = false;
    this.crackMesh.visible = false;
  }

  // ---- use / place ------------------------------------------------------------

  _tryUseOrPlace() {
    if (this._placeCooldown > 0) return;
    this._placeCooldown = CONFIG.interaction.placeRepeatSec;

    const held = this.inventory.selected();
    const def = held ? itemDef(held.id) : null;

    // 1) Use a targeted block (works regardless of held item) — but skip when
    //    holding an item that has its own block interaction (hoe/bucket/etc.,
    //    handled below) so e.g. right-clicking grass with a hoe tills it.
    if (this.hit && !def?.tool) {
      if (this.hit.id === B.CRAFTING_TABLE) return this.onOpenCraftingTable();
      if (this.hit.id === B.FURNACE) {
        return this.onOpenFurnace([this.hit.x, this.hit.y, this.hit.z]);
      }
      if (this.hit.id === B.ENCHANT_TABLE) {
        return this.onOpenEnchant?.([this.hit.x, this.hit.y, this.hit.z]);
      }
      if (this.hit.id === B.CHEST) {
        return this.onOpenChest?.([this.hit.x, this.hit.y, this.hit.z]);
      }
      if (this.hit.id === B.BED) {
        return this.onSleep?.(this.hit.x, this.hit.y, this.hit.z);
      }
    }

    // 1b) Feed an animal its breeding food (right-click a mob).
    if (held && this.mobHit && this.mobs.feed(this.mobHit, held.id)) {
      if (!this.player.creative) this.inventory.consumeSelected();
      this.audio.pop();
      return;
    }

    // 2) Item-specific use actions.
    if (held && this._useItem(held, def)) return;

    // 3) Eat held food.
    const food = def ? (def.food ?? 0) : 0;
    if (food > 0 || def?.drink) {
      const healed = def.heal ?? 0;
      if (def?.drink) {
        // Milk: consumes the milk bucket and returns an empty one (survival).
        if (!this.player.creative) {
          this.inventory.consumeSelected();
          this.inventory.add(ITEM.BUCKET, 1);
        }
        this.audio.eat();
        return;
      }
      if (this.player.eat(food, healed)) {
        this.inventory.consumeSelected();
        this.audio.eat();
      }
      return;
    }

    // 4) Place the held block.
    this._placeBlock(held);
  }

  /**
   * Handle special right-click items: buckets, hoe, shears, flint&steel,
   * bonemeal, eggs/pearls, seeds. Returns true if the click was consumed.
   */
  _useItem(held, def) {
    if (!def) return false;
    const id = held.id;

    // --- Bucket: pick up / place fluids ---
    if (id === ITEM.BUCKET) return this._scoopFluid();
    if (def.fluid !== undefined) return this._placeFluid(def.fluid);

    // --- Flint & steel: prime TNT, or a light ignite nod elsewhere ---
    if (id === ITEM.FLINT_AND_STEEL) {
      this.onSwing?.();
      // Igniting TNT: remove the block and spawn a primed-TNT entity.
      if (this.hit && this.hit.id === B.TNT) {
        const affected = this.world.setBlock(this.hit.x, this.hit.y, this.hit.z, B.AIR);
        if (affected.length) this.chunkManager.remeshNow(affected);
        this.entityManager.onBlockChanged(this.hit.x, this.hit.y, this.hit.z);
        this.entityManager.primeTnt(this.hit.x, this.hit.y, this.hit.z, 3);
        if (!this.player.creative) this._wearItem(held, def.tool.durability);
        return true;
      }
      if (!this.hit) return true;
      const fx = this.hit.x + this.hit.nx, fy = this.hit.y + this.hit.ny, fz = this.hit.z + this.hit.nz;
      if (this.world.getBlock(fx, fy, fz) === B.AIR && isSolid(this.world.getBlock(fx, fy - 1, fz))) {
        this.audio.ignite();
        if (!this.player.creative) this._wearItem(held, def.tool.durability);
      }
      return true;
    }

    // --- Hoe: till grass/dirt into farmland ---
    if (def.tool?.type === 'hoe') {
      if (!this.hit) return true;
      const t = this.hit.id;
      if ((t === B.GRASS || t === B.DIRT) && this.world.getBlock(this.hit.x, this.hit.y + 1, this.hit.z) === B.AIR) {
        const affected = this.world.setBlock(this.hit.x, this.hit.y, this.hit.z, B.FARMLAND);
        if (affected.length) {
          this.chunkManager.remeshNow(affected);
          this.audio.blockPlace('grass');
          if (!this.player.creative) this._wearItem(held, def.tool.durability);
        }
      }
      this.onSwing?.();
      return true;
    }

    // --- Shears: shear sheep, or trim leaves/grass (handled by mining) ---
    if (def.tool?.type === 'shears') {
      if (this.mobHit instanceof Sheep) {
        const wool = this.mobHit.shear();
        for (const w of wool) {
          this.entityManager.spawnItem(this.mobHit.position.x, this.mobHit.position.y + 0.6, this.mobHit.position.z, w);
        }
        if (wool.length) {
          this.audio.blockBreak('leaves');
          if (!this.player.creative) this._wearItem(held, def.tool.durability);
        }
        this.onSwing?.();
        return true;
      }
      return false; // fall through to placing nothing
    }

    // --- Bone meal: instantly grow a sapling into a tree / advance a crop ---
    if (id === ITEM.BONE_MEAL) {
      if (this.hit && (this.hit.id === B.SAPLING || this.hit.id === B.BIRCH_SAPLING || this.hit.id === B.WHEAT)) {
        this._boneMeal(this.hit.x, this.hit.y, this.hit.z, this.hit.id);
        if (!this.player.creative) this.inventory.consumeSelected();
        this.audio.craft();
        return true;
      }
      return false;
    }

    // --- Seeds: plant wheat on farmland ---
    if (def.plantable !== undefined) {
      if (this.hit && this.hit.id === B.FARMLAND && this.world.getBlock(this.hit.x, this.hit.y + 1, this.hit.z) === B.AIR) {
        const affected = this.world.setBlock(this.hit.x, this.hit.y + 1, this.hit.z, B.WHEAT);
        if (affected.length) {
          this.chunkManager.remeshNow(affected);
          this.world.setBlockEntity(this.hit.x, this.hit.y + 1, this.hit.z, { type: 'crop', age: 0 });
          if (!this.player.creative) this.inventory.consumeSelected();
          this.audio.blockPlace('grass');
        }
        return true;
      }
      return false;
    }

    // --- Throwables: eggs, ender pearls ---
    if (def.throwable) {
      const origin = this.player.camera.position.clone();
      const dir = new THREE.Vector3();
      this.player.camera.getWorldDirection(dir);
      this.onThrow?.(def.throwable, origin, dir);
      if (!this.player.creative) this.inventory.consumeSelected();
      this.audio.pop();
      this.onSwing?.();
      return true;
    }

    return false;
  }

  /** Bucket: scoop a water/lava source the player is looking at. */
  _scoopFluid() {
    this.player.camera.getWorldDirection(this._dir);
    const fhit = this.world.raycast(this.player.camera.position, this._dir, P.reach, true);
    if (!fhit) return true;
    const fid = fhit.id;
    if (fid !== B.WATER && fid !== B.LAVA) return true;
    const affected = this.world.setBlock(fhit.x, fhit.y, fhit.z, B.AIR);
    if (affected.length) {
      this.chunkManager.remeshNow(affected);
      if (!this.player.creative) {
        this.inventory.consumeSelected();
        this.inventory.add(fid === B.WATER ? ITEM.WATER_BUCKET : ITEM.LAVA_BUCKET, 1);
      }
      this.audio.splash();
    }
    return true;
  }

  /** Bucket: place a fluid into the targeted face cell, emptying the bucket. */
  _placeFluid(fluidId) {
    if (!this.hit) return true;
    const x = this.hit.x + this.hit.nx, y = this.hit.y + this.hit.ny, z = this.hit.z + this.hit.nz;
    const existing = this.world.getBlock(x, y, z);
    if (existing !== B.AIR && existing !== B.WATER) return true;
    const affected = this.world.setBlock(x, y, z, fluidId);
    if (affected.length) {
      this.chunkManager.remeshNow(affected);
      this.onFluidPlaced?.(x, y, z, fluidId);
      if (!this.player.creative) {
        this.inventory.consumeSelected();
        this.inventory.add(ITEM.BUCKET, 1);
      }
      this.audio.splash();
    }
    return true;
  }

  /** Grow a sapling into a tree or advance a crop with bone meal. */
  _boneMeal(x, y, z, id) {
    if (id === B.WHEAT) {
      const e = this.world.getBlockEntity(x, y, z);
      if (e?.type === 'crop') { e.age = 7; this.world.setBlockEntity(x, y, z, e); }
      return;
    }
    // Sapling → small tree via the generator's stamping is complex; build a
    // quick canopy in place.
    const birch = id === B.BIRCH_SAPLING;
    const log = birch ? B.BIRCH_WOOD : B.WOOD;
    const leaf = birch ? B.BIRCH_LEAVES : B.LEAVES;
    const h = 4 + Math.floor(Math.random() * 2);
    const edits = [];
    const set = (bx, by, bz, b, onlyAir) => {
      if (onlyAir && this.world.getBlock(bx, by, bz) !== B.AIR) return;
      const a = this.world.setBlock(bx, by, bz, b);
      for (const c of a) edits.push(c);
    };
    for (let dy = h - 2; dy <= h + 1; dy++) {
      const r = dy <= h - 1 ? 2 : 1;
      for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
        if (Math.abs(dx) === r && Math.abs(dz) === r && (r === 2 || Math.random() < 0.5)) continue;
        set(x + dx, y + dy, z + dz, leaf, true);
      }
    }
    for (let dy = 0; dy < h; dy++) set(x, y + dy, z, log, false);
    if (edits.length) this.chunkManager.remeshNow([...new Set(edits)]);
  }

  /** Place the held placeable block (or item that places a block). */
  _placeBlock(held) {
    if (!this.hit) return;
    const stackId = this.inventory.selected()?.id;
    if (stackId === undefined) return;
    const id = placedBlockFor(stackId);
    if (!id || !isPlaceable(stackId)) return;

    const x = this.hit.x + this.hit.nx;
    const y = this.hit.y + this.hit.ny;
    const z = this.hit.z + this.hit.nz;

    const existing = this.world.getBlock(x, y, z);
    if (existing !== B.AIR && existing !== B.WATER && existing !== B.LAVA) return;

    // Support-needing blocks (torches, plants, snow, cactus) need a solid
    // block (or, for cactus, sand/cactus) under them.
    const blockDef = BLOCKS[id];
    if (blockDef?.needsSupport) {
      const below = this.world.getBlock(x, y - 1, z);
      const ok = id === B.CACTUS ? (below === B.SAND || below === B.CACTUS) : isSolid(below);
      if (!ok) return;
    }

    // Never place a solid block inside yourself or a mob.
    if (
      isSolid(id) &&
      (boxOverlapsCell(this.player.position, P.width / 2, P.height, x, y, z) ||
        this.mobs.overlapsCell(x, y, z))
    ) {
      return;
    }

    const affected = this.world.setBlock(x, y, z, id);
    if (affected.length === 0) return;
    this.chunkManager.remeshNow(affected);
    if (id === B.FURNACE) this.world.setBlockEntity(x, y, z, createFurnace());
    if (id === B.CHEST) this.world.setBlockEntity(x, y, z, { type: 'chest', slots: new Array(27).fill(null) });
    this.entityManager.onBlockChanged(x, y, z);
    this.onSwing?.();

    if (!this.player.creative) this.inventory.consumeSelected();
    if (this.events.placed) this.events.placed(id);
  }

  // ---- bow charging ----------------------------------------------------------

  /** Called from update() while right mouse is held with a bow. */
  _updateBow(delta, drawing) {
    const held = this.inventory.selected();
    const isBow = held && itemDef(held.id)?.tool?.type === 'bow';
    if (drawing && isBow) {
      this._bowCharge = Math.min(1, (this._bowCharge ?? 0) + delta * 1.2);
      return true;
    }
    // Release: fire if we were charging a bow.
    if (!drawing && this._bowCharge > 0 && isBow) {
      const charge = this._bowCharge;
      this._bowCharge = 0;
      // Need an arrow (survival) — creative shoots freely.
      const hasArrow = this.player.creative || this.inventory.has?.(ITEM.ARROW);
      if (charge > 0.25 && hasArrow) {
        const origin = this.player.camera.position.clone();
        const dir = new THREE.Vector3();
        this.player.camera.getWorldDirection(dir);
        const speed = CONFIG.projectile.arrowSpeed * (0.4 + charge * 0.6);
        const dmg = Math.max(1, Math.round(CONFIG.projectile.arrowDamage * charge));
        this.entityManager.spawnArrow(origin.addScaledVector(dir, 0.6), dir, { fromPlayer: true, damage: dmg, speed });
        this.audio.bowShoot();
        this.onSwing?.();
        if (!this.player.creative) {
          this.inventory.removeOne?.(ITEM.ARROW);
          this._wearItem(held, itemDef(held.id).tool.durability);
        }
      }
    } else if (!drawing) {
      this._bowCharge = 0;
    }
    return false;
  }
}

/** Ray vs AABB (slab method). Returns entry distance or null. */
function rayAABB(origin, dir, minX, minY, minZ, maxX, maxY, maxZ) {
  let tMin = 0;
  let tMax = Infinity;
  const o = [origin.x, origin.y, origin.z];
  const d = [dir.x, dir.y, dir.z];
  const lo = [minX, minY, minZ];
  const hi = [maxX, maxY, maxZ];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) {
      if (o[i] < lo[i] || o[i] > hi[i]) return null;
      continue;
    }
    let t1 = (lo[i] - o[i]) / d[i];
    let t2 = (hi[i] - o[i]) / d[i];
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  return tMin;
}
