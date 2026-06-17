import { B, ITEM } from '../world/Block.js';

/**
 * Crafting recipes + grid matcher.
 *
 * Shaped recipes use a pattern (array of strings, one char per cell, space
 * = empty) plus a key mapping chars to item ids. Matching is translation
 * invariant: the non-empty bounding box of the grid is compared against
 * the pattern. Shapeless recipes just compare item multisets.
 *
 * The inventory screen exposes a 2x2 grid; a placed crafting table opens
 * the 3x3 version (patterns wider/taller than 2 only fit there).
 */
export const RECIPES = [
  { shapeless: [B.WOOD], result: { id: B.PLANKS, count: 4 } },
  {
    pattern: ['P', 'P'],
    key: { P: B.PLANKS },
    result: { id: ITEM.STICK, count: 4 },
  },
  {
    pattern: ['PP', 'PP'],
    key: { P: B.PLANKS },
    result: { id: B.CRAFTING_TABLE, count: 1 },
  },
  {
    pattern: ['SS', 'SS'],
    key: { S: B.STONE },
    result: { id: B.STONE_BRICKS, count: 4 },
  },
  {
    pattern: ['SS', 'SS'],
    key: { S: B.SAND },
    result: { id: B.SANDSTONE, count: 4 },
  },
  {
    // Bookshelf: planks around a row of sticks (3 wide -> table only).
    pattern: ['PPP', 'SSS', 'PPP'],
    key: { P: B.PLANKS, S: ITEM.STICK },
    result: { id: B.BOOKSHELF, count: 1 },
  },
  {
    pattern: ['C', 'S'],
    key: { C: ITEM.COAL, S: ITEM.STICK },
    result: { id: B.TORCH, count: 4 },
  },
  {
    pattern: ['CCC', 'C C', 'CCC'],
    key: { C: B.COBBLESTONE },
    result: { id: B.FURNACE, count: 1 },
  },

  // --- end-update recipes ---
  { shapeless: [B.BIRCH_WOOD], result: { id: B.PLANKS, count: 4 } },
  // Bricks block from 4 bricks.
  { pattern: ['BB', 'BB'], key: { B: ITEM.BRICK }, result: { id: B.BRICKS, count: 1 } },
  // Glass pane-ish: skip (no pane block kept). Stairs/slabs: out of scope.
  // Bed: 3 wool over 3 planks (table).
  { pattern: ['WWW', 'PPP'], key: { W: B.WOOL_WHITE, P: B.PLANKS }, result: { id: ITEM.BED_ITEM, count: 1 } },
  // Bucket: 3 iron in a V.
  { pattern: ['I I', ' I '], key: { I: ITEM.IRON_INGOT }, result: { id: ITEM.BUCKET, count: 1 } },
  // Shears: 2 iron diagonally.
  { pattern: [' I', 'I '], key: { I: ITEM.IRON_INGOT }, result: { id: ITEM.SHEARS, count: 1 } },
  // Flint & steel.
  { shapeless: [ITEM.IRON_INGOT, ITEM.FLINT], result: { id: ITEM.FLINT_AND_STEEL, count: 1 } },
  // Bow: 3 sticks + 3 string in a curve.
  { pattern: [' ST', 'S T', ' ST'], key: { S: ITEM.STICK, T: ITEM.STRING }, result: { id: ITEM.BOW, count: 1 } },
  // Arrow: flint + stick + feather.
  { pattern: ['F', 'S', 'P'], key: { F: ITEM.FLINT, S: ITEM.STICK, P: ITEM.FEATHER }, result: { id: ITEM.ARROW, count: 4 } },
  // Bread: 3 wheat in a row.
  { pattern: ['WWW'], key: { W: ITEM.WHEAT_ITEM }, result: { id: ITEM.BREAD, count: 1 } },
  // Enchanting table: book + 2 diamonds + 4 obsidian (book ≈ bookshelf substitute → use leather+paper? keep simple: bookshelf center).
  { pattern: [' B ', 'DOD', 'OOO'], key: { B: B.BOOKSHELF, D: ITEM.DIAMOND, O: B.OBSIDIAN }, result: { id: B.ENCHANT_TABLE, count: 1 } },
  // Jack o'lantern: pumpkin + torch.
  { shapeless: [B.PUMPKIN, B.TORCH], result: { id: B.JACK_O_LANTERN, count: 1 } },
  // Storage blocks.
  { pattern: ['III', 'III', 'III'], key: { I: ITEM.IRON_INGOT }, result: { id: B.IRON_BLOCK, count: 1 } },
  { pattern: ['GGG', 'GGG', 'GGG'], key: { G: ITEM.GOLD_INGOT }, result: { id: B.GOLD_BLOCK, count: 1 } },
  { pattern: ['DDD', 'DDD', 'DDD'], key: { D: ITEM.DIAMOND }, result: { id: B.DIAMOND_BLOCK, count: 1 } },
  // Golden apple: apple wrapped in 8 gold.
  { pattern: ['GGG', 'GAG', 'GGG'], key: { G: ITEM.GOLD_INGOT, A: ITEM.APPLE }, result: { id: ITEM.GOLDEN_APPLE, count: 1 } },
  // Mossy cobblestone (with tall grass as a moss stand-in).
  { shapeless: [B.COBBLESTONE, B.TALL_GRASS], result: { id: B.MOSSY_COBBLESTONE, count: 1 } },
  // TNT: gunpowder + sand checkerboard.
  {
    pattern: ['GSG', 'SGS', 'GSG'],
    key: { G: ITEM.GUNPOWDER, S: B.SAND },
    result: { id: B.TNT, count: 1 },
  },
  // Chest: 8 planks ringing an empty center.
  {
    pattern: ['PPP', 'P P', 'PPP'],
    key: { P: B.PLANKS },
    result: { id: B.CHEST, count: 1 },
  },
];

// Tool recipes: same shapes across material tiers (table-only, 3 tall).
const TOOL_MATERIALS = [
  [B.PLANKS, ITEM.WOOD_PICKAXE, ITEM.HOE_WOOD],
  [B.COBBLESTONE, ITEM.STONE_PICKAXE, ITEM.HOE_STONE],
  [ITEM.IRON_INGOT, ITEM.IRON_PICKAXE, ITEM.HOE_IRON],
  [ITEM.GOLD_INGOT, ITEM.GOLD_PICKAXE, null],
  [ITEM.DIAMOND, ITEM.DIAMOND_PICKAXE, null],
];
for (const [mat, pickaxeId, hoeId] of TOOL_MATERIALS) {
  const key = { M: mat, S: ITEM.STICK };
  RECIPES.push(
    { pattern: ['MMM', ' S ', ' S '], key, result: { id: pickaxeId, count: 1 } },
    { pattern: ['MM', 'MS', ' S'], key, result: { id: pickaxeId + 1, count: 1 } }, // axe
    { pattern: ['M', 'S', 'S'], key, result: { id: pickaxeId + 2, count: 1 } }, // shovel
    { pattern: ['M', 'M', 'S'], key, result: { id: pickaxeId + 3, count: 1 } } // sword
  );
  if (hoeId !== null) {
    RECIPES.push({ pattern: ['MM', ' S', ' S'], key, result: { id: hoeId, count: 1 } });
  }
}

// Armor recipes across material tiers. Base ids: helmet/chest/legs/boots.
const ARMOR_MATERIALS = [
  [ITEM.LEATHER, ITEM.LEATHER_HELMET],
  [ITEM.IRON_INGOT, ITEM.IRON_HELMET],
  [ITEM.DIAMOND, ITEM.DIAMOND_HELMET],
  [ITEM.GOLD_INGOT, ITEM.GOLD_HELMET],
];
for (const [mat, helmetId] of ARMOR_MATERIALS) {
  const key = { M: mat };
  RECIPES.push(
    { pattern: ['MMM', 'M M'], key, result: { id: helmetId, count: 1 } }, // helmet
    { pattern: ['M M', 'MMM', 'MMM'], key, result: { id: helmetId + 1, count: 1 } }, // chest
    { pattern: ['MMM', 'M M', 'M M'], key, result: { id: helmetId + 2, count: 1 } }, // legs
    { pattern: ['M M', 'M M'], key, result: { id: helmetId + 3, count: 1 } } // boots
  );
}

/**
 * @param {Array<number>} cells item ids (0 = empty), row-major
 * @param {number} width 2 or 3
 * @returns {{id:number, count:number}|null}
 */
export function matchRecipes(cells, width) {
  const height = cells.length / width;

  // Bounding box of non-empty cells.
  let minX = width, minY = height, maxX = -1, maxY = -1;
  const items = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const id = cells[y * width + x];
      if (!id) continue;
      items.push(id);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (items.length === 0) return null;

  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;

  for (const recipe of RECIPES) {
    if (recipe.shapeless) {
      if (multisetEqual(items, recipe.shapeless)) return { ...recipe.result };
      continue;
    }
    const ph = recipe.pattern.length;
    const pw = recipe.pattern[0].length;
    if (pw !== bw || ph !== bh) continue;

    let ok = true;
    for (let y = 0; y < ph && ok; y++) {
      for (let x = 0; x < pw && ok; x++) {
        const ch = recipe.pattern[y][x];
        const want = ch === ' ' ? 0 : recipe.key[ch];
        const got = cells[(minY + y) * width + (minX + x)];
        if (got !== want) ok = false;
      }
    }
    if (ok) return { ...recipe.result };
  }
  return null;
}

function multisetEqual(a, b) {
  if (a.length !== b.length) return false;
  const counts = new Map();
  for (const id of a) counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const id of b) {
    const c = counts.get(id);
    if (!c) return false;
    counts.set(id, c - 1);
  }
  return true;
}
