/**
 * Per-vertex block tinting.
 *
 * Grass and leaves are drawn as a neutral grey-green in the atlas and tinted
 * at mesh time by biome, exactly like Minecraft's grass/foliage colormaps.
 * Wool and a few other blocks carry a fixed tint baked into their block def.
 *
 * The mesher asks for a tint via `tintColor(id, biome)`; biome is an integer
 * id from the terrain generator (see Biome.js). Everything that isn't tinted
 * resolves to white (1,1,1), a no-op multiply in the shader.
 */

import { BLOCKS } from './Block.js';

export const WHITE = [1, 1, 1];

// Grass top colours per biome. Index by Biome id (see Biome.js BIOME order).
// Values are gentle multipliers over the atlas' base grey-green so the
// texture detail survives.
const GRASS_BY_BIOME = {
  plains: [0.78, 1.0, 0.55],
  forest: [0.55, 0.92, 0.45],
  desert: [0.74, 0.71, 0.38],
  savanna: [0.86, 0.82, 0.40],
  snowy: [0.62, 0.78, 0.62],
  mountains: [0.66, 0.85, 0.55],
  swamp: [0.42, 0.62, 0.36],
  beach: [0.80, 0.96, 0.55],
  ocean: [0.70, 0.90, 0.55],
};

const FOLIAGE_BY_BIOME = {
  plains: [0.52, 0.85, 0.34],
  forest: [0.36, 0.74, 0.28],
  desert: [0.62, 0.66, 0.28],
  savanna: [0.66, 0.70, 0.30],
  snowy: [0.46, 0.66, 0.48],
  mountains: [0.46, 0.74, 0.36],
  swamp: [0.40, 0.56, 0.30],
  beach: [0.50, 0.84, 0.34],
  ocean: [0.50, 0.84, 0.34],
};

const BIRCH_FOLIAGE = [0.50, 0.74, 0.34];

/**
 * Resolve a vertex tint for a block.
 * @param {number} id block id
 * @param {string} biome biome key (default 'plains')
 * @returns {[number,number,number]}
 */
export function tintColor(id, biome = 'plains') {
  const def = BLOCKS[id];
  if (!def || !def.tint) return WHITE;
  const t = def.tint;
  if (Array.isArray(t)) return t; // fixed tint (wool etc.)
  if (t === 'grass') return GRASS_BY_BIOME[biome] ?? GRASS_BY_BIOME.plains;
  if (t === 'leaves') return FOLIAGE_BY_BIOME[biome] ?? FOLIAGE_BY_BIOME.plains;
  if (t === 'birch_leaves') return BIRCH_FOLIAGE;
  return WHITE;
}
