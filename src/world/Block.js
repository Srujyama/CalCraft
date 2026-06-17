/**
 * Block & item registry, plus the survival data tables (hardness, tools,
 * food, fuel, smelting).
 *
 * Block ids are stored in chunk Uint8Arrays, so they must stay < 256 and
 * existing ids must never be renumbered once worlds can be saved (the save
 * format stores raw ids). Item-only ids (not placeable, never in chunk
 * data) start at 100.
 */

export const B = {
  AIR: 0,
  GRASS: 1,
  DIRT: 2,
  STONE: 3,
  SAND: 4,
  WOOD: 5, // log
  LEAVES: 6,
  WATER: 7,
  PLANKS: 8,
  CRAFTING_TABLE: 9,
  STONE_BRICKS: 10,
  SANDSTONE: 11,
  BOOKSHELF: 12,
  TORCH: 13,
  COBBLESTONE: 14,
  COAL_ORE: 15,
  IRON_ORE: 16,
  GRAVEL: 17,
  GLASS: 18,
  FURNACE: 19,
  // --- End-update expansion (ids appended; never renumber existing ids) ---
  SNOW: 20, // thin layer block
  ICE: 21,
  PACKED_ICE: 22,
  CACTUS: 23,
  BIRCH_WOOD: 24,
  BIRCH_LEAVES: 25,
  GOLD_ORE: 26,
  DIAMOND_ORE: 27,
  REDSTONE_ORE: 28,
  LAPIS_ORE: 29,
  OBSIDIAN: 30,
  BEDROCK: 31,
  CLAY: 32,
  BRICKS: 33,
  PUMPKIN: 34,
  GLOWSTONE: 35,
  LAVA: 36,
  // Plants (cross-quad, non-solid)
  POPPY: 37,
  DANDELION: 38,
  TALL_GRASS: 39,
  SAPLING: 40,
  BIRCH_SAPLING: 41,
  DEAD_BUSH: 42,
  // Crafted / utility blocks
  ENCHANT_TABLE: 43,
  BED: 44, // simplified single-cell bed
  FARMLAND: 45,
  WHEAT: 46, // crop, cross-quad-ish, grows in 'age' block entity
  GLASS_PANE: 47, // rendered as full glass cube for simplicity → kept as glass-like
  GOLD_BLOCK: 48,
  DIAMOND_BLOCK: 49,
  IRON_BLOCK: 50,
  // Wool colors (16)
  WOOL_WHITE: 51,
  WOOL_ORANGE: 52,
  WOOL_MAGENTA: 53,
  WOOL_LIGHT_BLUE: 54,
  WOOL_YELLOW: 55,
  WOOL_LIME: 56,
  WOOL_PINK: 57,
  WOOL_GRAY: 58,
  WOOL_LIGHT_GRAY: 59,
  WOOL_CYAN: 60,
  WOOL_PURPLE: 61,
  WOOL_BLUE: 62,
  WOOL_BROWN: 63,
  WOOL_GREEN: 64,
  WOOL_RED: 65,
  WOOL_BLACK: 66,
  SPONGE: 67,
  MOSSY_COBBLESTONE: 68,
  MELON: 69,
  JACK_O_LANTERN: 70,
  SNOW_BLOCK: 71, // full snow cube
  TNT: 72,
  CHEST: 73,
};

export const ITEM = {
  STICK: 100,
  COAL: 101,
  IRON_INGOT: 102,
  PORKCHOP: 103,
  COOKED_PORKCHOP: 104,
  ROTTEN_FLESH: 105,
  WOOD_PICKAXE: 110,
  WOOD_AXE: 111,
  WOOD_SHOVEL: 112,
  WOOD_SWORD: 113,
  STONE_PICKAXE: 114,
  STONE_AXE: 115,
  STONE_SHOVEL: 116,
  STONE_SWORD: 117,
  IRON_PICKAXE: 118,
  IRON_AXE: 119,
  IRON_SHOVEL: 120,
  IRON_SWORD: 121,
  // --- End-update expansion ---
  GOLD_PICKAXE: 122,
  GOLD_AXE: 123,
  GOLD_SHOVEL: 124,
  GOLD_SWORD: 125,
  DIAMOND_PICKAXE: 126,
  DIAMOND_AXE: 127,
  DIAMOND_SHOVEL: 128,
  DIAMOND_SWORD: 129,
  // Materials
  GOLD_INGOT: 130,
  DIAMOND: 131,
  REDSTONE: 132,
  LAPIS: 133,
  CLAY_BALL: 134,
  BRICK: 135,
  FLINT: 136,
  GUNPOWDER: 137,
  STRING: 138,
  BONE: 139,
  FEATHER: 140,
  LEATHER: 141,
  EGG: 142,
  WHEAT_ITEM: 143,
  SEEDS: 144,
  SPIDER_EYE: 145,
  ENDER_PEARL: 146,
  SLIMEBALL: 147,
  // Foods
  APPLE: 148,
  BREAD: 149,
  BEEF: 150,
  COOKED_BEEF: 151,
  CHICKEN_RAW: 152,
  CHICKEN_COOKED: 153,
  MUTTON_RAW: 154,
  MUTTON_COOKED: 155,
  MELON_SLICE: 156,
  GOLDEN_APPLE: 157,
  // Tools & combat
  SHEARS: 158,
  FLINT_AND_STEEL: 159,
  BUCKET: 160,
  WATER_BUCKET: 161,
  LAVA_BUCKET: 162,
  MILK_BUCKET: 163,
  HOE_WOOD: 164,
  HOE_STONE: 165,
  HOE_IRON: 166,
  BOW: 167,
  ARROW: 168,
  // Armor: leather/iron/diamond × helmet/chest/legs/boots
  LEATHER_HELMET: 170,
  LEATHER_CHEST: 171,
  LEATHER_LEGS: 172,
  LEATHER_BOOTS: 173,
  IRON_HELMET: 174,
  IRON_CHEST: 175,
  IRON_LEGS: 176,
  IRON_BOOTS: 177,
  DIAMOND_HELMET: 178,
  DIAMOND_CHEST: 179,
  DIAMOND_LEGS: 180,
  DIAMOND_BOOTS: 181,
  GOLD_HELMET: 182,
  GOLD_CHEST: 183,
  GOLD_LEGS: 184,
  GOLD_BOOTS: 185,
  // Dyes (for wool) — store as ids; minimal set
  BONE_MEAL: 186,
  INK_SAC: 187,
  // Bed item
  BED_ITEM: 188,
};

/**
 * Per-block data, indexed by id.
 * - solid: collides
 * - opacity: 0 transparent, 1 leaves, 2 water, 15 fully opaque (light units)
 * - luminance: emitted block light (torches)
 * - tiles: texture tile names {top, side, bottom}
 * - drops: item id given when broken (null = nothing)
 * - sound: material key for AudioEngine
 * - hardness: bare-hand break time reference in seconds (see breakTime());
 *   Infinity = unbreakable
 * - tool: best tool class ('pickaxe'|'shovel'|'axe'|null). Pickaxe-class
 *   blocks drop nothing without one.
 * - tier: minimum tool tier for drops (1 wood, 2 stone, 3 iron)
 */
export const BLOCKS = [];

function def(id, name, opts) {
  BLOCKS[id] = {
    id,
    name,
    solid: opts.solid ?? true,
    opacity: opts.opacity ?? 15,
    luminance: opts.luminance ?? 0,
    tiles: opts.tiles ?? null,
    drops: opts.drops === undefined ? id : opts.drops,
    dropCount: opts.dropCount ?? 1,
    sound: opts.sound ?? 'stone',
    hardness: opts.hardness ?? 1,
    tool: opts.tool ?? null,
    tier: opts.tier ?? 1,
    // --- end-update additions ---
    // render: how the mesher draws it. 'cube' default, 'cross' for plants,
    // 'layer' for thin snow, 'fluid' for water/lava (water/lava handled in
    // the transparent pass).
    render: opts.render ?? 'cube',
    // tint: a tag the mesher resolves to a per-vertex color.
    //   'grass'/'leaves' → biome-tinted, others → a fixed [r,g,b] 0..1.
    tint: opts.tint ?? null,
    // liquid: this is a fluid the player swims/sinks through.
    liquid: opts.liquid ?? false,
    // contactDamage: half-hearts/sec while standing inside (lava/cactus).
    contactDamage: opts.contactDamage ?? 0,
    // flammable: catches fire from lava neighbors.
    flammable: opts.flammable ?? false,
    // needsSupport: pops off (drops) when the block below is removed
    // (plants, torch, snow layer, crops).
    needsSupport: opts.needsSupport ?? (opts.render === 'cross'),
  };
}

def(B.AIR, 'Air', { solid: false, opacity: 0, drops: null, hardness: 0 });
def(B.GRASS, 'Grass', {
  tiles: { top: 'grass_top', side: 'grass_side', bottom: 'dirt' },
  drops: B.DIRT,
  sound: 'grass',
  hardness: 0.6,
  tool: 'shovel',
  tint: 'grass', // top face biome-tinted (side lip tinted too)
});
def(B.DIRT, 'Dirt', {
  tiles: { top: 'dirt', side: 'dirt', bottom: 'dirt' },
  sound: 'grass',
  hardness: 0.5,
  tool: 'shovel',
});
def(B.STONE, 'Stone', {
  tiles: { top: 'stone', side: 'stone', bottom: 'stone' },
  drops: B.COBBLESTONE,
  sound: 'stone',
  hardness: 1.5,
  tool: 'pickaxe',
});
def(B.SAND, 'Sand', {
  tiles: { top: 'sand', side: 'sand', bottom: 'sand' },
  sound: 'sand',
  hardness: 0.5,
  tool: 'shovel',
});
def(B.WOOD, 'Wood', {
  tiles: { top: 'wood_top', side: 'wood_side', bottom: 'wood_top' },
  sound: 'wood',
  hardness: 2,
  tool: 'axe',
});
def(B.LEAVES, 'Leaves', {
  opacity: 1,
  tiles: { top: 'leaves', side: 'leaves', bottom: 'leaves' },
  sound: 'leaves',
  hardness: 0.2,
  drops: null, // leaves crumble; saplings/apples handled in interaction
  tint: 'leaves',
  flammable: true,
});
def(B.WATER, 'Water', {
  solid: false,
  opacity: 2,
  tiles: { top: 'water', side: 'water', bottom: 'water' },
  drops: null,
  hardness: Infinity,
});
def(B.PLANKS, 'Planks', {
  tiles: { top: 'planks', side: 'planks', bottom: 'planks' },
  sound: 'wood',
  hardness: 2,
  tool: 'axe',
});
def(B.CRAFTING_TABLE, 'Crafting Table', {
  tiles: { top: 'table_top', side: 'table_side', bottom: 'planks' },
  sound: 'wood',
  hardness: 2.5,
  tool: 'axe',
});
def(B.STONE_BRICKS, 'Stone Bricks', {
  tiles: { top: 'stone_bricks', side: 'stone_bricks', bottom: 'stone_bricks' },
  sound: 'stone',
  hardness: 1.5,
  tool: 'pickaxe',
});
def(B.SANDSTONE, 'Sandstone', {
  tiles: { top: 'sandstone_top', side: 'sandstone_side', bottom: 'sandstone_top' },
  sound: 'stone',
  hardness: 0.8,
  tool: 'pickaxe',
});
def(B.BOOKSHELF, 'Bookshelf', {
  tiles: { top: 'planks', side: 'bookshelf', bottom: 'planks' },
  sound: 'wood',
  hardness: 1.5,
  tool: 'axe',
});
def(B.TORCH, 'Torch', {
  solid: false,
  opacity: 0,
  luminance: 14,
  tiles: { top: 'torch', side: 'torch', bottom: 'torch' },
  sound: 'wood',
  hardness: 0.05,
});
def(B.COBBLESTONE, 'Cobblestone', {
  tiles: { top: 'cobblestone', side: 'cobblestone', bottom: 'cobblestone' },
  sound: 'stone',
  hardness: 2,
  tool: 'pickaxe',
});
def(B.COAL_ORE, 'Coal Ore', {
  tiles: { top: 'coal_ore', side: 'coal_ore', bottom: 'coal_ore' },
  drops: ITEM.COAL,
  sound: 'stone',
  hardness: 3,
  tool: 'pickaxe',
});
def(B.IRON_ORE, 'Iron Ore', {
  tiles: { top: 'iron_ore', side: 'iron_ore', bottom: 'iron_ore' },
  sound: 'stone',
  hardness: 3,
  tool: 'pickaxe',
  tier: 2, // needs a stone pickaxe or better
});
def(B.GRAVEL, 'Gravel', {
  tiles: { top: 'gravel', side: 'gravel', bottom: 'gravel' },
  sound: 'sand',
  hardness: 0.6,
  tool: 'shovel',
});
def(B.GLASS, 'Glass', {
  opacity: 0,
  tiles: { top: 'glass', side: 'glass', bottom: 'glass' },
  sound: 'stone',
  hardness: 0.3,
});
def(B.FURNACE, 'Furnace', {
  tiles: { top: 'furnace_top', side: 'furnace_side', bottom: 'furnace_top' },
  sound: 'stone',
  hardness: 3.5,
  tool: 'pickaxe',
});

// ---------------------------------------------------------------------------
// End-update blocks
// ---------------------------------------------------------------------------

def(B.SNOW, 'Snow', {
  render: 'layer',
  solid: false, // thin layer you walk over (handled like a non-colliding deco)
  opacity: 0,
  tiles: { top: 'snow', side: 'snow', bottom: 'snow' },
  drops: null,
  sound: 'sand',
  hardness: 0.2,
  tool: 'shovel',
  needsSupport: true,
});
def(B.SNOW_BLOCK, 'Snow Block', {
  tiles: { top: 'snow', side: 'snow', bottom: 'snow' },
  sound: 'sand',
  hardness: 0.6,
  tool: 'shovel',
});
def(B.ICE, 'Ice', {
  opacity: 2,
  tiles: { top: 'ice', side: 'ice', bottom: 'ice' },
  drops: null,
  sound: 'stone',
  hardness: 0.6,
  tool: 'pickaxe',
});
def(B.PACKED_ICE, 'Packed Ice', {
  tiles: { top: 'packed_ice', side: 'packed_ice', bottom: 'packed_ice' },
  drops: null,
  sound: 'stone',
  hardness: 1.0,
  tool: 'pickaxe',
});
def(B.CACTUS, 'Cactus', {
  opacity: 0,
  tiles: { top: 'cactus_top', side: 'cactus_side', bottom: 'cactus_top' },
  sound: 'grass',
  hardness: 0.4,
  contactDamage: 1,
  needsSupport: true,
});
def(B.BIRCH_WOOD, 'Birch Log', {
  tiles: { top: 'birch_top', side: 'birch_side', bottom: 'birch_top' },
  sound: 'wood',
  hardness: 2,
  tool: 'axe',
  flammable: true,
});
def(B.BIRCH_LEAVES, 'Birch Leaves', {
  opacity: 1,
  tiles: { top: 'birch_leaves', side: 'birch_leaves', bottom: 'birch_leaves' },
  sound: 'leaves',
  hardness: 0.2,
  drops: null,
  tint: 'birch_leaves',
  flammable: true,
});
def(B.GOLD_ORE, 'Gold Ore', {
  tiles: { top: 'gold_ore', side: 'gold_ore', bottom: 'gold_ore' },
  sound: 'stone',
  hardness: 3,
  tool: 'pickaxe',
  tier: 2,
});
def(B.DIAMOND_ORE, 'Diamond Ore', {
  tiles: { top: 'diamond_ore', side: 'diamond_ore', bottom: 'diamond_ore' },
  drops: ITEM.DIAMOND,
  sound: 'stone',
  hardness: 3,
  tool: 'pickaxe',
  tier: 2,
});
def(B.REDSTONE_ORE, 'Redstone Ore', {
  tiles: { top: 'redstone_ore', side: 'redstone_ore', bottom: 'redstone_ore' },
  drops: ITEM.REDSTONE,
  dropCount: 4,
  luminance: 6,
  sound: 'stone',
  hardness: 3,
  tool: 'pickaxe',
  tier: 2,
});
def(B.LAPIS_ORE, 'Lapis Ore', {
  tiles: { top: 'lapis_ore', side: 'lapis_ore', bottom: 'lapis_ore' },
  drops: ITEM.LAPIS,
  dropCount: 5,
  sound: 'stone',
  hardness: 3,
  tool: 'pickaxe',
  tier: 1,
});
def(B.OBSIDIAN, 'Obsidian', {
  tiles: { top: 'obsidian', side: 'obsidian', bottom: 'obsidian' },
  sound: 'stone',
  hardness: 12,
  tool: 'pickaxe',
  tier: 3,
});
def(B.BEDROCK, 'Bedrock', {
  tiles: { top: 'bedrock', side: 'bedrock', bottom: 'bedrock' },
  drops: null,
  sound: 'stone',
  hardness: Infinity,
});
def(B.CLAY, 'Clay', {
  tiles: { top: 'clay', side: 'clay', bottom: 'clay' },
  drops: ITEM.CLAY_BALL,
  dropCount: 4,
  sound: 'grass',
  hardness: 0.6,
  tool: 'shovel',
});
def(B.BRICKS, 'Bricks', {
  tiles: { top: 'bricks', side: 'bricks', bottom: 'bricks' },
  sound: 'stone',
  hardness: 2,
  tool: 'pickaxe',
});
def(B.PUMPKIN, 'Pumpkin', {
  tiles: { top: 'pumpkin_top', side: 'pumpkin_side', bottom: 'pumpkin_top' },
  sound: 'wood',
  hardness: 1,
  tool: 'axe',
});
def(B.JACK_O_LANTERN, 'Jack o\'Lantern', {
  tiles: { top: 'pumpkin_top', side: 'jack_o_lantern', bottom: 'pumpkin_top' },
  luminance: 14,
  sound: 'wood',
  hardness: 1,
  tool: 'axe',
});
def(B.MELON, 'Melon', {
  tiles: { top: 'melon_top', side: 'melon_side', bottom: 'melon_top' },
  drops: ITEM.MELON_SLICE,
  dropCount: 4,
  sound: 'grass',
  hardness: 1,
  tool: 'axe',
});
def(B.GLOWSTONE, 'Glowstone', {
  tiles: { top: 'glowstone', side: 'glowstone', bottom: 'glowstone' },
  luminance: 15,
  sound: 'stone',
  hardness: 0.3,
});
def(B.LAVA, 'Lava', {
  render: 'fluid',
  solid: false,
  opacity: 0,
  luminance: 15,
  tiles: { top: 'lava', side: 'lava', bottom: 'lava' },
  drops: null,
  hardness: Infinity,
  liquid: true,
  contactDamage: 4,
});
def(B.SPONGE, 'Sponge', {
  tiles: { top: 'sponge', side: 'sponge', bottom: 'sponge' },
  sound: 'grass',
  hardness: 0.6,
});
def(B.MOSSY_COBBLESTONE, 'Mossy Cobblestone', {
  tiles: { top: 'mossy_cobble', side: 'mossy_cobble', bottom: 'mossy_cobble' },
  sound: 'stone',
  hardness: 2,
  tool: 'pickaxe',
});
def(B.TNT, 'TNT', {
  tiles: { top: 'tnt_top', side: 'tnt_side', bottom: 'tnt_bottom' },
  sound: 'grass',
  hardness: 0,
  flammable: true,
});
def(B.CHEST, 'Chest', {
  tiles: { top: 'chest_top', side: 'chest_side', bottom: 'chest_top' },
  sound: 'wood',
  hardness: 2.5,
  tool: 'axe',
});

// Plants (cross-quad). Non-solid, instant break, need support below.
function plant(id, name, tile, opts = {}) {
  def(id, name, {
    render: 'cross',
    solid: false,
    opacity: 0,
    tiles: { top: tile, side: tile, bottom: tile },
    sound: 'grass',
    hardness: 0,
    needsSupport: true,
    flammable: true,
    ...opts,
  });
}
plant(B.POPPY, 'Poppy', 'poppy');
plant(B.DANDELION, 'Dandelion', 'dandelion');
plant(B.TALL_GRASS, 'Tall Grass', 'tall_grass', { tint: 'grass', drops: null });
plant(B.SAPLING, 'Oak Sapling', 'sapling');
plant(B.BIRCH_SAPLING, 'Birch Sapling', 'birch_sapling');
plant(B.DEAD_BUSH, 'Dead Bush', 'dead_bush', { drops: ITEM.STICK });
plant(B.WHEAT, 'Wheat', 'wheat_3', { drops: ITEM.WHEAT_ITEM });

def(B.ENCHANT_TABLE, 'Enchanting Table', {
  tiles: { top: 'enchant_top', side: 'enchant_side', bottom: 'obsidian' },
  luminance: 5,
  sound: 'stone',
  hardness: 5,
  tool: 'pickaxe',
});
def(B.BED, 'Bed', {
  tiles: { top: 'bed_top', side: 'bed_side', bottom: 'planks' },
  drops: ITEM.BED_ITEM,
  sound: 'wood',
  hardness: 0.2,
});
def(B.FARMLAND, 'Farmland', {
  tiles: { top: 'farmland', side: 'dirt', bottom: 'dirt' },
  drops: B.DIRT,
  sound: 'grass',
  hardness: 0.6,
  tool: 'shovel',
});
def(B.GOLD_BLOCK, 'Block of Gold', {
  tiles: { top: 'gold_block', side: 'gold_block', bottom: 'gold_block' },
  sound: 'stone',
  hardness: 3,
  tool: 'pickaxe',
  tier: 2,
});
def(B.DIAMOND_BLOCK, 'Block of Diamond', {
  tiles: { top: 'diamond_block', side: 'diamond_block', bottom: 'diamond_block' },
  sound: 'stone',
  hardness: 5,
  tool: 'pickaxe',
  tier: 2,
});
def(B.IRON_BLOCK, 'Block of Iron', {
  tiles: { top: 'iron_block', side: 'iron_block', bottom: 'iron_block' },
  sound: 'stone',
  hardness: 5,
  tool: 'pickaxe',
  tier: 2,
});

// Wool (16 colors). Same tile, per-block fixed tint.
const WOOL = [
  [B.WOOL_WHITE, 'White Wool', [0.93, 0.93, 0.93]],
  [B.WOOL_ORANGE, 'Orange Wool', [0.92, 0.50, 0.16]],
  [B.WOOL_MAGENTA, 'Magenta Wool', [0.74, 0.30, 0.74]],
  [B.WOOL_LIGHT_BLUE, 'Light Blue Wool', [0.42, 0.55, 0.84]],
  [B.WOOL_YELLOW, 'Yellow Wool', [0.78, 0.74, 0.20]],
  [B.WOOL_LIME, 'Lime Wool', [0.45, 0.74, 0.18]],
  [B.WOOL_PINK, 'Pink Wool', [0.85, 0.55, 0.64]],
  [B.WOOL_GRAY, 'Gray Wool', [0.27, 0.30, 0.32]],
  [B.WOOL_LIGHT_GRAY, 'Light Gray Wool', [0.62, 0.62, 0.59]],
  [B.WOOL_CYAN, 'Cyan Wool', [0.16, 0.50, 0.58]],
  [B.WOOL_PURPLE, 'Purple Wool', [0.50, 0.22, 0.72]],
  [B.WOOL_BLUE, 'Blue Wool', [0.18, 0.22, 0.58]],
  [B.WOOL_BROWN, 'Brown Wool', [0.40, 0.26, 0.15]],
  [B.WOOL_GREEN, 'Green Wool', [0.22, 0.34, 0.13]],
  [B.WOOL_RED, 'Red Wool', [0.62, 0.20, 0.18]],
  [B.WOOL_BLACK, 'Black Wool', [0.10, 0.11, 0.12]],
];
for (const [id, name, tint] of WOOL) {
  def(id, name, {
    tiles: { top: 'wool', side: 'wool', bottom: 'wool' },
    sound: 'grass',
    hardness: 0.8,
    tint,
  });
}

/** Blocks that fall when unsupported. */
export const FALLS = new Set([B.SAND, B.GRAVEL]);

/** Cross-quad plant blocks (rendered as crossed billboards). */
export const CROSS_BLOCKS = new Set(
  BLOCKS.filter((b) => b && b.render === 'cross').map((b) => b.id)
);

/** Blocks that pop off as drops when the block below them is removed. */
export const SUPPORTED = new Set(
  BLOCKS.filter((b) => b && b.needsSupport).map((b) => b.id)
);

/** Wool ids in order (for dyeing / palette). */
export const WOOL_IDS = WOOL.map(([id]) => id);

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

/**
 * Item definitions (non-block ids >= 100).
 * - icon: atlas tile name
 * - food: hunger points restored when eaten
 * - fuelSec: furnace burn time in seconds
 * - tool: {type, tier, speed, damage, durability}
 */
export const ITEMS = {
  [ITEM.STICK]: { name: 'Stick', icon: 'stick', fuelSec: 5 },
  [ITEM.COAL]: { name: 'Coal', icon: 'coal', fuelSec: 60 },
  [ITEM.IRON_INGOT]: { name: 'Iron Ingot', icon: 'iron_ingot' },
  [ITEM.PORKCHOP]: { name: 'Raw Porkchop', icon: 'porkchop', food: 3 },
  [ITEM.COOKED_PORKCHOP]: { name: 'Cooked Porkchop', icon: 'cooked_porkchop', food: 8 },
  [ITEM.ROTTEN_FLESH]: { name: 'Rotten Flesh', icon: 'rotten_flesh', food: 2 },
  // --- end-update materials ---
  [ITEM.GOLD_INGOT]: { name: 'Gold Ingot', icon: 'gold_ingot' },
  [ITEM.DIAMOND]: { name: 'Diamond', icon: 'diamond' },
  [ITEM.REDSTONE]: { name: 'Redstone', icon: 'redstone' },
  [ITEM.LAPIS]: { name: 'Lapis Lazuli', icon: 'lapis' },
  [ITEM.CLAY_BALL]: { name: 'Clay Ball', icon: 'clay_ball' },
  [ITEM.BRICK]: { name: 'Brick', icon: 'brick' },
  [ITEM.FLINT]: { name: 'Flint', icon: 'flint' },
  [ITEM.GUNPOWDER]: { name: 'Gunpowder', icon: 'gunpowder' },
  [ITEM.STRING]: { name: 'String', icon: 'string' },
  [ITEM.BONE]: { name: 'Bone', icon: 'bone' },
  [ITEM.FEATHER]: { name: 'Feather', icon: 'feather' },
  [ITEM.LEATHER]: { name: 'Leather', icon: 'leather' },
  [ITEM.EGG]: { name: 'Egg', icon: 'egg', throwable: 'egg' },
  [ITEM.WHEAT_ITEM]: { name: 'Wheat', icon: 'wheat_item' },
  [ITEM.SEEDS]: { name: 'Seeds', icon: 'seeds', plantable: B.WHEAT },
  [ITEM.SPIDER_EYE]: { name: 'Spider Eye', icon: 'spider_eye', food: 2 },
  [ITEM.ENDER_PEARL]: { name: 'Ender Pearl', icon: 'ender_pearl', throwable: 'pearl' },
  [ITEM.SLIMEBALL]: { name: 'Slimeball', icon: 'slimeball' },
  [ITEM.BONE_MEAL]: { name: 'Bone Meal', icon: 'bone_meal' },
  [ITEM.INK_SAC]: { name: 'Ink Sac', icon: 'ink_sac' },
  // --- foods ---
  [ITEM.APPLE]: { name: 'Apple', icon: 'apple', food: 4 },
  [ITEM.BREAD]: { name: 'Bread', icon: 'bread', food: 5 },
  [ITEM.BEEF]: { name: 'Raw Beef', icon: 'beef', food: 3 },
  [ITEM.COOKED_BEEF]: { name: 'Steak', icon: 'cooked_beef', food: 8 },
  [ITEM.CHICKEN_RAW]: { name: 'Raw Chicken', icon: 'chicken_raw', food: 2 },
  [ITEM.CHICKEN_COOKED]: { name: 'Cooked Chicken', icon: 'chicken_cooked', food: 6 },
  [ITEM.MUTTON_RAW]: { name: 'Raw Mutton', icon: 'mutton_raw', food: 2 },
  [ITEM.MUTTON_COOKED]: { name: 'Cooked Mutton', icon: 'mutton_cooked', food: 6 },
  [ITEM.MELON_SLICE]: { name: 'Melon Slice', icon: 'melon_slice', food: 2 },
  [ITEM.GOLDEN_APPLE]: { name: 'Golden Apple', icon: 'golden_apple', food: 4, heal: 8 },
  // --- bed / buckets / utility tools (non-mining tools) ---
  [ITEM.BED_ITEM]: { name: 'Bed', icon: 'bed_item', places: B.BED },
  [ITEM.BUCKET]: { name: 'Bucket', icon: 'bucket' },
  [ITEM.WATER_BUCKET]: { name: 'Water Bucket', icon: 'water_bucket', fluid: B.WATER },
  [ITEM.LAVA_BUCKET]: { name: 'Lava Bucket', icon: 'lava_bucket', fluid: B.LAVA, fuelSec: 1000 },
  [ITEM.MILK_BUCKET]: { name: 'Milk', icon: 'milk_bucket', drink: true },
  [ITEM.ARROW]: { name: 'Arrow', icon: 'arrow' },
};

// Tools (pickaxe/axe/shovel/sword) across wood/stone/iron/gold/diamond.
const TOOL_TIERS = [
  { prefix: 'Wooden', mat: 'wood', tier: 1, speed: 2, durability: 60, base: ITEM.WOOD_PICKAXE },
  { prefix: 'Stone', mat: 'stone', tier: 2, speed: 4, durability: 130, base: ITEM.STONE_PICKAXE },
  { prefix: 'Iron', mat: 'iron', tier: 3, speed: 6, durability: 250, base: ITEM.IRON_PICKAXE },
  { prefix: 'Golden', mat: 'gold', tier: 2, speed: 12, durability: 33, base: ITEM.GOLD_PICKAXE },
  { prefix: 'Diamond', mat: 'diamond', tier: 4, speed: 8, durability: 1562, base: ITEM.DIAMOND_PICKAXE },
];
const TOOL_TYPES = [
  { type: 'pickaxe', offset: 0, damage: 2 },
  { type: 'axe', offset: 1, damage: 3 },
  { type: 'shovel', offset: 2, damage: 1.5 },
  { type: 'sword', offset: 3, damage: 0 }, // damage set per tier below
];
const SWORD_DAMAGE = { 1: 4, 2: 5, 3: 6, 4: 7 };

for (const tierDef of TOOL_TIERS) {
  for (const typeDef of TOOL_TYPES) {
    const id = tierDef.base + typeDef.offset;
    // Icons exist for tiers 1..3 (wood/stone/iron); gold/diamond reuse the
    // iron silhouette tinted by tier color via the atlas.
    const iconTier = tierDef.tier <= 3 ? tierDef.tier : 3;
    ITEMS[id] = {
      name: `${tierDef.prefix} ${typeDef.type[0].toUpperCase()}${typeDef.type.slice(1)}`,
      icon: `tool_${typeDef.type}_${tierDef.mat}`,
      tool: {
        type: typeDef.type,
        tier: tierDef.tier,
        speed: tierDef.speed,
        damage: typeDef.type === 'sword' ? SWORD_DAMAGE[tierDef.tier] : typeDef.damage,
        durability: tierDef.durability,
      },
    };
  }
}

// Hoes (till farmland; act as weak tools).
for (const [id, name, mat, tier, dur] of [
  [ITEM.HOE_WOOD, 'Wooden Hoe', 'wood', 1, 60],
  [ITEM.HOE_STONE, 'Stone Hoe', 'stone', 2, 130],
  [ITEM.HOE_IRON, 'Iron Hoe', 'iron', 3, 250],
]) {
  ITEMS[id] = {
    name, icon: `tool_hoe_${mat}`,
    tool: { type: 'hoe', tier, speed: 1, damage: 1, durability: dur },
  };
}

// Shears, flint & steel, bow.
ITEMS[ITEM.SHEARS] = {
  name: 'Shears', icon: 'shears',
  tool: { type: 'shears', tier: 1, speed: 4, damage: 1, durability: 238 },
};
ITEMS[ITEM.FLINT_AND_STEEL] = {
  name: 'Flint and Steel', icon: 'flint_and_steel',
  tool: { type: 'igniter', tier: 1, speed: 1, damage: 1, durability: 64 },
};
ITEMS[ITEM.BOW] = {
  name: 'Bow', icon: 'bow',
  tool: { type: 'bow', tier: 1, speed: 1, damage: 1, durability: 384 },
};

// Armor: leather/iron/diamond/gold × helmet/chest/legs/boots.
// `armor` field = defense points (each point ~4% reduction, capped).
const ARMOR_SETS = [
  { mat: 'leather', name: 'Leather', base: ITEM.LEATHER_HELMET, dur: 80, pts: [1, 3, 2, 1] },
  { mat: 'iron', name: 'Iron', base: ITEM.IRON_HELMET, dur: 200, pts: [2, 6, 5, 2] },
  { mat: 'diamond', name: 'Diamond', base: ITEM.DIAMOND_HELMET, dur: 400, pts: [3, 8, 6, 3] },
  { mat: 'gold', name: 'Golden', base: ITEM.GOLD_HELMET, dur: 100, pts: [2, 5, 3, 1] },
];
const ARMOR_SLOTS = ['helmet', 'chest', 'legs', 'boots'];
const ARMOR_LABEL = ['Helmet', 'Chestplate', 'Leggings', 'Boots'];
for (const set of ARMOR_SETS) {
  for (let i = 0; i < 4; i++) {
    ITEMS[set.base + i] = {
      name: `${set.name} ${ARMOR_LABEL[i]}`,
      icon: `armor_${set.mat}_${ARMOR_SLOTS[i]}`,
      armor: { slot: ARMOR_SLOTS[i], points: set.pts[i], durability: set.dur, mat: set.mat },
    };
  }
}

/** Furnace recipes: input id -> {result id, count}. Cook time is fixed. */
export const SMELTING = {
  [B.IRON_ORE]: { id: ITEM.IRON_INGOT, count: 1 },
  [B.GOLD_ORE]: { id: ITEM.GOLD_INGOT, count: 1 },
  [B.SAND]: { id: B.GLASS, count: 1 },
  [B.COBBLESTONE]: { id: B.STONE, count: 1 },
  [ITEM.PORKCHOP]: { id: ITEM.COOKED_PORKCHOP, count: 1 },
  [B.WOOD]: { id: ITEM.COAL, count: 1 }, // charcoal
  [B.BIRCH_WOOD]: { id: ITEM.COAL, count: 1 },
  [B.CLAY]: { id: B.BRICKS, count: 1 },
  [ITEM.CLAY_BALL]: { id: ITEM.BRICK, count: 1 },
  [ITEM.BEEF]: { id: ITEM.COOKED_BEEF, count: 1 },
  [ITEM.CHICKEN_RAW]: { id: ITEM.CHICKEN_COOKED, count: 1 },
  [ITEM.MUTTON_RAW]: { id: ITEM.MUTTON_COOKED, count: 1 },
};
export const SMELT_SECONDS = 10;

/** Items that grant XP to the player when smelted (per item produced). */
export const SMELT_XP = {
  [B.IRON_ORE]: 0.7,
  [B.GOLD_ORE]: 1.0,
  [ITEM.PORKCHOP]: 0.35,
  [ITEM.BEEF]: 0.35,
  [ITEM.CHICKEN_RAW]: 0.35,
};

/** XP dropped (orb count range) when an ore block is mined. */
export const MINING_XP = {
  [B.COAL_ORE]: [0, 2],
  [B.DIAMOND_ORE]: [3, 7],
  [B.REDSTONE_ORE]: [1, 5],
  [B.LAPIS_ORE]: [2, 5],
  [B.IRON_ORE]: [0, 1],
  [B.GOLD_ORE]: [0, 1],
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export const MAX_STACK = 64;

export function maxStackFor(id) {
  const def = ITEMS[id];
  if (!def) return MAX_STACK;
  if (def.tool || def.armor) return 1;
  // Filled buckets, milk, beds don't stack.
  if (def.fluid || def.drink || def.places) return 1;
  return MAX_STACK;
}

export function isSolid(id) {
  const b = BLOCKS[id];
  return b ? b.solid : false;
}

/** Opaque for face-culling purposes (hides the face behind it). */
export function isOpaque(id) {
  const b = BLOCKS[id];
  return b ? b.opacity >= 15 : false;
}

export function opacityOf(id) {
  const b = BLOCKS[id];
  return b ? b.opacity : 0;
}

export function luminanceOf(id) {
  const b = BLOCKS[id];
  return b ? b.luminance : 0;
}

export function isPlaceable(id) {
  // Block ids place directly; a handful of items place a block (bed item).
  if (id > B.AIR && id < 100 && !!BLOCKS[id]) return true;
  return !!ITEMS[id]?.places;
}

/** The block id this stack would place (handles bed item etc). */
export function placedBlockFor(id) {
  if (id > B.AIR && id < 100 && BLOCKS[id]) return id;
  return ITEMS[id]?.places ?? 0;
}

export function renderOf(id) {
  return BLOCKS[id]?.render ?? 'cube';
}

export function isCross(id) {
  return BLOCKS[id]?.render === 'cross';
}

export function isLiquid(id) {
  return !!BLOCKS[id]?.liquid;
}

export function contactDamageOf(id) {
  return BLOCKS[id]?.contactDamage ?? 0;
}

export function tintOf(id) {
  return BLOCKS[id]?.tint ?? null;
}

export function displayName(id) {
  if (id >= 100) return ITEMS[id]?.name ?? '?';
  return BLOCKS[id]?.name ?? '?';
}

export function itemDef(id) {
  return ITEMS[id] ?? null;
}

export function foodValue(id) {
  return ITEMS[id]?.food ?? 0;
}

export function fuelSeconds(id) {
  return ITEMS[id]?.fuelSec ?? 0;
}

export function armorOf(id) {
  return ITEMS[id]?.armor ?? null;
}

/**
 * Seconds to break a block with the given held item.
 * Bare hand or wrong tool: hardness x 2.5 (snappier early game — chopping
 * wood by hand shouldn't be a slog). Correct tool: hardness x 1.5 / tool
 * speed. `efficiency` is an optional enchant level that boosts speed.
 */
export function breakTime(blockId, heldItemId, efficiency = 0) {
  const block = BLOCKS[blockId];
  if (!block || block.hardness === Infinity) return Infinity;
  if (block.hardness === 0) return 0;
  const tool = ITEMS[heldItemId]?.tool;
  if (block.tool && tool && tool.type === block.tool) {
    let speed = tool.speed;
    if (efficiency > 0) speed += efficiency * efficiency + 1; // MC-ish curve
    return (block.hardness * 1.5) / speed;
  }
  // Shears speed up leaves & wool even though they aren't the "tool" class.
  if (tool?.type === 'shears' && (block.id === B.LEAVES || block.id === B.BIRCH_LEAVES || block.tiles?.top === 'wool')) {
    return block.hardness * 0.5;
  }
  return block.hardness * 2.5;
}

/** Does breaking this block with this item yield the drop? */
export function dropsWith(blockId, heldItemId) {
  const block = BLOCKS[blockId];
  if (!block || block.drops === null) return false;
  if (!block.tool || block.tool !== 'pickaxe') return true; // only pickaxe-class gates drops
  const tool = ITEMS[heldItemId]?.tool;
  return !!tool && tool.type === 'pickaxe' && tool.tier >= block.tier;
}

/** Player melee damage with this item held (sharpness adds flat damage). */
export function attackDamage(heldItemId, sharpness = 0) {
  return (ITEMS[heldItemId]?.tool?.damage ?? 1) + sharpness * 1.25;
}

/**
 * Every id obtainable in the creative palette, in display order:
 * terrain blocks, decorative blocks, plants, tools grouped, armor,
 * food & materials.
 */
export function creativePalette() {
  const blocks = BLOCKS
    .filter((b) => b && b.id !== B.AIR && b.id !== B.WATER && b.id !== B.LAVA)
    .map((b) => b.id);
  const allItems = Object.keys(ITEMS).map(Number);
  const tools = allItems.filter((id) => ITEMS[id].tool).sort((a, b) => a - b);
  const armor = allItems.filter((id) => ITEMS[id].armor).sort((a, b) => a - b);
  const materials = allItems
    .filter((id) => !ITEMS[id].tool && !ITEMS[id].armor)
    .sort((a, b) => a - b);
  return [...blocks, B.WATER, B.LAVA, ...tools, ...armor, ...materials];
}
