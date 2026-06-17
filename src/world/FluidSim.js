import { CONFIG } from '../config.js';
import { B, isSolid, isLiquid } from './Block.js';

/**
 * Simplified flowing water & lava on a slow cellular tick.
 *
 * Chunk data is a flat Uint8 of block ids with no room for per-cell fluid
 * levels, so this is deliberately not real Minecraft fluid physics. Instead
 * we track a pending set of "active" fluid cells and, each tick, let each one
 * fall straight down into air or — when it's resting on something — creep
 * sideways into adjacent air. Spread is bounded by a BFS depth from the cell
 * that started a flow so it settles instead of flooding the map, and a
 * per-tick cap keeps the work off the main thread. Lava ticks at half rate
 * and reaches less far. Water meeting lava petrifies it (cobblestone, or
 * obsidian when water lands on top of a lava source).
 */

// 6-neighbour offsets, down first so falling always wins over spreading.
const NEIGHBORS = [
  [0, -1, 0],
  [1, 0, 0],
  [-1, 0, 0],
  [0, 0, 1],
  [0, 0, -1],
  [0, 1, 0],
];
// Sideways-only offsets (the 4 horizontal neighbours).
const SIDES = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 0, 1],
  [0, 0, -1],
];

const MAX_CELLS_PER_TICK = 400;

export class FluidSim {
  constructor(world, chunkManager) {
    this.world = world;
    this.chunkManager = chunkManager;
    /** Active fluid cells awaiting evaluation, keyed "x,y,z". */
    this._pending = new Set();
    /** BFS depth budget remaining per pending cell, keyed "x,y,z". */
    this._depth = new Map();
    this._timer = 0;
    /** Toggles each tick so lava only flows on every other one. */
    this._tickParity = 0;
  }

  // ---- public api --------------------------------------------------------

  /**
   * Register a freshly placed fluid block as a flow origin. Range is the full
   * fluid range so it can spread out to its limit from here.
   */
  addSource(x, y, z, fluidId) {
    const range = fluidId === B.LAVA ? CONFIG.fluid.lavaRange : CONFIG.fluid.waterRange;
    this._enqueue(x, y, z, range);
  }

  /**
   * A block changed at (x,y,z); re-activate any fluid here and around it so
   * flows re-evaluate (e.g. pulling a block out from under water lets it
   * fall). Neighbours keep their existing budget — this only wakes them up.
   */
  notifyChange(x, y, z) {
    if (isLiquid(this.world.getBlock(x, y, z))) this._wake(x, y, z);
    for (const [dx, dy, dz] of NEIGHBORS) {
      const nx = x + dx, ny = y + dy, nz = z + dz;
      if (isLiquid(this.world.getBlock(nx, ny, nz))) this._wake(nx, ny, nz);
    }
  }

  /**
   * Advance the simulation. Accumulates dt and processes the pending set once
   * per CONFIG.fluid.tickSec, capped to MAX_CELLS_PER_TICK so a big flow is
   * spread across several ticks rather than stalling a frame.
   */
  update(dt) {
    this._timer += dt;
    if (this._timer < CONFIG.fluid.tickSec) return;
    this._timer -= CONFIG.fluid.tickSec;
    this._tickParity ^= 1;
    this._tick();
  }

  /** Drop all pending work without touching the world. */
  clear() {
    this._pending.clear();
    this._depth.clear();
    this._timer = 0;
  }

  dispose() {
    this.clear();
  }

  // ---- internals ---------------------------------------------------------

  _key(x, y, z) {
    return `${x},${y},${z}`;
  }

  /** Add a cell with a flow budget, keeping the larger budget if it already exists. */
  _enqueue(x, y, z, depth) {
    const key = this._key(x, y, z);
    const prev = this._depth.get(key);
    if (prev === undefined || depth > prev) this._depth.set(key, depth);
    this._pending.add(key);
  }

  /** Re-activate an existing fluid cell at its current (or zero) budget. */
  _wake(x, y, z) {
    const key = this._key(x, y, z);
    if (!this._depth.has(key)) this._depth.set(key, 0);
    this._pending.add(key);
  }

  _tick() {
    // Snapshot this tick's work; cells created now are queued for the next.
    const work = [...this._pending];
    this._pending.clear();

    const affected = new Set();
    let processed = 0;

    for (const key of work) {
      if (processed >= MAX_CELLS_PER_TICK) {
        // Over budget: leave the rest pending for the next tick.
        this._pending.add(key);
        continue;
      }

      const [x, y, z] = key.split(',').map(Number);
      const id = this.world.getBlock(x, y, z);
      if (!isLiquid(id)) {
        this._depth.delete(key);
        continue;
      }

      // Lava is sluggish: only flow on alternating ticks, but stay pending.
      if (id === B.LAVA && this._tickParity === 1) {
        this._pending.add(key);
        continue;
      }

      processed++;
      const depth = this._depth.get(key) ?? 0;
      this._depth.delete(key);
      this._flow(x, y, z, id, depth, affected);
    }

    if (affected.size > 0) this.chunkManager.remeshNow(affected);
  }

  /** Resolve one fluid cell: petrify on contact, then fall or spread. */
  _flow(x, y, z, id, depth, affected) {
    // Lava touched by water turns to stone before it can flow anywhere.
    if (id === B.LAVA && this._touchesWater(x, y, z)) {
      this._set(x, y, z, B.COBBLESTONE, affected);
      return;
    }

    const below = this.world.getBlock(x, y - 1, z);

    // Water falling onto a lava source hardens it into obsidian.
    if (id === B.WATER && below === B.LAVA) {
      this._set(x, y - 1, z, B.OBSIDIAN, affected);
      return;
    }

    // Fall straight down into air: gravity always wins, no budget cost.
    if (below === B.AIR) {
      if (this._set(x, y - 1, z, id, affected)) {
        const range = id === B.LAVA ? CONFIG.fluid.lavaRange : CONFIG.fluid.waterRange;
        this._enqueue(x, y - 1, z, range);
      }
      return;
    }

    // Resting on a surface (solid or fluid): creep sideways while in budget.
    if (depth <= 0) return;
    if (!isSolid(below) && !isLiquid(below)) return;

    for (const [dx, , dz] of SIDES) {
      const nx = x + dx, nz = z + dz;
      const target = this.world.getBlock(nx, y, nz);

      // Flowing water meeting lava petrifies the lava it would touch.
      if (id === B.WATER && target === B.LAVA) {
        this._set(nx, y, nz, B.COBBLESTONE, affected);
        continue;
      }
      if (target !== B.AIR) continue;

      // Only spread where the new cell has something to cling to, so fluid
      // hugs surfaces instead of hanging in mid-air.
      const targetBelow = this.world.getBlock(nx, y - 1, nz);
      const clings = isSolid(targetBelow) || isLiquid(targetBelow) || targetBelow === B.AIR;
      if (!clings) continue;

      if (this._set(nx, y, nz, id, affected)) {
        this._enqueue(nx, y, nz, depth - 1);
      }
    }
  }

  /** Is any horizontal/vertical neighbour of this cell water? */
  _touchesWater(x, y, z) {
    for (const [dx, dy, dz] of NEIGHBORS) {
      if (this.world.getBlock(x + dx, y + dy, z + dz) === B.WATER) return true;
    }
    return false;
  }

  /** Write a block and fold its affected chunks into the tick's remesh set. */
  _set(x, y, z, id, affected) {
    const chunks = this.world.setBlock(x, y, z, id);
    if (chunks.length === 0) return false; // rejected / unloaded
    for (const c of chunks) affected.add(c);
    return true;
  }
}
