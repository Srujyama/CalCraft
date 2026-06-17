import { CONFIG } from '../config.js';
import { B, isSolid, isOpaque, opacityOf, luminanceOf } from './Block.js';
import { Chunk, ChunkState, CS, WH } from './Chunk.js';
import { relightChunk, skyOf, blockLightOf } from './LightEngine.js';

// [dx, dz] for the wall order relightChunk reports: west/east/north/south.
const WALL_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

/**
 * The voxel world: chunk storage plus world-space block/light access and
 * spatial queries. Streaming (what loads when) lives in ChunkManager;
 * World is the data authority everyone else reads through.
 */
export class World {
  constructor(seed) {
    this.seed = seed;
    /** Time of day in [0,1): 0 midnight, 0.5 noon. */
    this.time = 0.35; // morning
    /** @type {Map<string, Chunk>} */
    this.chunks = new Map();
    /**
     * Per-position extra block data (furnace contents etc), keyed
     * "x,y,z". Persisted in the save meta; small by nature.
     * @type {Map<string, object>}
     */
    this.blockEntities = new Map();
  }

  getBlockEntity(x, y, z) {
    return this.blockEntities.get(`${x},${y},${z}`) ?? null;
  }

  setBlockEntity(x, y, z, data) {
    this.blockEntities.set(`${x},${y},${z}`, data);
  }

  removeBlockEntity(x, y, z) {
    this.blockEntities.delete(`${x},${y},${z}`);
  }

  // ---- chunk addressing -------------------------------------------------

  static chunkCoord(w) {
    return Math.floor(w / CS);
  }

  getChunk(cx, cz) {
    return this.chunks.get(`${cx},${cz}`) ?? null;
  }

  getChunkAt(wx, wz) {
    return this.getChunk(Math.floor(wx / CS), Math.floor(wz / CS));
  }

  addChunk(chunk) {
    this.chunks.set(chunk.key, chunk);
  }

  removeChunk(chunk) {
    this.chunks.delete(chunk.key);
  }

  /** True when the chunk under this position is fully meshed & live. */
  isReadyAt(wx, wz) {
    const c = this.getChunkAt(wx, wz);
    return !!c && c.state === ChunkState.READY;
  }

  // ---- block access (world coordinates) ---------------------------------

  getBlock(wx, wy, wz) {
    if (wy < 0 || wy >= WH) return B.AIR;
    const c = this.getChunkAt(wx, wz);
    if (!c || c.state < ChunkState.GENERATED) return B.AIR;
    return c.get(((wx % CS) + CS) % CS, wy, ((wz % CS) + CS) % CS);
  }

  /** Like getBlock but reports missing/ungenerated chunks as null. */
  getBlockOrNull(wx, wy, wz) {
    if (wy < 0) return null;
    if (wy >= WH) return B.AIR;
    const c = this.getChunkAt(wx, wz);
    if (!c || c.state < ChunkState.GENERATED) return null;
    return c.get(((wx % CS) + CS) % CS, wy, ((wz % CS) + CS) % CS);
  }

  /** Packed light byte (sky << 4 | block). Above the world: full sky. */
  getLightAt(wx, wy, wz) {
    if (wy >= WH) return 15 << 4;
    if (wy < 0) return 0;
    const c = this.getChunkAt(wx, wz);
    if (!c || c.state < ChunkState.GENERATED) return 0;
    return c.getLight(((wx % CS) + CS) % CS, wy, ((wz % CS) + CS) % CS);
  }

  getSkyLightAt(wx, wy, wz) {
    return skyOf(this.getLightAt(wx, wy, wz));
  }

  getBlockLightAt(wx, wy, wz) {
    return blockLightOf(this.getLightAt(wx, wy, wz));
  }

  /**
   * Raw light write used by the light engine's cross-chunk BFS.
   * Records which chunk was touched into `touched` (for remeshing).
   */
  setLightAt(wx, wy, wz, v, touched) {
    if (wy < 0 || wy >= WH) return;
    const c = this.getChunkAt(wx, wz);
    if (!c || c.state < ChunkState.GENERATED) return;
    c.setLight(((wx % CS) + CS) % CS, wy, ((wz % CS) + CS) % CS, v);
    if (touched) touched.add(c);
  }

  /**
   * Player/interaction-facing block edit. Updates data, relights the area,
   * and returns the set of chunks that need remeshing (caller decides
   * when — typically immediately).
   * @returns {Chunk[]} affected chunks, or [] if the edit was rejected.
   */
  setBlock(wx, wy, wz, id) {
    if (wy < 0 || wy >= WH) return [];
    const chunk = this.getChunkAt(wx, wz);
    if (!chunk || chunk.state < ChunkState.LIT) return [];

    const lx = ((wx % CS) + CS) % CS;
    const lz = ((wz % CS) + CS) % CS;
    const prev = chunk.get(lx, wy, lz);
    chunk.set(lx, wy, lz, id);
    chunk.modified = true;

    const affected = new Set([chunk]);

    // Lighting. relightChunk only ever *raises* light, so the two edit
    // classes differ fundamentally:
    //  - Light-increasing edits (breaking an opaque block): relight just
    //    this chunk; the BFS spills the new light across borders itself.
    //  - Light-DECREASING edits (placing an occluder, removing a torch):
    //    old light may have spread up to 14 blocks into neighbors, and
    //    nothing would ever lower it there ("ghost light"). Pre-clear the
    //    whole 3x3 neighborhood, then relight each chunk: the
    //    world-coordinate BFS re-propagates correct values across the set
    //    in a single pass.
    const lightDecreasing =
      opacityOf(id) > opacityOf(prev) || luminanceOf(id) < luminanceOf(prev);
    const relightTargets = [];
    if (lightDecreasing) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const c = this.getChunk(chunk.cx + dx, chunk.cz + dz);
          if (c && c.state >= ChunkState.LIT) relightTargets.push(c);
        }
      }
      for (const t of relightTargets) t.light.fill(0);
    } else {
      relightTargets.push(chunk);
    }

    for (const target of relightTargets) {
      const { touched, changedWalls } = relightChunk(this, target);
      affected.add(target);
      for (const t of touched) affected.add(t);
      // Neighbor meshes bake light sampled from our border cells: a
      // changed wall invalidates that neighbor's mesh too.
      for (let w = 0; w < 4; w++) {
        if (changedWalls[w]) {
          affected.add(this.getChunk(target.cx + WALL_DIRS[w][0], target.cz + WALL_DIRS[w][1]));
        }
      }
    }

    // Face culling depends on neighbors: a border edit changes which faces
    // the adjacent chunk draws.
    if (lx === 0) affected.add(this.getChunk(chunk.cx - 1, chunk.cz));
    if (lx === CS - 1) affected.add(this.getChunk(chunk.cx + 1, chunk.cz));
    if (lz === 0) affected.add(this.getChunk(chunk.cx, chunk.cz - 1));
    if (lz === CS - 1) affected.add(this.getChunk(chunk.cx, chunk.cz + 1));
    // AO sampling reaches 1 block diagonally: corner-column edits also
    // invalidate the diagonal neighbor's mesh.
    if ((lx === 0 || lx === CS - 1) && (lz === 0 || lz === CS - 1)) {
      affected.add(
        this.getChunk(chunk.cx + (lx === 0 ? -1 : 1), chunk.cz + (lz === 0 ? -1 : 1))
      );
    }

    return [...affected].filter((c) => c && c.state >= ChunkState.LIT);
  }

  // ---- queries -----------------------------------------------------------

  /** Highest solid block's y at a column, or -1 if none/unloaded. */
  findSurfaceY(wx, wz) {
    const c = this.getChunkAt(wx, wz);
    if (!c || c.state < ChunkState.GENERATED) return -1;
    const lx = ((wx % CS) + CS) % CS;
    const lz = ((wz % CS) + CS) % CS;
    for (let y = WH - 1; y >= 0; y--) {
      if (isSolid(c.get(lx, y, lz))) return y;
    }
    return -1;
  }

  isSolidAt(wx, wy, wz) {
    return isSolid(this.getBlock(wx, wy, wz));
  }

  /**
   * Voxel raycast (Amanatides & Woo DDA).
   * Water is ignored (you target through it) unless hitWater is set —
   * creative players holding water use that to erase water cells.
   *
   * @param {THREE.Vector3} origin
   * @param {THREE.Vector3} dir normalized
   * @param {number} maxDist
   * @returns {{x:number,y:number,z:number,nx:number,ny:number,nz:number,
   *            id:number,dist:number}|null}
   */
  raycast(origin, dir, maxDist, hitWater = false) {
    let x = Math.floor(origin.x);
    let y = Math.floor(origin.y);
    let z = Math.floor(origin.z);

    const stepX = dir.x > 0 ? 1 : dir.x < 0 ? -1 : 0;
    const stepY = dir.y > 0 ? 1 : dir.y < 0 ? -1 : 0;
    const stepZ = dir.z > 0 ? 1 : dir.z < 0 ? -1 : 0;

    const tDeltaX = stepX !== 0 ? Math.abs(1 / dir.x) : Infinity;
    const tDeltaY = stepY !== 0 ? Math.abs(1 / dir.y) : Infinity;
    const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dir.z) : Infinity;

    const frac = (v) => v - Math.floor(v);
    let tMaxX =
      stepX > 0 ? (1 - frac(origin.x)) * tDeltaX
      : stepX < 0 ? frac(origin.x) * tDeltaX
      : Infinity;
    let tMaxY =
      stepY > 0 ? (1 - frac(origin.y)) * tDeltaY
      : stepY < 0 ? frac(origin.y) * tDeltaY
      : Infinity;
    let tMaxZ =
      stepZ > 0 ? (1 - frac(origin.z)) * tDeltaZ
      : stepZ < 0 ? frac(origin.z) * tDeltaZ
      : Infinity;

    let nx = 0, ny = 0, nz = 0;
    let dist = 0;

    // The starting cell itself is never returned (you can't target the
    // block your eye is inside of).
    for (let i = 0; i < 256; i++) {
      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        x += stepX;
        dist = tMaxX;
        tMaxX += tDeltaX;
        nx = -stepX; ny = 0; nz = 0;
      } else if (tMaxY < tMaxZ) {
        y += stepY;
        dist = tMaxY;
        tMaxY += tDeltaY;
        nx = 0; ny = -stepY; nz = 0;
      } else {
        z += stepZ;
        dist = tMaxZ;
        tMaxZ += tDeltaZ;
        nx = 0; ny = 0; nz = -stepZ;
      }
      if (dist > maxDist) return null;

      const id = this.getBlock(x, y, z);
      if (id !== B.AIR && (hitWater || id !== B.WATER)) {
        return { x, y, z, nx, ny, nz, id, dist };
      }
    }
    return null;
  }

  /** True if any block overlapping the AABB is opaque-solid (placement check). */
  boxIntersectsSolid(minX, minY, minZ, maxX, maxY, maxZ) {
    const x0 = Math.floor(minX);
    const x1 = Math.floor(maxX - 1e-7);
    const y0 = Math.floor(minY);
    const y1 = Math.floor(maxY - 1e-7);
    const z0 = Math.floor(minZ);
    const z1 = Math.floor(maxZ - 1e-7);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          if (isSolid(this.getBlock(x, y, z))) return true;
        }
      }
    }
    return false;
  }

  /** Eye-level water check (camera underwater tint, swim physics). */
  isWaterAt(wx, wy, wz) {
    return this.getBlock(Math.floor(wx), Math.floor(wy), Math.floor(wz)) === B.WATER;
  }
}

export { isOpaque };
