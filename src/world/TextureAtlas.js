import * as THREE from 'three';
import { B, BLOCKS, ITEMS } from './Block.js';
import { mulberry32 } from './Noise.js';

/**
 * Procedural texture atlas.
 *
 * All block textures are drawn pixel-by-pixel onto one 256x256 canvas
 * (16x16 grid of 16px tiles) at startup — the project ships no image files.
 * The same canvas also feeds the inventory item icons (pseudo-isometric
 * cubes rendered onto small canvases).
 *
 * Nearest filtering with no mipmaps keeps pixels crisp and avoids tile
 * bleeding at atlas seams (the trade-off is slight shimmer at distance).
 */

export const ATLAS_TILES = 16; // 16x16 tiles
export const TILE_PX = 16;
export const TILE_UV = 1 / ATLAS_TILES;

// Tile name -> grid slot. Order is cosmetic; the mesher only sees UVs.
// 65 block tiles, then 84 item icons, then 4 crack tiles (153 of 256 slots).
const TILE_SLOTS = [
  // --- block tiles ---
  'grass_top', 'grass_side', 'dirt', 'stone', 'sand', 'wood_top', 'wood_side', 'leaves',
  'water', 'planks', 'table_top', 'table_side', 'stone_bricks', 'sandstone_top', 'sandstone_side', 'bookshelf',
  'cobblestone', 'coal_ore', 'iron_ore', 'gravel', 'glass', 'furnace_top', 'furnace_side', 'torch',
  'snow', 'ice', 'packed_ice', 'cactus_top', 'cactus_side', 'birch_top', 'birch_side', 'birch_leaves',
  'gold_ore', 'diamond_ore', 'redstone_ore', 'lapis_ore', 'obsidian', 'bedrock', 'clay', 'bricks',
  'pumpkin_top', 'pumpkin_side', 'jack_o_lantern', 'melon_top', 'melon_side', 'glowstone', 'lava', 'sponge',
  'mossy_cobble', 'poppy', 'dandelion', 'tall_grass', 'sapling', 'birch_sapling', 'dead_bush', 'wheat_3',
  'enchant_top', 'enchant_side', 'bed_top', 'bed_side', 'farmland', 'gold_block', 'diamond_block', 'iron_block',
  'wool', 'tnt_top', 'tnt_side', 'tnt_bottom', 'chest_top', 'chest_side',
  // --- item icons ---
  'stick', 'coal', 'iron_ingot', 'porkchop', 'cooked_porkchop', 'rotten_flesh', 'gold_ingot', 'diamond',
  'redstone', 'lapis', 'clay_ball', 'brick', 'flint', 'gunpowder', 'string', 'bone',
  'feather', 'leather', 'egg', 'wheat_item', 'seeds', 'spider_eye', 'ender_pearl', 'slimeball',
  'bone_meal', 'ink_sac', 'apple', 'bread', 'beef', 'cooked_beef', 'chicken_raw', 'chicken_cooked',
  'mutton_raw', 'mutton_cooked', 'melon_slice', 'golden_apple', 'bed_item', 'bucket', 'water_bucket', 'lava_bucket',
  'milk_bucket', 'arrow',
  'tool_pickaxe_wood', 'tool_pickaxe_stone', 'tool_pickaxe_iron', 'tool_pickaxe_gold', 'tool_pickaxe_diamond',
  'tool_axe_wood', 'tool_axe_stone', 'tool_axe_iron', 'tool_axe_gold', 'tool_axe_diamond',
  'tool_shovel_wood', 'tool_shovel_stone', 'tool_shovel_iron', 'tool_shovel_gold', 'tool_shovel_diamond',
  'tool_sword_wood', 'tool_sword_stone', 'tool_sword_iron', 'tool_sword_gold', 'tool_sword_diamond',
  'tool_hoe_wood', 'tool_hoe_stone', 'tool_hoe_iron', 'shears', 'flint_and_steel', 'bow',
  'armor_leather_helmet', 'armor_leather_chest', 'armor_leather_legs', 'armor_leather_boots',
  'armor_iron_helmet', 'armor_iron_chest', 'armor_iron_legs', 'armor_iron_boots',
  'armor_diamond_helmet', 'armor_diamond_chest', 'armor_diamond_legs', 'armor_diamond_boots',
  'armor_gold_helmet', 'armor_gold_chest', 'armor_gold_legs', 'armor_gold_boots',
  // --- crack overlays ---
  'crack_0', 'crack_1', 'crack_2', 'crack_3',
];

export class TextureAtlas {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = ATLAS_TILES * TILE_PX;
    this.canvas.height = ATLAS_TILES * TILE_PX;
    const ctx = this.canvas.getContext('2d');
    this._slots = new Map();
    TILE_SLOTS.forEach((name, i) => this._slots.set(name, i));

    this._drawAllTiles(ctx);

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.colorSpace = THREE.SRGBColorSpace;

    // Per-block-face UV offsets, precomputed for the mesher:
    // faceUV[id] = {top:[u,v], side:[u,v], bottom:[u,v]}
    this.faceUV = [];
    for (const block of BLOCKS) {
      if (!block || !block.tiles) continue;
      this.faceUV[block.id] = {
        top: this.tileUV(block.tiles.top),
        side: this.tileUV(block.tiles.side),
        bottom: this.tileUV(block.tiles.bottom),
      };
    }

    this._iconCache = new Map();
  }

  /** Lower-left UV corner of a named tile. */
  tileUV(name) {
    const i = this._slots.get(name);
    if (i === undefined) throw new Error(`Unknown tile: ${name}`);
    const col = i % ATLAS_TILES;
    const row = Math.floor(i / ATLAS_TILES);
    // Canvas rows go top-down but UV v goes bottom-up (flipY default).
    return [col * TILE_UV, 1 - (row + 1) * TILE_UV];
  }

  _tilePixelOrigin(name) {
    const i = this._slots.get(name);
    return [(i % ATLAS_TILES) * TILE_PX, Math.floor(i / ATLAS_TILES) * TILE_PX];
  }

  /**
   * 36x36 inventory icon canvas for a block (pseudo-isometric cube) or
   * item (flat tile). Cached; also feeds dropped-item sprites.
   */
  iconCanvasFor(id) {
    this._iconCanvasCache ??= new Map();
    if (this._iconCanvasCache.has(id)) return this._iconCanvasCache.get(id);
    const c = document.createElement('canvas');
    c.width = 36;
    c.height = 36;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    if (id >= 100) {
      // Non-block items: flat tile icons.
      const def = ITEMS[id];
      if (def?.icon) this._drawFlatIcon(ctx, def.icon);
    } else if (
      BLOCKS[id]?.render === 'cross' ||
      id === B.WATER || id === B.LAVA || id === B.TORCH
    ) {
      // Fluids, torch and cross-plants have no sensible cube form: draw their
      // side tile flat so the inventory icon reads correctly.
      this._drawFlatIcon(ctx, BLOCKS[id].tiles.side);
    } else {
      const block = BLOCKS[id];
      if (block?.tiles) this._drawIsoCube(ctx, block.tiles);
    }

    this._iconCanvasCache.set(id, c);
    return c;
  }

  /** Cached data-URL version for <img> tags in the UI. */
  iconFor(id) {
    if (this._iconCache.has(id)) return this._iconCache.get(id);
    const url = this.iconCanvasFor(id).toDataURL();
    this._iconCache.set(id, url);
    return url;
  }

  _drawFlatIcon(ctx, tile) {
    const [sx, sy] = this._tilePixelOrigin(tile);
    ctx.setTransform(2, 0, 0, 2, 2, 2);
    ctx.drawImage(this.canvas, sx, sy, TILE_PX, TILE_PX, 0, 0, 16, 16);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  _drawIsoCube(ctx, tiles) {
    const top = this._tilePixelOrigin(tiles.top);
    const side = this._tilePixelOrigin(tiles.side);
    const draw = (origin, a, b, c, d, e, f, darken) => {
      ctx.setTransform(a, b, c, d, e, f);
      ctx.drawImage(this.canvas, origin[0], origin[1], TILE_PX, TILE_PX, 0, 0, 16, 16);
      if (darken > 0) {
        ctx.fillStyle = `rgba(0,0,0,${darken})`;
        ctx.fillRect(0, 0, 16, 16);
      }
    };
    // Unit-square -> face transforms for a cube centered at x=18.
    const w = 0.875; // half-width 14px mapped over 16 texels
    draw(top, w, 0.4375, -w, 0.4375, 18, 4, 0); // top diamond
    draw(side, w, -0.4375, 0, 0.8125, 4, 18.25, 0.25); // left face
    draw(side, w, 0.4375, 0, 0.8125, 18, 11.25, 0.45); // right face
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  // ---------------------------------------------------------------------
  // Tile painting. Everything below is cosmetic pixel art.
  // ---------------------------------------------------------------------

  _drawAllTiles(ctx) {
    const rand = mulberry32(1337); // fixed seed: same art every run

    const px = (name, x, y, color) => {
      const [ox, oy] = this._tilePixelOrigin(name);
      ctx.fillStyle = color;
      ctx.fillRect(ox + x, oy + y, 1, 1);
    };
    const clearPx = (name, x, y) => {
      const [ox, oy] = this._tilePixelOrigin(name);
      ctx.clearRect(ox + x, oy + y, 1, 1);
    };
    const clearTile = (name) => {
      const [ox, oy] = this._tilePixelOrigin(name);
      ctx.clearRect(ox, oy, TILE_PX, TILE_PX);
    };
    /** Fill a tile with base RGB jittered per pixel by ±amp. */
    const speckle = (name, r, g, b, amp, alpha = 1) => {
      for (let y = 0; y < TILE_PX; y++) {
        for (let x = 0; x < TILE_PX; x++) {
          const v = (rand() - 0.5) * 2 * amp;
          px(name, x, y, rgba(r + v, g + v, b + v, alpha));
        }
      }
    };
    const rgba = (r, g, b, a = 1) =>
      `rgba(${clamp8(r)},${clamp8(g)},${clamp8(b)},${a})`;
    const clamp8 = (v) => Math.max(0, Math.min(255, Math.round(v)));

    // grass_top/grass_side lip/leaves/tall_grass are tinted at render time
    // (a per-vertex color multiplies the texture), so they're painted in
    // neutral grey-green tones — the biome tint supplies the actual green.
    speckle('grass_top', 150, 160, 150, 12);
    speckle('dirt', 124, 90, 58, 12);
    speckle('stone', 128, 128, 130, 10);
    speckle('sand', 218, 204, 138, 10);
    speckle('sandstone_top', 215, 200, 140, 5);

    // Grass side: dirt with a ragged grass lip (neutral grey-green for tint).
    speckle('grass_side', 124, 90, 58, 12);
    for (let x = 0; x < TILE_PX; x++) {
      const depth = 3 + Math.floor(rand() * 2.5);
      for (let y = 0; y < depth; y++) {
        const v = (rand() - 0.5) * 24;
        px('grass_side', x, y, rgba(150 + v, 160 + v, 150 + v));
      }
    }

    // Stone gets a few darker pores.
    for (let i = 0; i < 14; i++) {
      px('stone', Math.floor(rand() * 16), Math.floor(rand() * 16), rgba(100, 100, 102));
    }

    // Wood rings: concentric squares, alternating tones.
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
        const ring = Math.floor(d) % 2 === 0;
        const v = (rand() - 0.5) * 10;
        px('wood_top', x, y, ring ? rgba(168 + v, 132 + v, 80 + v) : rgba(132 + v, 100 + v, 58 + v));
      }
    }

    // Wood side: vertical bark streaks.
    for (let x = 0; x < TILE_PX; x++) {
      const streak = (rand() - 0.5) * 26;
      for (let y = 0; y < TILE_PX; y++) {
        const v = streak + (rand() - 0.5) * 12;
        px('wood_side', x, y, rgba(104 + v, 76 + v, 44 + v));
      }
    }

    // Leaves: neutral grey-green speckle (tinted) with transparent holes.
    speckle('leaves', 96, 120, 88, 16);
    for (let i = 0; i < 34; i++) {
      clearPx('leaves', Math.floor(rand() * 16), Math.floor(rand() * 16));
    }

    // Water: translucent blue with faint horizontal banding.
    for (let y = 0; y < TILE_PX; y++) {
      const band = Math.sin(y * 1.1) * 10;
      for (let x = 0; x < TILE_PX; x++) {
        const v = band + (rand() - 0.5) * 8;
        px('water', x, y, rgba(50 + v, 105 + v, 200 + v, 0.85));
      }
    }

    // Planks: horizontal boards with seams and staggered ends.
    speckle('planks', 172, 134, 80, 8);
    for (let y = 3; y < TILE_PX; y += 4) {
      for (let x = 0; x < TILE_PX; x++) px('planks', x, y, rgba(120, 90, 50));
    }
    for (let row = 0; row < 4; row++) {
      const seam = Math.floor(rand() * 16);
      for (let y = row * 4; y < row * 4 + 3; y++) px('planks', seam, y, rgba(130, 98, 56));
    }

    // Crafting table top: planks + dark frame + center work square.
    copyTile(ctx, this, 'planks', 'table_top');
    const frame = rgba(96, 70, 40);
    for (let i = 0; i < TILE_PX; i++) {
      px('table_top', i, 0, frame);
      px('table_top', i, 15, frame);
      px('table_top', 0, i, frame);
      px('table_top', 15, i, frame);
    }
    for (let y = 5; y <= 10; y++) {
      for (let x = 5; x <= 10; x++) {
        if (x === 5 || x === 10 || y === 5 || y === 10) px('table_top', x, y, rgba(150, 112, 64));
      }
    }

    // Crafting table side: planks + dark top band + "tool" pixels.
    copyTile(ctx, this, 'planks', 'table_side');
    for (let x = 0; x < TILE_PX; x++) {
      px('table_side', x, 0, frame);
      px('table_side', x, 1, frame);
    }
    px('table_side', 4, 5, rgba(70, 70, 74));
    px('table_side', 5, 6, rgba(70, 70, 74));
    px('table_side', 11, 5, rgba(70, 70, 74));
    px('table_side', 10, 6, rgba(70, 70, 74));

    // Stone bricks: 2x2 brick pattern with mortar.
    speckle('stone_bricks', 122, 122, 124, 8);
    const mortar = rgba(86, 86, 90);
    for (let x = 0; x < TILE_PX; x++) {
      px('stone_bricks', x, 0, mortar);
      px('stone_bricks', x, 7, mortar);
      px('stone_bricks', x, 8, mortar);
      px('stone_bricks', x, 15, mortar);
    }
    for (let y = 1; y < 7; y++) px('stone_bricks', 7, y, mortar);
    for (let y = 9; y < 15; y++) px('stone_bricks', 0, y, mortar);
    for (let y = 9; y < 15; y++) px('stone_bricks', 15, y, mortar);

    // Sandstone side: strata bands.
    speckle('sandstone_side', 215, 200, 140, 6);
    for (const y of [4, 9, 13]) {
      for (let x = 0; x < TILE_PX; x++) {
        px('sandstone_side', x, y, rgba(196 + (rand() - 0.5) * 10, 178, 118));
      }
    }

    // Bookshelf: plank frame, colorful book spines.
    copyTile(ctx, this, 'planks', 'bookshelf');
    const spineColors = [
      [168, 56, 50], [62, 110, 160], [86, 140, 70], [180, 150, 70], [120, 80, 140],
    ];
    for (const rowY of [2, 9]) {
      let x = 1;
      while (x < 15) {
        const w = 1 + Math.floor(rand() * 2);
        const col = spineColors[Math.floor(rand() * spineColors.length)];
        const h = 5 - Math.floor(rand() * 2);
        for (let bx = x; bx < Math.min(x + w, 15); bx++) {
          for (let y = rowY + (5 - h); y < rowY + 5; y++) {
            px('bookshelf', bx, y, rgba(col[0], col[1], col[2]));
          }
        }
        x += w;
      }
    }

    // Cobblestone: stone with rounded "pebble" cells.
    speckle('cobblestone', 116, 116, 118, 9);
    for (const [cx2, cy2, r2] of [[3, 3, 3], [10, 2, 3], [5, 9, 3], [12, 9, 3], [2, 13, 2], [9, 14, 2], [14, 14, 2]]) {
      for (let y = -r2; y <= r2; y++) {
        for (let x = -r2; x <= r2; x++) {
          if (x * x + y * y > r2 * r2) continue;
          const edge = x * x + y * y > (r2 - 1) * (r2 - 1);
          const X = cx2 + x, Y = cy2 + y;
          if (X < 0 || X > 15 || Y < 0 || Y > 15) continue;
          const vv = (rand() - 0.5) * 12;
          px('cobblestone', X, Y, edge ? rgba(86, 86, 90) : rgba(132 + vv, 132 + vv, 134 + vv));
        }
      }
    }

    // Ores: stone base with mineral flecks.
    const ore = (name, r, g, b) => {
      copyTile(ctx, this, 'stone', name);
      for (let i = 0; i < 7; i++) {
        const ox2 = 1 + Math.floor(rand() * 13);
        const oy2 = 1 + Math.floor(rand() * 13);
        px(name, ox2, oy2, rgba(r, g, b));
        px(name, ox2 + 1, oy2, rgba(r * 0.8, g * 0.8, b * 0.8));
        px(name, ox2, oy2 + 1, rgba(r * 0.8, g * 0.8, b * 0.8));
      }
    };
    ore('coal_ore', 38, 38, 42);
    ore('iron_ore', 222, 188, 158);
    ore('gold_ore', 250, 210, 90);
    ore('diamond_ore', 120, 225, 235);
    ore('redstone_ore', 220, 40, 40);
    ore('lapis_ore', 40, 70, 200);

    // Gravel: gray-brown pebbly speckle.
    speckle('gravel', 132, 124, 118, 22);

    // Glass: transparent with a frame and a couple of streaks.
    clearTile('glass');
    for (let i = 0; i < TILE_PX; i++) {
      px('glass', i, 0, rgba(220, 235, 240));
      px('glass', i, 15, rgba(220, 235, 240));
      px('glass', 0, i, rgba(220, 235, 240));
      px('glass', 15, i, rgba(220, 235, 240));
    }
    for (let i = 0; i < 5; i++) {
      px('glass', 3 + i, 8 - i, rgba(235, 245, 250, 0.85));
      px('glass', 9 + (i % 3), 12 - i, rgba(235, 245, 250, 0.7));
    }

    // Furnace: cobble body; the side gets a dark mouth.
    copyTile(ctx, this, 'cobblestone', 'furnace_top');
    copyTile(ctx, this, 'cobblestone', 'furnace_side');
    for (let y = 6; y <= 13; y++) {
      for (let x = 4; x <= 11; x++) {
        const glow = y >= 10 && x >= 6 && x <= 9;
        px('furnace_side', x, y, glow ? rgba(220, 120, 30) : rgba(28, 26, 30));
      }
    }

    // Torch: transparent tile, thin stick with a flame head (the mesher
    // builds a small post and maps the center strip of this tile).
    clearTile('torch');
    for (let y = 6; y <= 15; y++) {
      px('torch', 7, y, rgba(150, 112, 60));
      px('torch', 8, y, rgba(120, 88, 46));
    }
    for (let y = 2; y <= 5; y++) {
      for (let x = 6; x <= 9; x++) {
        const core = y >= 3 && y <= 4 && x >= 7 && x <= 8;
        px('torch', x, y, core ? rgba(255, 240, 160) : rgba(255, 170, 40));
      }
    }

    // -----------------------------------------------------------------
    // End-update block tiles.
    // -----------------------------------------------------------------

    // Snow: near-white speckle with a faint blue cast.
    speckle('snow', 236, 240, 248, 8);

    // Ice: pale cyan-blue with subtle cracks.
    speckle('ice', 150, 200, 235, 8, 0.92);
    for (let l = 0; l < 4; l++) {
      let x = Math.floor(rand() * 16), y = Math.floor(rand() * 16);
      for (let s = 0; s < 6; s++) {
        px('ice', x & 15, y & 15, rgba(120, 175, 215, 0.92));
        x += Math.floor(rand() * 3) - 1;
        y += rand() < 0.5 ? 1 : -1;
      }
    }
    // Packed ice: denser, bluer (opaque).
    speckle('packed_ice', 130, 180, 225, 7);

    // Cactus top: green flesh with a lighter center pith.
    speckle('cactus_top', 70, 130, 60, 10);
    for (let y = 5; y <= 10; y++) {
      for (let x = 5; x <= 10; x++) px('cactus_top', x, y, rgba(110, 165, 90));
    }
    // Cactus side: green with vertical ridges + tiny spines.
    speckle('cactus_side', 64, 120, 56, 8);
    for (const cx2 of [2, 7, 12]) {
      for (let y = 0; y < TILE_PX; y++) px('cactus_side', cx2, y, rgba(44, 92, 40));
    }
    for (let i = 0; i < 8; i++) {
      px('cactus_side', Math.floor(rand() * 16), Math.floor(rand() * 16), rgba(220, 225, 180));
    }

    // Birch top: pale wood rings.
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
        const ring = Math.floor(d) % 2 === 0;
        const v = (rand() - 0.5) * 8;
        px('birch_top', x, y, ring ? rgba(214 + v, 204 + v, 168 + v) : rgba(190 + v, 178 + v, 142 + v));
      }
    }
    // Birch side: white-ish bark with dark horizontal dashes.
    speckle('birch_side', 222, 220, 210, 6);
    for (const y of [3, 7, 11, 14]) {
      const len = 2 + Math.floor(rand() * 3);
      const sx = Math.floor(rand() * (16 - len));
      for (let x = sx; x < sx + len; x++) px('birch_side', x, y, rgba(48, 46, 42));
    }

    // Birch leaves: neutral grey-green speckle (tinted at render) with holes —
    // a touch lighter than oak so the canopy reads differently.
    speckle('birch_leaves', 112, 132, 100, 16);
    for (let i = 0; i < 30; i++) {
      clearPx('birch_leaves', Math.floor(rand() * 16), Math.floor(rand() * 16));
    }

    // Obsidian: very dark purple-black with faint purple speckle.
    speckle('obsidian', 22, 16, 32, 8);
    for (let i = 0; i < 10; i++) {
      px('obsidian', Math.floor(rand() * 16), Math.floor(rand() * 16), rgba(70, 50, 100));
    }

    // Bedrock: dark grey chaotic blocky speckle.
    speckle('bedrock', 70, 70, 74, 28);

    // Clay: light grey-blue smooth speckle.
    speckle('clay', 164, 172, 184, 6);

    // Bricks: red-brown bricks with grey mortar lines (offset rows).
    speckle('bricks', 156, 84, 64, 8);
    const brickMortar = rgba(150, 146, 140);
    for (const y of [0, 5, 10, 15]) {
      for (let x = 0; x < TILE_PX; x++) px('bricks', x, y, brickMortar);
    }
    // Vertical joints, offset every other row.
    for (let x = 4; x < TILE_PX; x += 8) for (let y = 1; y < 5; y++) px('bricks', x, y, brickMortar);
    for (let x = 0; x < TILE_PX; x += 8) for (let y = 6; y < 10; y++) px('bricks', x, y, brickMortar);
    for (let x = 4; x < TILE_PX; x += 8) for (let y = 11; y < 15; y++) px('bricks', x, y, brickMortar);

    // Pumpkin top: orange with a stem nub at the center.
    speckle('pumpkin_top', 206, 126, 32, 8);
    for (let y = 6; y <= 9; y++) {
      for (let x = 6; x <= 9; x++) px('pumpkin_top', x, y, rgba(120, 150, 60));
    }
    px('pumpkin_top', 7, 7, rgba(90, 120, 50));
    px('pumpkin_top', 8, 8, rgba(90, 120, 50));
    // Pumpkin side: orange with vertical ribs.
    speckle('pumpkin_side', 210, 128, 34, 8);
    for (const cx2 of [3, 8, 13]) {
      for (let y = 0; y < TILE_PX; y++) px('pumpkin_side', cx2, y, rgba(168, 96, 24));
    }
    // Jack o'lantern: pumpkin side + a glowing carved face.
    copyTile(ctx, this, 'pumpkin_side', 'jack_o_lantern');
    const glow = rgba(255, 220, 90);
    // eyes (triangular) + mouth
    px('jack_o_lantern', 4, 6, glow); px('jack_o_lantern', 5, 6, glow); px('jack_o_lantern', 5, 7, glow);
    px('jack_o_lantern', 11, 6, glow); px('jack_o_lantern', 10, 6, glow); px('jack_o_lantern', 10, 7, glow);
    for (let x = 4; x <= 11; x++) px('jack_o_lantern', x, 10, glow);
    px('jack_o_lantern', 5, 11, glow); px('jack_o_lantern', 8, 11, glow); px('jack_o_lantern', 10, 11, glow);

    // Melon top: green rind speckle.
    speckle('melon_top', 86, 134, 52, 10);
    // Melon side: green stripes over pink-red flesh.
    speckle('melon_side', 210, 80, 90, 10);
    for (const cx2 of [1, 5, 9, 13]) {
      for (let y = 0; y < TILE_PX; y++) px('melon_side', cx2, y, rgba(74, 122, 48));
    }
    for (let x = 0; x < TILE_PX; x++) { px('melon_side', x, 0, rgba(74, 122, 48)); px('melon_side', x, 15, rgba(74, 122, 48)); }

    // Glowstone: bright yellow-orange with lighter glowing cells.
    speckle('glowstone', 200, 158, 64, 14);
    for (const [cx2, cy2] of [[4, 4], [11, 4], [4, 11], [11, 11], [8, 8]]) {
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
        px('glowstone', cx2 + x, cy2 + y, rgba(255, 232, 150));
      }
    }

    // Lava: orange-red base with brighter yellow blobs and dark crust.
    for (let y = 0; y < TILE_PX; y++) {
      const band = Math.sin(y * 0.9) * 14;
      for (let x = 0; x < TILE_PX; x++) {
        const v = band + (rand() - 0.5) * 16;
        px('lava', x, y, rgba(210 + v, 80 + v, 20 + v));
      }
    }
    for (let i = 0; i < 6; i++) { // bright molten blobs
      const bx = 2 + Math.floor(rand() * 12), by = 2 + Math.floor(rand() * 12);
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
        if (x * x + y * y <= 2) px('lava', bx + x, by + y, rgba(255, 220, 90));
      }
    }
    for (let i = 0; i < 5; i++) { // dark crust patches
      px('lava', Math.floor(rand() * 16), Math.floor(rand() * 16), rgba(90, 36, 20));
    }

    // Sponge: yellow-tan with darker pores (holes).
    speckle('sponge', 206, 196, 96, 12);
    for (let i = 0; i < 18; i++) {
      px('sponge', Math.floor(rand() * 16), Math.floor(rand() * 16), rgba(140, 124, 52));
    }

    // Mossy cobblestone: cobble base with green moss patches.
    copyTile(ctx, this, 'cobblestone', 'mossy_cobble');
    for (let i = 0; i < 26; i++) {
      const x = Math.floor(rand() * 16), y = Math.floor(rand() * 16);
      const v = (rand() - 0.5) * 16;
      px('mossy_cobble', x, y, rgba(70 + v, 110 + v, 56 + v));
    }

    // Enchanting table top: dark obsidian-purple + a subtle pink rune square.
    speckle('enchant_top', 26, 20, 38, 6);
    for (let i = 5; i <= 10; i++) {
      px('enchant_top', i, 5, rgba(200, 120, 200));
      px('enchant_top', i, 10, rgba(200, 120, 200));
      px('enchant_top', 5, i, rgba(200, 120, 200));
      px('enchant_top', 10, i, rgba(200, 120, 200));
    }
    px('enchant_top', 8, 7, rgba(230, 160, 230));
    px('enchant_top', 7, 8, rgba(230, 160, 230));
    // Enchanting table side: dark with a book hint.
    speckle('enchant_side', 30, 24, 42, 6);
    for (let y = 4; y <= 9; y++) for (let x = 4; x <= 11; x++) px('enchant_side', x, y, rgba(120, 40, 44));
    for (let y = 4; y <= 9; y++) px('enchant_side', 7, y, rgba(60, 50, 40));
    for (let y = 4; y <= 9; y++) px('enchant_side', 8, y, rgba(230, 226, 210)); // pages

    // Bed top: red blanket with a white pillow strip at one end.
    speckle('bed_top', 178, 40, 44, 8);
    for (let y = 0; y <= 3; y++) for (let x = 1; x < 15; x++) px('bed_top', x, y, rgba(232, 232, 236));
    for (let i = 0; i < TILE_PX; i++) { // wood frame edge
      px('bed_top', 0, i, rgba(120, 88, 50));
      px('bed_top', 15, i, rgba(120, 88, 50));
    }
    // Bed side: red blanket over a wood frame.
    speckle('bed_side', 178, 40, 44, 6);
    for (let y = 10; y < TILE_PX; y++) for (let x = 0; x < TILE_PX; x++) px('bed_side', x, y, rgba(120, 88, 50));
    for (let x = 0; x < TILE_PX; x++) px('bed_side', x, 9, rgba(150, 32, 36));

    // Farmland: dark wet dirt with a tilled furrow pattern.
    speckle('farmland', 96, 64, 38, 8);
    for (const y of [3, 8, 13]) for (let x = 0; x < TILE_PX; x++) px('farmland', x, y, rgba(58, 38, 22));
    for (let i = 0; i < 6; i++) { // damp specks
      px('farmland', Math.floor(rand() * 16), Math.floor(rand() * 16), rgba(40, 28, 60));
    }

    // Metal blocks: solid metallic fill with a beveled frame.
    const metalBlock = (name, r, g, b) => {
      speckle(name, r, g, b, 6);
      for (let i = 0; i < TILE_PX; i++) {
        px(name, i, 0, rgba(r * 1.2, g * 1.2, b * 1.2)); // bright top edge
        px(name, 0, i, rgba(r * 1.2, g * 1.2, b * 1.2));
        px(name, i, 15, rgba(r * 0.6, g * 0.6, b * 0.6)); // dark bottom edge
        px(name, 15, i, rgba(r * 0.6, g * 0.6, b * 0.6));
      }
      // inner bevel highlight
      for (let i = 3; i < 13; i++) { px(name, i, 3, rgba(r * 1.1, g * 1.1, b * 1.1)); px(name, 3, i, rgba(r * 1.1, g * 1.1, b * 1.1)); }
    };
    metalBlock('gold_block', 250, 210, 90);
    metalBlock('diamond_block', 120, 225, 235);
    metalBlock('iron_block', 210, 210, 214);

    // Wool: plain near-white fuzzy speckle (tinted per color at render time).
    speckle('wool', 232, 232, 228, 10);

    // TNT: red sides with cream "TNT" band, sand-colored top/bottom caps.
    speckle('tnt_side', 178, 42, 36, 8);
    for (let y = 5; y <= 10; y++) for (let x = 0; x < TILE_PX; x++) px('tnt_side', x, y, rgba(226, 220, 196)); // cream band
    // Crude T N T letters in the band (dark red).
    const dRed = rgba(150, 30, 26);
    for (const x of [2, 3, 4]) px('tnt_side', x, 6, dRed); px('tnt_side', 3, 7, dRed); px('tnt_side', 3, 8, dRed); px('tnt_side', 3, 9, dRed); // T
    for (let y = 6; y <= 9; y++) { px('tnt_side', 6, y, dRed); px('tnt_side', 9, y, dRed); } px('tnt_side', 7, 7, dRed); px('tnt_side', 8, 8, dRed); // N
    for (const x of [11, 12, 13]) px('tnt_side', x, 6, dRed); px('tnt_side', 12, 7, dRed); px('tnt_side', 12, 8, dRed); px('tnt_side', 12, 9, dRed); // T
    speckle('tnt_top', 196, 182, 120, 8); // fuse/sand cap
    for (let i = 0; i < TILE_PX; i++) { px('tnt_top', i, 0, rgba(150, 36, 30)); px('tnt_top', i, 15, rgba(150, 36, 30)); px('tnt_top', 0, i, rgba(150, 36, 30)); px('tnt_top', 15, i, rgba(150, 36, 30)); }
    px('tnt_top', 8, 8, rgba(60, 50, 40)); px('tnt_top', 7, 7, rgba(60, 50, 40)); // fuse hole
    copyTile(ctx, this, 'tnt_top', 'tnt_bottom');

    // Chest: wood planks body with an iron latch on the front side.
    copyTile(ctx, this, 'planks', 'chest_side');
    for (let i = 0; i < TILE_PX; i++) { px('chest_side', i, 0, rgba(96, 70, 40)); px('chest_side', i, 7, rgba(96, 70, 40)); } // lid seam
    for (let y = 6; y <= 9; y++) for (let x = 7; x <= 8; x++) px('chest_side', x, y, rgba(70, 70, 74)); // latch plate
    px('chest_side', 7, 8, rgba(40, 40, 44)); px('chest_side', 8, 8, rgba(40, 40, 44)); // keyhole
    copyTile(ctx, this, 'planks', 'chest_top');
    for (let i = 0; i < TILE_PX; i++) { px('chest_top', i, 0, rgba(96, 70, 40)); px('chest_top', i, 15, rgba(96, 70, 40)); px('chest_top', 0, i, rgba(96, 70, 40)); px('chest_top', 15, i, rgba(96, 70, 40)); }
    for (let x = 7; x <= 8; x++) px('chest_top', x, 1, rgba(70, 70, 74)); // hinge

    // -----------------------------------------------------------------
    // Plants — transparent backgrounds; clear the tile then draw the shape.
    // -----------------------------------------------------------------

    // Poppy: green stem + red 4-petal flower.
    clearTile('poppy');
    for (let y = 8; y <= 14; y++) px('poppy', 8, y, rgba(60, 120, 50));
    px('poppy', 7, 11, rgba(70, 130, 56)); px('poppy', 9, 9, rgba(70, 130, 56)); // leaves
    for (let y = 3; y <= 6; y++) for (let x = 6; x <= 10; x++) px('poppy', x, y, rgba(200, 40, 40));
    px('poppy', 8, 4, rgba(60, 30, 10)); px('poppy', 8, 5, rgba(60, 30, 10)); // dark center

    // Dandelion: green stem + yellow flower.
    clearTile('dandelion');
    for (let y = 8; y <= 14; y++) px('dandelion', 8, y, rgba(60, 120, 50));
    px('dandelion', 7, 11, rgba(70, 130, 56)); px('dandelion', 9, 10, rgba(70, 130, 56));
    for (let y = 3; y <= 6; y++) for (let x = 6; x <= 10; x++) px('dandelion', x, y, rgba(240, 210, 50));
    px('dandelion', 7, 4, rgba(255, 235, 110)); px('dandelion', 9, 5, rgba(255, 235, 110));

    // Tall grass: a few neutral grey-green blades (tinted at render time).
    clearTile('tall_grass');
    for (const [bx, sway] of [[4, 1], [8, -1], [11, 1]]) {
      for (let y = 4; y <= 15; y++) {
        const x = bx + Math.round(Math.sin((15 - y) * 0.4) * sway);
        px('tall_grass', x, y, rgba(150 + (rand() - 0.5) * 20, 160, 140));
      }
    }

    // Oak sapling: small green-topped twig.
    clearTile('sapling');
    for (let y = 9; y <= 15; y++) px('sapling', 8, y, rgba(110, 80, 44));
    for (let y = 3; y <= 9; y++) for (let x = 5; x <= 11; x++) {
      if (Math.abs(x - 8) + Math.abs(y - 6) <= 4) px('sapling', x, y, rgba(70, 130, 56));
    }
    // Birch sapling: paler.
    clearTile('birch_sapling');
    for (let y = 9; y <= 15; y++) px('birch_sapling', 8, y, rgba(200, 196, 180));
    for (let y = 3; y <= 9; y++) for (let x = 5; x <= 11; x++) {
      if (Math.abs(x - 8) + Math.abs(y - 6) <= 4) px('birch_sapling', x, y, rgba(120, 170, 96));
    }

    // Dead bush: brown brittle twigs.
    clearTile('dead_bush');
    for (let y = 6; y <= 15; y++) px('dead_bush', 8, y, rgba(122, 84, 44));
    for (const [x0, y0, x1, y1] of [[8, 9, 5, 6], [8, 8, 11, 5], [8, 11, 4, 9], [8, 10, 12, 8]]) {
      const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
      for (let s = 0; s <= steps; s++) {
        const x = Math.round(x0 + (x1 - x0) * (s / steps));
        const y = Math.round(y0 + (y1 - y0) * (s / steps));
        px('dead_bush', x, y, rgba(110, 76, 40));
      }
    }

    // Wheat (mature): golden stalks with grain heads.
    clearTile('wheat_3');
    for (const bx of [3, 6, 9, 12]) {
      for (let y = 4; y <= 15; y++) px('wheat_3', bx, y, rgba(190, 160, 70));
      for (let y = 4; y <= 8; y++) { // grain heads
        px('wheat_3', bx - 1, y, rgba(225, 200, 90));
        px('wheat_3', bx + 1, y, rgba(225, 200, 90));
      }
    }

    // -----------------------------------------------------------------
    // Item icons. Transparent tiles with flat pixel art.
    // -----------------------------------------------------------------

    // Stick (item icon): transparent tile with a diagonal stick.
    clearTile('stick');
    for (let i = 0; i < 10; i++) {
      px('stick', 3 + i, 12 - i, rgba(140, 104, 60));
      px('stick', 4 + i, 12 - i, rgba(110, 80, 44));
    }

    // coal lump, iron ingot, porkchops, rotten flesh (existing art).
    const blob = (name, cx2, cy2, rx, ry, r, g, b, amp) => {
      clearTile(name);
      for (let y = 0; y < TILE_PX; y++) {
        for (let x = 0; x < TILE_PX; x++) {
          const dx2 = (x - cx2) / rx;
          const dy2 = (y - cy2) / ry;
          if (dx2 * dx2 + dy2 * dy2 <= 1) {
            const vv = (rand() - 0.5) * amp;
            px(name, x, y, rgba(r + vv, g + vv, b + vv));
          }
        }
      }
    };
    blob('coal', 8, 8, 5, 4.5, 40, 40, 44, 16);
    // Iron ingot: trapezoid bar.
    const ingot = (name, r, g, b) => {
      clearTile(name);
      for (let y = 6; y <= 11; y++) {
        const inset = Math.floor((11 - y) / 2);
        for (let x = 2 + inset; x <= 13 - inset; x++) {
          const vv = (rand() - 0.5) * 14;
          px(name, x, y, rgba(r + vv, g + vv, b + vv));
        }
        px(name, 2 + Math.floor((11 - y) / 2), y, rgba(r + 28, g + 28, b + 28));
      }
    };
    ingot('iron_ingot', 216, 216, 220);
    ingot('gold_ingot', 240, 200, 80);
    blob('porkchop', 8, 8, 5, 6, 235, 130, 140, 18);
    blob('cooked_porkchop', 8, 8, 5, 6, 178, 110, 60, 16);
    blob('rotten_flesh', 8, 8, 5.5, 5, 116, 124, 64, 24);
    // bone nub on both chops
    for (const chop of ['porkchop', 'cooked_porkchop']) {
      px(chop, 6, 13, rgba(240, 235, 225));
      px(chop, 7, 14, rgba(240, 235, 225));
    }

    // Diamond: cyan gem with facet highlights.
    clearTile('diamond');
    for (let y = 4; y <= 12; y++) {
      const half = 7 - Math.abs(y - 8);
      for (let x = 8 - half; x <= 8 + half; x++) px('diamond', x, y, rgba(120, 225, 235));
    }
    px('diamond', 6, 6, rgba(220, 250, 255)); px('diamond', 7, 7, rgba(220, 250, 255));
    px('diamond', 9, 9, rgba(70, 170, 185));

    // Redstone: red dust pile.
    blob('redstone', 8, 9, 5.5, 3.5, 200, 40, 40, 24);
    for (let i = 0; i < 8; i++) px('redstone', 3 + Math.floor(rand() * 10), 7 + Math.floor(rand() * 4), rgba(255, 90, 80));

    // Lapis: blue chunks.
    clearTile('lapis');
    for (const [cx2, cy2] of [[5, 6], [10, 5], [7, 10], [11, 11]]) {
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
        if (Math.abs(x) + Math.abs(y) <= 2) px('lapis', cx2 + x, cy2 + y, rgba(40 + (rand() - 0.5) * 30, 70, 200));
      }
    }

    // Clay ball: grey-blue ball.
    blob('clay_ball', 8, 9, 4.5, 4.5, 164, 172, 184, 14);

    // Brick (item): red rectangle.
    clearTile('brick');
    for (let y = 6; y <= 10; y++) for (let x = 3; x <= 12; x++) {
      const vv = (rand() - 0.5) * 16;
      px('brick', x, y, rgba(160 + vv, 86 + vv, 64 + vv));
    }

    // Flint: dark grey shard.
    clearTile('flint');
    for (const [x, y] of [[6, 6], [7, 6], [8, 7], [9, 7], [5, 8], [6, 8], [7, 8], [8, 9], [9, 9], [10, 8], [6, 10], [7, 10], [8, 10], [9, 11]]) {
      px('flint', x, y, rgba(64, 64, 70));
    }
    px('flint', 6, 6, rgba(110, 110, 118));

    // Gunpowder: grey-black powder pile.
    blob('gunpowder', 8, 9, 5.5, 3.5, 64, 62, 66, 20);
    for (let i = 0; i < 8; i++) px('gunpowder', 3 + Math.floor(rand() * 10), 7 + Math.floor(rand() * 4), rgba(30, 30, 34));

    // String: white wavy line.
    clearTile('string');
    for (let x = 2; x <= 13; x++) {
      const y = 8 + Math.round(Math.sin(x * 0.9) * 2);
      px('string', x, y, rgba(236, 236, 232));
      px('string', x, y + 1, rgba(200, 200, 196));
    }

    // Bone: white bone shape with knobby ends.
    clearTile('bone');
    for (let i = 0; i < 8; i++) px('bone', 4 + i, 11 - i, rgba(238, 236, 226));
    for (const [cx2, cy2] of [[4, 12], [3, 11], [5, 11], [11, 5], [12, 4], [10, 4]]) {
      px('bone', cx2, cy2, rgba(238, 236, 226));
    }

    // Feather: white/grey feather with a quill.
    clearTile('feather');
    for (let i = 0; i < 9; i++) px('feather', 5 + i, 12 - i, rgba(120, 120, 124)); // quill
    for (let i = 1; i < 8; i++) {
      px('feather', 5 + i, 11 - i, rgba(238, 240, 244));
      px('feather', 4 + i, 12 - i, rgba(238, 240, 244));
      px('feather', 6 + i, 12 - i, rgba(210, 212, 216));
    }

    // Leather: brown hide square.
    clearTile('leather');
    for (let y = 3; y <= 12; y++) for (let x = 3; x <= 12; x++) {
      const vv = (rand() - 0.5) * 18;
      px('leather', x, y, rgba(150 + vv, 100 + vv, 60 + vv));
    }

    // Egg: white-tan oval.
    blob('egg', 8, 9, 4, 5, 236, 226, 200, 12);

    // Wheat (item): golden bundle.
    clearTile('wheat_item');
    for (const bx of [5, 8, 11]) {
      for (let y = 3; y <= 14; y++) px('wheat_item', bx, y, rgba(200, 168, 72));
      for (let y = 3; y <= 7; y++) { px('wheat_item', bx - 1, y, rgba(228, 200, 96)); px('wheat_item', bx + 1, y, rgba(228, 200, 96)); }
    }

    // Seeds: a few small brown/green seeds.
    clearTile('seeds');
    for (const [x, y, g] of [[5, 7, true], [9, 6, false], [7, 10, true], [11, 9, false], [8, 8, true]]) {
      px('seeds', x, y, g ? rgba(120, 160, 70) : rgba(150, 120, 70));
      px('seeds', x + 1, y, g ? rgba(90, 130, 56) : rgba(120, 96, 56));
    }

    // Spider eye: red eye with a dark pupil.
    blob('spider_eye', 8, 8, 4.5, 4, 190, 40, 40, 16);
    for (let y = 7; y <= 9; y++) for (let x = 7; x <= 9; x++) px('spider_eye', x, y, rgba(40, 10, 10));
    px('spider_eye', 7, 7, rgba(255, 160, 150));

    // Ender pearl: teal-green orb with a glow.
    blob('ender_pearl', 8, 8, 5, 5, 30, 120, 110, 12);
    px('ender_pearl', 6, 6, rgba(160, 240, 220));
    px('ender_pearl', 7, 6, rgba(120, 220, 200));
    px('ender_pearl', 10, 10, rgba(20, 80, 74));

    // Slimeball: green translucent-looking blob.
    blob('slimeball', 8, 9, 5, 4.5, 120, 200, 110, 16);
    px('slimeball', 6, 7, rgba(190, 240, 180));
    px('slimeball', 7, 7, rgba(170, 230, 160));

    // Bone meal: white powder pile.
    blob('bone_meal', 8, 9, 5.5, 3.5, 236, 236, 230, 14);
    for (let i = 0; i < 6; i++) px('bone_meal', 4 + Math.floor(rand() * 8), 7 + Math.floor(rand() * 4), rgba(250, 250, 248));

    // Ink sac: dark blob.
    blob('ink_sac', 8, 9, 4.5, 4.5, 28, 28, 36, 10);
    px('ink_sac', 6, 7, rgba(70, 70, 84));

    // Apple: red body with a green leaf + brown stem.
    blob('apple', 8, 9, 4.5, 4.5, 200, 40, 40, 14);
    px('apple', 8, 3, rgba(110, 80, 44)); px('apple', 8, 4, rgba(110, 80, 44)); // stem
    px('apple', 10, 4, rgba(70, 150, 60)); px('apple', 11, 4, rgba(70, 150, 60)); // leaf
    px('apple', 6, 6, rgba(255, 130, 120)); // shine

    // Bread: golden-brown loaf.
    clearTile('bread');
    for (let y = 5; y <= 11; y++) {
      const half = 6 - Math.abs(y - 8);
      for (let x = 8 - half; x <= 8 + half; x++) {
        const vv = (rand() - 0.5) * 16;
        px('bread', x, y, rgba(192 + vv, 140 + vv, 70 + vv));
      }
    }
    for (let i = 0; i < 4; i++) px('bread', 5 + i * 2, 6 + (i % 2), rgba(150, 100, 50)); // score marks

    // Raw / cooked beef, chicken, mutton (meat blobs).
    blob('beef', 8, 8, 5, 5.5, 200, 70, 80, 18);
    blob('cooked_beef', 8, 8, 5, 5.5, 150, 92, 54, 16);
    blob('chicken_raw', 8, 8, 5, 5, 232, 170, 170, 16);
    blob('chicken_cooked', 8, 8, 5, 5, 196, 150, 90, 16);
    blob('mutton_raw', 8, 8, 5, 5, 224, 120, 130, 18);
    blob('mutton_cooked', 8, 8, 5, 5, 162, 102, 66, 16);
    for (const meat of ['beef', 'cooked_beef', 'mutton_raw', 'mutton_cooked']) {
      px(meat, 6, 13, rgba(240, 235, 225)); // bone fleck
      px(meat, 7, 14, rgba(240, 235, 225));
    }

    // Melon slice: green rind + red triangular flesh + seeds.
    clearTile('melon_slice');
    for (let y = 3; y <= 13; y++) {
      const half = Math.floor((y - 2) * 0.6);
      for (let x = 8 - half; x <= 8 + half; x++) px('melon_slice', x, y, rgba(210, 70, 80));
    }
    for (let y = 3; y <= 13; y++) { // rind on the wide bottom edge
      const half = Math.floor((y - 2) * 0.6);
      px('melon_slice', 8 - half, y, rgba(74, 122, 48));
      px('melon_slice', 8 + half, y, rgba(74, 122, 48));
    }
    px('melon_slice', 7, 7, rgba(40, 30, 20)); px('melon_slice', 9, 10, rgba(40, 30, 20)); // seeds

    // Golden apple: gold apple with a glow.
    blob('golden_apple', 8, 9, 4.5, 4.5, 240, 200, 80, 12);
    px('golden_apple', 8, 3, rgba(120, 90, 40)); px('golden_apple', 8, 4, rgba(120, 90, 40));
    px('golden_apple', 10, 4, rgba(120, 200, 100)); px('golden_apple', 11, 4, rgba(120, 200, 100));
    px('golden_apple', 6, 6, rgba(255, 245, 180)); px('golden_apple', 7, 6, rgba(255, 240, 160)); // glow

    // Bed item: red blanket + wood frame icon.
    clearTile('bed_item');
    for (let y = 6; y <= 11; y++) for (let x = 2; x <= 13; x++) px('bed_item', x, y, rgba(178, 40, 44));
    for (let y = 6; y <= 8; y++) for (let x = 2; x <= 5; x++) px('bed_item', x, y, rgba(232, 232, 236)); // pillow
    for (let x = 2; x <= 13; x++) px('bed_item', x, 12, rgba(120, 88, 50)); // frame base
    px('bed_item', 2, 13, rgba(120, 88, 50)); px('bed_item', 13, 13, rgba(120, 88, 50)); // legs

    // Buckets: grey trapezoid pail, optionally filled.
    const bucket = (name, fill) => {
      clearTile(name);
      for (let y = 5; y <= 13; y++) {
        const inset = Math.floor((13 - y) / 4);
        for (let x = 3 + inset; x <= 12 - inset; x++) {
          const edge = x === 3 + inset || x === 12 - inset || y === 13;
          if (!edge && fill && y >= 6) px(name, x, y, fill);
          else px(name, x, y, rgba(150, 152, 158));
        }
      }
      for (let x = 3; x <= 12; x++) px(name, x, 4, rgba(180, 182, 188)); // rim
    };
    bucket('bucket', null);
    bucket('water_bucket', rgba(50, 110, 210));
    bucket('lava_bucket', rgba(230, 110, 30));
    bucket('milk_bucket', rgba(240, 240, 236));

    // Arrow: shaft + flint head + feather fletching.
    clearTile('arrow');
    for (let i = 0; i < 11; i++) px('arrow', 3 + i, 12 - i, rgba(140, 104, 60)); // shaft
    // head (flint) at top-right
    px('arrow', 13, 2, rgba(90, 90, 96)); px('arrow', 12, 2, rgba(90, 90, 96));
    px('arrow', 13, 3, rgba(90, 90, 96)); px('arrow', 11, 3, rgba(110, 110, 116));
    // fletching at bottom-left
    px('arrow', 3, 12, rgba(232, 232, 232)); px('arrow', 2, 13, rgba(232, 232, 232));
    px('arrow', 4, 11, rgba(200, 200, 200)); px('arrow', 3, 13, rgba(200, 200, 200));

    // -----------------------------------------------------------------
    // Tool icons: diagonal stick handle + a head per type, by material.
    // -----------------------------------------------------------------
    const MAT_COLORS = {
      wood: [154, 113, 66],
      stone: [138, 138, 138],
      iron: [222, 222, 226],
      gold: [250, 210, 90],
      diamond: [120, 225, 235],
    };
    for (const mat of ['wood', 'stone', 'iron', 'gold', 'diamond']) {
      const [hr, hg, hb] = MAT_COLORS[mat];
      const head = (name, x, y) => px(name, x, y, rgba(hr, hg, hb));
      const headDark = (name, x, y) => px(name, x, y, rgba(hr * 0.75, hg * 0.75, hb * 0.75));
      const handle = (name) => {
        clearTile(name);
        for (let i = 0; i < 9; i++) {
          px(name, 3 + i, 13 - i, rgba(140, 104, 60));
          px(name, 4 + i, 13 - i, rgba(110, 80, 44));
        }
      };

      const pick = `tool_pickaxe_${mat}`;
      handle(pick);
      for (let i = 0; i < 9; i++) head(pick, 3 + i, 3 + Math.floor(Math.abs(i - 4) * Math.abs(i - 4) / 5));
      for (let i = 1; i < 8; i++) headDark(pick, 3 + i, 4 + Math.floor(Math.abs(i - 4) * Math.abs(i - 4) / 5));

      const axe = `tool_axe_${mat}`;
      handle(axe);
      for (let y = 2; y <= 7; y++) {
        for (let x = 6; x <= 11; x++) {
          if (x + y <= 15 && x + y >= 10) (y < 4 ? head : headDark)(axe, x, y);
        }
      }

      const shovel = `tool_shovel_${mat}`;
      handle(shovel);
      for (let y = 2; y <= 5; y++) {
        for (let x = 10; x <= 13; x++) (y < 4 ? head : headDark)(shovel, x, y);
      }

      const sword = `tool_sword_${mat}`;
      clearTile(sword);
      for (let i = 0; i < 9; i++) {
        head(sword, 5 + i, 10 - i);
        headDark(sword, 6 + i, 10 - i);
      }
      // guard + grip
      px(sword, 4, 10, rgba(90, 70, 40));
      px(sword, 6, 12, rgba(90, 70, 40));
      px(sword, 3, 13, rgba(140, 104, 60));
      px(sword, 4, 14, rgba(110, 80, 44));
    }

    // Hoes (wood/stone/iron): handle + L-shaped head.
    for (const mat of ['wood', 'stone', 'iron']) {
      const [hr, hg, hb] = MAT_COLORS[mat];
      const name = `tool_hoe_${mat}`;
      clearTile(name);
      for (let i = 0; i < 9; i++) {
        px(name, 3 + i, 13 - i, rgba(140, 104, 60));
        px(name, 4 + i, 13 - i, rgba(110, 80, 44));
      }
      // L-shaped head at the top: two pixels right, then down.
      px(name, 10, 3, rgba(hr, hg, hb));
      px(name, 11, 3, rgba(hr, hg, hb));
      px(name, 12, 3, rgba(hr, hg, hb));
      px(name, 12, 4, rgba(hr * 0.75, hg * 0.75, hb * 0.75));
      px(name, 11, 4, rgba(hr * 0.75, hg * 0.75, hb * 0.75));
    }

    // Shears: two crossed grey blades.
    clearTile('shears');
    for (let i = 0; i < 8; i++) { px('shears', 4 + i, 4 + i, rgba(180, 182, 188)); px('shears', 4 + i, 11 - i, rgba(150, 152, 158)); }
    px('shears', 4, 4, rgba(70, 70, 76)); px('shears', 4, 11, rgba(70, 70, 76)); // pivot rings

    // Flint and steel: grey steel C + dark flint.
    clearTile('flint_and_steel');
    for (let y = 4; y <= 11; y++) px('flint_and_steel', 5, y, rgba(170, 172, 178)); // steel back
    for (let x = 5; x <= 8; x++) { px('flint_and_steel', x, 4, rgba(170, 172, 178)); px('flint_and_steel', x, 11, rgba(170, 172, 178)); }
    for (const [x, y] of [[10, 6], [11, 6], [10, 7], [11, 8], [12, 7]]) px('flint_and_steel', x, y, rgba(60, 60, 66)); // flint

    // Bow: curved wooden arc + string.
    clearTile('bow');
    for (let y = 2; y <= 13; y++) {
      const x = 4 + Math.round(Math.sin(((y - 2) / 11) * Math.PI) * 5);
      px('bow', x, y, rgba(140, 104, 60));
      px('bow', x - 1, y, rgba(110, 80, 44));
    }
    for (let y = 2; y <= 13; y++) px('bow', 4, y, rgba(230, 230, 226)); // string

    // -----------------------------------------------------------------
    // Armor icons: simple silhouettes per piece, tinted by material.
    // -----------------------------------------------------------------
    const ARMOR_COLORS = {
      leather: [150, 100, 60],
      iron: [200, 200, 205],
      diamond: [120, 225, 235],
      gold: [250, 210, 90],
    };
    for (const mat of ['leather', 'iron', 'diamond', 'gold']) {
      const [ar, ag, ab] = ARMOR_COLORS[mat];
      const a = (name, x, y) => px(name, x, y, rgba(ar, ag, ab));
      const aDark = (name, x, y) => px(name, x, y, rgba(ar * 0.7, ag * 0.7, ab * 0.7));

      // Helmet: dome with a face gap.
      const helm = `armor_${mat}_helmet`;
      clearTile(helm);
      for (let y = 4; y <= 11; y++) for (let x = 4; x <= 11; x++) {
        if (Math.abs(x - 7.5) + Math.abs(y - 6) <= 5) a(helm, x, y);
      }
      for (let y = 9; y <= 11; y++) for (let x = 6; x <= 9; x++) clearPx(helm, x, y); // face gap
      for (let x = 5; x <= 10; x++) aDark(helm, x, 4);

      // Chest: torso + shoulders.
      const chest = `armor_${mat}_chest`;
      clearTile(chest);
      for (let x = 3; x <= 12; x++) { a(chest, x, 4); a(chest, x, 5); } // shoulders
      for (let y = 5; y <= 13; y++) for (let x = 5; x <= 10; x++) a(chest, x, y); // torso
      for (let y = 6; y <= 12; y++) { aDark(chest, 5, y); aDark(chest, 10, y); }

      // Legs: two leg columns.
      const legs = `armor_${mat}_legs`;
      clearTile(legs);
      for (let x = 4; x <= 11; x++) { a(legs, x, 3); a(legs, x, 4); } // belt
      for (let y = 4; y <= 14; y++) {
        for (let x = 4; x <= 6; x++) a(legs, x, y);
        for (let x = 9; x <= 11; x++) a(legs, x, y);
      }

      // Boots: two small boots.
      const boots = `armor_${mat}_boots`;
      clearTile(boots);
      for (let y = 7; y <= 12; y++) {
        for (let x = 3; x <= 6; x++) a(boots, x, y);
        for (let x = 9; x <= 12; x++) a(boots, x, y);
      }
      for (let x = 3; x <= 7; x++) { a(boots, x, 12); aDark(boots, x, 12); } // toe shadow
      for (let x = 9; x <= 13; x++) { a(boots, x, 12); aDark(boots, x, 12); }
    }

    // -----------------------------------------------------------------
    // Crack stages: transparent tiles with growing black fractures.
    // -----------------------------------------------------------------
    for (let stage = 0; stage < 4; stage++) {
      const name = `crack_${stage}`;
      clearTile(name);
      const lines = 2 + stage * 2;
      for (let l = 0; l < lines; l++) {
        let x = Math.floor(rand() * 16);
        let y = Math.floor(rand() * 16);
        const steps = 4 + stage * 3;
        for (let s2 = 0; s2 < steps; s2++) {
          px(name, x & 15, y & 15, 'rgba(10,10,10,0.65)');
          x += Math.floor(rand() * 3) - 1;
          y += rand() < 0.6 ? 1 : Math.floor(rand() * 3) - 1;
        }
      }
    }
  }

  /**
   * CanvasTexture for a crack stage (0-3), used by the block-breaking
   * overlay cube. Cached.
   */
  crackTexture(stage) {
    this._crackCache ??= new Map();
    if (this._crackCache.has(stage)) return this._crackCache.get(stage);
    const c = document.createElement('canvas');
    c.width = TILE_PX;
    c.height = TILE_PX;
    const [ox, oy] = this._tilePixelOrigin(`crack_${stage}`);
    c.getContext('2d').drawImage(this.canvas, ox, oy, TILE_PX, TILE_PX, 0, 0, TILE_PX, TILE_PX);
    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    this._crackCache.set(stage, tex);
    return tex;
  }
}

/** Copy an already-drawn tile onto another slot (base for variants). */
function copyTile(ctx, atlas, from, to) {
  const [fx, fy] = atlas._tilePixelOrigin(from);
  const [tx, ty] = atlas._tilePixelOrigin(to);
  ctx.drawImage(atlas.canvas, fx, fy, TILE_PX, TILE_PX, tx, ty, TILE_PX, TILE_PX);
}
