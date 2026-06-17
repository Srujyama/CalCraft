import { opacityOf, luminanceOf } from './Block.js';
import { CS, WH } from './Chunk.js';

/**
 * Two-channel voxel lighting, packed per cell into one byte:
 *   high nibble — SKY light: sunlight enters columns at 15, attenuated by
 *                 opacity on the way down, then BFS-spreads sideways. The
 *                 shader multiplies it by the day/night factor.
 *   low nibble  — BLOCK light: emitted by luminous blocks (torches) and
 *                 BFS-spread identically. Unaffected by time of day.
 *
 * Strategy: full per-chunk relight (no incremental unlighting) — a few ms,
 * only at generation and on edits. Both BFS passes work in world
 * coordinates so light flows across chunk borders in both directions;
 * chunks written into are collected for remeshing.
 *
 * relightChunk only ever RAISES light, so callers making a light-REDUCING
 * edit (placing an occluder, removing a torch) must pre-clear the light
 * arrays of every chunk the old light could have reached (World.setBlock
 * does the 3x3 clear) — otherwise stale "ghost" light survives in
 * neighbors and gets pulled back in via border seeding.
 */

export const SKY_SHIFT = 4;
export const SKY_MASK = 0xf0;
export const BLOCK_MASK = 0x0f;

export function skyOf(packed) {
  return packed >> 4;
}

export function blockLightOf(packed) {
  return packed & 0x0f;
}

/**
 * Recompute a chunk's light field from scratch and spread across borders.
 *
 * @returns {{touched: Set<import('./Chunk.js').Chunk>, changedWalls: boolean[]}}
 *          `touched`: neighbor chunks whose light this relight wrote into.
 *          `changedWalls`: whether the [west,east,north,south] border-wall
 *          light changed vs before — neighbor meshes bake light sampled
 *          from our border cells, so a changed wall means that neighbor
 *          needs a remesh even if its own light is untouched.
 */
export function relightChunk(world, chunk) {
  const { blocks, light } = chunk;
  const wallsBefore = snapshotWalls(light);
  light.fill(0);

  const ox = chunk.cx * CS;
  const oz = chunk.cz * CS;

  // BFS queues of world coords, stored flat: [x0,y0,z0, x1,y1,z1, ...]
  const skyQueue = [];
  const blockQueue = [];

  // 1) Vertical sunlight pass + luminous-source scan (local array work).
  for (let lx = 0; lx < CS; lx++) {
    for (let lz = 0; lz < CS; lz++) {
      const base = (lx * CS + lz) * WH;
      let level = 15;
      for (let y = WH - 1; y >= 0; y--) {
        const id = blocks[base + y];
        if (level > 0) {
          const op = opacityOf(id);
          if (op >= 15) level = 0;
          else if (op > 0) level = Math.max(0, level - op);
          if (level > 0) {
            light[base + y] = level << SKY_SHIFT;
            if (level > 1) skyQueue.push(ox + lx, y, oz + lz);
          }
        }
        const lum = luminanceOf(id);
        if (lum > 0) {
          light[base + y] |= lum;
          if (lum > 1) blockQueue.push(ox + lx, y, oz + lz);
        }
      }
    }
  }

  // 2) Pull light back in from existing neighbors' border cells, so a
  //    freshly (re)lit chunk receives light from terrain it can't see.
  const pullBorder = (nc, listLocal) => {
    if (!nc || nc.state < 2 /* GENERATED */) return;
    for (const [lx, lz] of listLocal) {
      const base = (lx * CS + lz) * WH;
      const wx = nc.cx * CS + lx;
      const wz = nc.cz * CS + lz;
      for (let y = 0; y < WH; y++) {
        const packed = nc.light[base + y];
        if (packed >> SKY_SHIFT > 1) skyQueue.push(wx, y, wz);
        if ((packed & BLOCK_MASK) > 1) blockQueue.push(wx, y, wz);
      }
    }
  };
  const edge = [];
  for (let i = 0; i < CS; i++) edge.push(i);
  pullBorder(world.getChunk(chunk.cx - 1, chunk.cz), edge.map((z) => [CS - 1, z]));
  pullBorder(world.getChunk(chunk.cx + 1, chunk.cz), edge.map((z) => [0, z]));
  pullBorder(world.getChunk(chunk.cx, chunk.cz - 1), edge.map((x) => [x, CS - 1]));
  pullBorder(world.getChunk(chunk.cx, chunk.cz + 1), edge.map((x) => [x, 0]));

  // 3) Flood fill, one pass per channel.
  const touched = new Set();
  floodChannel(world, skyQueue, touched, SKY_SHIFT, SKY_MASK);
  floodChannel(world, blockQueue, touched, 0, BLOCK_MASK);

  touched.delete(chunk);
  return { touched, changedWalls: diffWalls(wallsBefore, light) };
}

function floodChannel(world, queue, touched, shift, mask) {
  let head = 0;
  while (head < queue.length) {
    const x = queue[head];
    const y = queue[head + 1];
    const z = queue[head + 2];
    head += 3;

    const level = (world.getLightAt(x, y, z) & mask) >> shift;
    if (level <= 1) continue;

    spread(world, queue, touched, x - 1, y, z, level, shift, mask);
    spread(world, queue, touched, x + 1, y, z, level, shift, mask);
    spread(world, queue, touched, x, y - 1, z, level, shift, mask);
    spread(world, queue, touched, x, y + 1, z, level, shift, mask);
    spread(world, queue, touched, x, y, z - 1, level, shift, mask);
    spread(world, queue, touched, x, y, z + 1, level, shift, mask);
  }
}

function spread(world, queue, touched, x, y, z, fromLevel, shift, mask) {
  if (y < 0 || y >= WH) return;
  const block = world.getBlockOrNull(x, y, z);
  if (block === null) return; // unloaded chunk — light stops here for now
  const op = opacityOf(block);
  if (op >= 15) return;
  const newLevel = fromLevel - 1 - op;
  if (newLevel <= 0) return;
  const packed = world.getLightAt(x, y, z);
  if (((packed & mask) >> shift) >= newLevel) return;
  world.setLightAt(x, y, z, (packed & ~mask) | (newLevel << shift), touched);
  if (newLevel > 1) queue.push(x, y, z);
}

// Wall layout for snapshot/diff: west lx=0, east lx=CS-1, north lz=0,
// south lz=CS-1; each wall is CS columns x WH cells.
const WALL_COLUMNS = [
  (i) => (0 * CS + i) * WH, // west
  (i) => ((CS - 1) * CS + i) * WH, // east
  (i) => (i * CS + 0) * WH, // north
  (i) => (i * CS + (CS - 1)) * WH, // south
];

function snapshotWalls(light) {
  const walls = [];
  for (const columnBase of WALL_COLUMNS) {
    const wall = new Uint8Array(CS * WH);
    for (let i = 0; i < CS; i++) {
      wall.set(light.subarray(columnBase(i), columnBase(i) + WH), i * WH);
    }
    walls.push(wall);
  }
  return walls;
}

function diffWalls(before, light) {
  return WALL_COLUMNS.map((columnBase, w) => {
    const wall = before[w];
    for (let i = 0; i < CS; i++) {
      const base = columnBase(i);
      for (let y = 0; y < WH; y++) {
        if (wall[i * WH + y] !== light[base + y]) return true;
      }
    }
    return false;
  });
}