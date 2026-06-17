import { CONFIG } from '../config.js';
import { B } from './Block.js';
import { CS, WH } from './Chunk.js';
import { SimplexNoise, hash2, hash3 } from './Noise.js';
import { BIOMES, BiomeSampler } from './Biome.js';

const SEA = CONFIG.world.seaLevel;
const MOUNTAIN_Y = 46;
const DECO_MARGIN = 3; // scan margin for trees/structures crossing borders

/**
 * Procedural terrain with biomes.
 *
 * Heightmap = octave bands of simplex noise (continents, hills, roughness).
 * A BiomeSampler classifies each column (temperature/humidity + elevation),
 * which selects surface blocks, tints, ore/vegetation density, and tree
 * style. Caves are carved by 3D noise under land, with lava pooling in the
 * deepest carved cells. Bedrock seals the world floor. Trees, plants, cacti
 * and other decorations are stamped deterministically per column and clipped
 * to the chunk, so they cross chunk boundaries without generation-order
 * dependence.
 */
export class TerrainGenerator {
  constructor(seed) {
    this.seed = seed;
    this.noise = new SimplexNoise(seed);
    this.caveNoise = new SimplexNoise(seed ^ 0x9e3779b9);
    this.oreNoise = new SimplexNoise(seed ^ 0x517cc1b7);
    this.biomes = new BiomeSampler(seed);
  }

  /** Terrain surface height (y of the top solid block) at a column. */
  height(wx, wz) {
    const n = this.noise;
    const continents = n.fbm2(wx * 0.004, wz * 0.004, 2);
    const hills = n.fbm2(wx * 0.018 + 537.5, wz * 0.018 - 871.3, 3);
    const rough = n.noise2(wx * 0.09, wz * 0.09);
    // Mountain amplifier: a separate low band lifts a few regions high.
    const mtn = Math.max(0, n.fbm2(wx * 0.0032 + 9001, wz * 0.0032 - 4242, 2));
    const h = Math.floor(
      SEA + 4 + continents * 14 + hills * 8 + rough * 2.2 + mtn * mtn * 26
    );
    return Math.max(3, Math.min(WH - 12, h));
  }

  /** Public biome key for a column (used by weather, tinting). */
  biomeAt(wx, wz) {
    return this.biomes.biomeKey(wx, wz, this.height(wx, wz));
  }

  /** Fill a chunk's block array. Pure function of (seed, cx, cz). */
  generate(chunk) {
    const { blocks } = chunk;
    const ox = chunk.cx * CS;
    const oz = chunk.cz * CS;

    // Dominant biome = chunk center column (drives grass/leaf tinting).
    chunk.biome = this.biomeAt(ox + 8, oz + 8);

    for (let lx = 0; lx < CS; lx++) {
      for (let lz = 0; lz < CS; lz++) {
        const wx = ox + lx;
        const wz = oz + lz;
        const h = this.height(wx, wz);
        const base = (lx * CS + lz) * WH;
        const biome = this.biomes.biomeKey(wx, wz, h);
        const bdef = BIOMES[biome];

        const mountain = h >= MOUNTAIN_Y;
        // Surface block from biome (mountains expose stone above snowline).
        let top;
        if (mountain && h > MOUNTAIN_Y + 6) top = B.STONE;
        else if (bdef.surface === 'sand') top = B.SAND;
        else if (bdef.surface === 'snow') top = B.GRASS; // grass under snow layer
        else top = B.GRASS;
        let sub = bdef.surface === 'sand' ? B.SAND : B.DIRT;
        if (mountain && h > MOUNTAIN_Y + 6) sub = B.STONE;

        for (let y = 0; y <= h; y++) {
          if (y === 0) {
            blocks[base + y] = B.BEDROCK;
          } else if (y <= 2 && hash3(this.seed ^ 0xbed, wx, y, wz) < 0.5) {
            blocks[base + y] = B.BEDROCK; // ragged bedrock layer
          } else if (y >= h - 3) {
            blocks[base + y] = y === h ? top : sub;
          } else {
            blocks[base + y] = this._stoneOrOre(wx, y, wz);
          }
        }

        // Caves (under dry land), with lava pooling deep.
        const beach = biome === 'ocean' || biome === 'beach';
        if (!beach) {
          for (let y = 4; y <= h - 4; y++) {
            if (this.caveNoise.noise3(wx * 0.07, y * 0.07, wz * 0.07) > 0.6) {
              blocks[base + y] = y <= 10 ? B.LAVA : B.AIR;
            }
          }
        }

        // Ocean / lake fill up to sea level (or ice cap in cold biomes).
        for (let y = h + 1; y <= SEA; y++) {
          blocks[base + y] = B.WATER;
        }
        if (biome === 'snowy' && h < SEA && blocks[base + SEA] === B.WATER) {
          blocks[base + SEA] = B.ICE;
        }

        // Snow layer over cold surfaces.
        if (bdef.snow && h >= SEA && top === B.GRASS && h < MOUNTAIN_Y + 6) {
          if (h + 1 < WH) blocks[base + h + 1] = B.SNOW;
        }

        // Clay patches in shallow water beds.
        if (beach && h >= SEA - 3 && h <= SEA && hash2(this.seed ^ 0xc1a4, wx, wz) < 0.1) {
          blocks[base + h] = B.CLAY;
        }
      }
    }

    this._stampDecorations(chunk, ox, oz);
  }

  _stoneOrOre(wx, y, wz) {
    const o = this.oreNoise;
    // Deep, rare ores first.
    if (y < 16 && o.noise3(wx * 0.18 + 71, y * 0.18, wz * 0.18 - 13) > 0.82) return B.DIAMOND_ORE;
    if (y < 18 && o.noise3(wx * 0.19 - 200, y * 0.19, wz * 0.19 + 50) > 0.83) return B.REDSTONE_ORE;
    if (y < 22 && o.noise3(wx * 0.2 + 333, y * 0.2, wz * 0.2 - 99) > 0.84) return B.LAPIS_ORE;
    if (y < 26 && o.noise3(wx * 0.175 + 808, y * 0.175, wz * 0.175 + 808) > 0.82) return B.GOLD_ORE;
    if (y < 28 && o.noise3(wx * 0.17 + 313.7, y * 0.17, wz * 0.17 - 88.2) > 0.78) return B.IRON_ORE;
    if (y < 44 && o.noise3(wx * 0.16, y * 0.16, wz * 0.16) > 0.74) return B.COAL_ORE;
    return B.STONE;
  }

  _stampDecorations(chunk, ox, oz) {
    const { blocks } = chunk;
    const seed = this.seed ^ 0x51ab33ef;

    const put = (x, y, z, id, onlyAir) => {
      const lx = x - ox;
      const lz = z - oz;
      if (lx < 0 || lx >= CS || lz < 0 || lz >= CS) return;
      if (y < 0 || y >= WH) return;
      const i = (lx * CS + lz) * WH + y;
      if (onlyAir && blocks[i] !== B.AIR) return;
      blocks[i] = id;
    };
    const getLocal = (x, y, z) => {
      const lx = x - ox;
      const lz = z - oz;
      if (lx < 0 || lx >= CS || lz < 0 || lz >= CS || y < 0 || y >= WH) return -1;
      return blocks[(lx * CS + lz) * WH + y];
    };

    for (let tx = -DECO_MARGIN; tx < CS + DECO_MARGIN; tx++) {
      for (let tz = -DECO_MARGIN; tz < CS + DECO_MARGIN; tz++) {
        const wx = ox + tx;
        const wz = oz + tz;
        const h = this.height(wx, wz);
        if (h <= SEA + 1 || h >= MOUNTAIN_Y + 6) continue;
        const biome = this.biomes.biomeKey(wx, wz, h);
        const bdef = BIOMES[biome];

        // Trees.
        if (bdef.trees && hash2(seed, wx, wz) < bdef.trees) {
          this._stampTree(put, getLocal, seed, wx, wz, h, bdef.tree || 'oak');
          continue; // no plant on a tree column
        }

        // Cactus (desert).
        if (bdef.cactus && hash2(seed ^ 0xca7, wx, wz) < bdef.cactus) {
          const ch = 1 + Math.floor(hash2(seed ^ 0xca8, wx, wz) * 3);
          for (let i = 1; i <= ch; i++) put(wx, h + i, wz, B.CACTUS, true);
          continue;
        }
        if (bdef.deadbush && hash2(seed ^ 0xdead, wx, wz) < bdef.deadbush) {
          put(wx, h + 1, wz, B.DEAD_BUSH, true);
          continue;
        }

        // Flowers & tall grass on grassy surfaces.
        const surfaceTop = getLocal(wx, h, wz);
        const standsOnGrass = surfaceTop === B.GRASS;
        const aboveClear = getLocal(wx, h + 1, wz) === B.AIR;
        if (!standsOnGrass || !aboveClear) continue;

        const r = hash2(seed ^ 0xf10, wx, wz);
        if (r < bdef.plants * 0.4) put(wx, h + 1, wz, B.POPPY, true);
        else if (r < bdef.plants * 0.8) put(wx, h + 1, wz, B.DANDELION, true);
        else if (r < bdef.plants) put(wx, h + 1, wz, B.SAPLING, true);
        else if (hash2(seed ^ 0x6a55, wx, wz) < bdef.grass) put(wx, h + 1, wz, B.TALL_GRASS, true);
      }
    }
  }

  _stampTree(put, getLocal, seed, wx, wz, h, style) {
    // Don't stand a tree on sand/snow surfaces.
    const surf = getLocal(wx, h, wz);
    if (surf !== B.GRASS && surf !== -1) return;

    const birch = style === 'mixed' && hash2(seed ^ 0xb19c, wx, wz) < 0.4;
    const spruce = style === 'spruce';
    const log = birch ? B.BIRCH_WOOD : B.WOOD;
    const leaf = birch ? B.BIRCH_LEAVES : B.LEAVES;

    const trunkH = spruce
      ? 5 + Math.floor(hash2(seed ^ 0xc0ffee, wx, wz) * 3)
      : 4 + Math.floor(hash2(seed ^ 0xc0ffee, wx, wz) * 3);
    if (h + trunkH + 3 >= WH) return;

    if (spruce) {
      // Conical spruce: shrinking rings up the trunk.
      for (let dy = 2; dy <= trunkH + 1; dy++) {
        const layer = trunkH + 1 - dy;
        const r = Math.max(0, Math.min(2, Math.floor(layer / 1.6)));
        for (let dx = -r; dx <= r; dx++) {
          for (let dz = -r; dz <= r; dz++) {
            if (Math.abs(dx) === r && Math.abs(dz) === r && r > 0) continue;
            put(wx + dx, h + dy, wz + dz, leaf, true);
          }
        }
      }
      put(wx, h + trunkH + 2, wz, leaf, true);
    } else {
      // Round canopy: two wide layers + two narrow.
      for (let dy = trunkH - 2; dy <= trunkH + 1; dy++) {
        const r = dy <= trunkH - 1 ? 2 : 1;
        for (let dx = -r; dx <= r; dx++) {
          for (let dz = -r; dz <= r; dz++) {
            const isCorner = Math.abs(dx) === r && Math.abs(dz) === r;
            if (isCorner && (r === 2 || hash2(seed ^ dy, wx + dx, wz + dz) < 0.6)) continue;
            put(wx + dx, h + dy, wz + dz, leaf, true);
          }
        }
      }
    }

    for (let dy = 1; dy <= trunkH; dy++) put(wx, h + dy, wz, log, false);
  }
}
