import { CONFIG } from '../config.js';

export const CS = CONFIG.world.chunkSize; // 16
export const WH = CONFIG.world.worldHeight; // 64

/** Flat index for local coords. Layout: (x*CS + z)*WH + y. */
export function blockIndex(x, y, z) {
  return (x * CS + z) * WH + y;
}

/** Chunk lifecycle states, in order. */
export const ChunkState = {
  NEW: 0, // created, waiting for saved-data lookup
  LOADING: 1, // async save lookup in flight
  GENERATED: 2, // has block data, needs lighting
  LIT: 3, // lit, needs meshing
  READY: 4, // meshed and in the scene
};

/**
 * One 16x64x16 column of the world: block ids + sky light levels, plus
 * streaming/meshing bookkeeping. Pure data — generation, lighting and
 * meshing live in their own modules.
 */
export class Chunk {
  constructor(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    this.key = `${cx},${cz}`;
    this.blocks = new Uint8Array(CS * CS * WH);
    this.light = new Uint8Array(CS * CS * WH);

    this.state = ChunkState.NEW;
    this.needsMesh = false; // remesh requested (edit / neighbor change)
    this.modified = false; // differs from generated state -> save to disk
    this.biome = 'plains'; // dominant biome key (set by the generator); tints grass/leaves

    // Scene objects owned by ChunkManager.
    this.opaqueMesh = null;
    this.waterMesh = null;
  }

  /** Local-coordinate block accessors (no bounds checks — hot path). */
  get(x, y, z) {
    return this.blocks[(x * CS + z) * WH + y];
  }

  set(x, y, z, id) {
    this.blocks[(x * CS + z) * WH + y] = id;
  }

  getLight(x, y, z) {
    return this.light[(x * CS + z) * WH + y];
  }

  setLight(x, y, z, v) {
    this.light[(x * CS + z) * WH + y] = v;
  }
}
