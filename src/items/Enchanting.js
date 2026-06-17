/**
 * Enchanting logic & data: classify enchantable items, roll enchantments at
 * an enchanting table, and derive the gameplay bonuses the rest of the engine
 * reads (break speed, attack damage, durability skip, armor, drops).
 *
 * Pure data + functions, no THREE and no DOM — the table UI is wired
 * separately. A stack is {id, count, dur?, ench?}; `ench` is the object we
 * add here, e.g. { efficiency: 2, unbreaking: 1 }.
 */

import { ITEMS } from '../world/Block.js';

/**
 * Every enchantment we support.
 * - max: highest level
 * - applies: which item types accept it ('tool'|'sword'|'armor'|'both';
 *   'both' = tools and armor)
 * - label: display name
 */
export const ENCHANTMENTS = {
  efficiency: { max: 5, applies: 'tool', label: 'Efficiency' },
  unbreaking: { max: 3, applies: 'both', label: 'Unbreaking' },
  sharpness: { max: 5, applies: 'sword', label: 'Sharpness' },
  protection: { max: 4, applies: 'armor', label: 'Protection' },
  fortune: { max: 3, applies: 'tool', label: 'Fortune' },
};

/**
 * Classify a stack's item id into an enchantable category.
 * Returns 'tool' | 'sword' | 'armor' | null. A sword is a tool whose
 * tool.type is 'sword'; pickaxe/axe/shovel/hoe/shears are 'tool'. Bow,
 * flint & steel and buckets are not enchantable here (→ null).
 */
export function enchantableType(stackId) {
  const def = ITEMS[stackId];
  if (!def) return null;
  if (def.armor) return 'armor';
  if (def.tool) {
    const t = def.tool.type;
    if (t === 'sword') return 'sword';
    if (t === 'pickaxe' || t === 'axe' || t === 'shovel' || t === 'hoe' || t === 'shears') {
      return 'tool';
    }
  }
  return null;
}

/** Does an enchant's `applies` rule accept the given item category? */
function accepts(applies, type) {
  if (applies === 'both') return type === 'tool' || type === 'sword' || type === 'armor';
  if (applies === 'tool') return type === 'tool' || type === 'sword';
  return applies === type;
}

/** Enchantment keys compatible with this item category. */
function poolFor(type) {
  return Object.keys(ENCHANTMENTS).filter((name) => accepts(ENCHANTMENTS[name].applies, type));
}

/**
 * Roll an ench object for a stack at the chosen slot tier (1..3, like the
 * three slots of an MC table). Picks 1..3 compatible enchantments and scales
 * their levels with the tier, clamped to each enchant's max. Returns null if
 * the item can't be enchanted. Uses Math.random — results vary per call.
 */
export function rollEnchantments(stackId, tier) {
  const type = enchantableType(stackId);
  if (!type) return null;
  const t = Math.max(1, Math.min(3, tier | 0));

  const pool = poolFor(type);
  if (pool.length === 0) return null;

  // More slots → more (and stronger) enchants. Higher tiers favor 2-3.
  const wanted = Math.min(pool.length, 1 + Math.floor(Math.random() * (t + 1)));

  // Shuffle the pool, take `wanted` of them.
  const picks = pool.slice();
  for (let i = picks.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [picks[i], picks[j]] = [picks[j], picks[i]];
  }

  const ench = {};
  for (let i = 0; i < wanted; i++) {
    const name = picks[i];
    const max = ENCHANTMENTS[name].max;
    // Base level near the tier, with a little jitter, clamped to [1, max].
    const level = Math.max(1, Math.min(max, t + Math.floor(Math.random() * 2) - (i > 0 ? 1 : 0)));
    ench[name] = level;
  }
  return ench;
}

/** Levels required for a table slot tier (1→1, 2→2, 3→3). */
export function xpCostFor(tier) {
  return Math.max(1, Math.min(3, tier | 0));
}

/** Lapis required for a table slot tier (1→1, 2→2, 3→3). */
export function lapisCostFor(tier) {
  return Math.max(1, Math.min(3, tier | 0));
}

/**
 * Derive the flat bonus levels from a stack's `ench` so the engine can read
 * them by name (0 when absent). breakTime() reads efficiency, attackDamage()
 * reads sharpness, armor uses protection, drops use fortune, and unbreaking
 * gates probabilistic durability skips.
 */
export function applyEnchantStats(stack) {
  const ench = (stack && stack.ench) || {};
  return {
    efficiency: ench.efficiency || 0,
    unbreaking: ench.unbreaking || 0,
    sharpness: ench.sharpness || 0,
    protection: ench.protection || 0,
    fortune: ench.fortune || 0,
  };
}

/**
 * Roll whether a single durability hit should be SKIPPED this time. With
 * Unbreaking `level`, an item dodges damage with probability level/(level+1).
 */
export function unbreakingSkip(level) {
  if (!level || level <= 0) return false;
  return Math.random() < level / (level + 1);
}

/** Roman numeral for a small positive integer (1..15 range we use). */
export function romanNumeral(n) {
  const table = [
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let out = '';
  let v = n | 0;
  if (v <= 0) return '' + v;
  for (const [value, sym] of table) {
    while (v >= value) {
      out += sym;
      v -= value;
    }
  }
  return out;
}

/**
 * Human-readable enchant list for tooltips, e.g.
 * 'Efficiency III, Unbreaking II'. Empty string if there are none.
 */
export function describeEnchants(ench) {
  if (!ench) return '';
  const parts = [];
  for (const name of Object.keys(ENCHANTMENTS)) {
    const level = ench[name];
    if (!level || level <= 0) continue;
    const label = ENCHANTMENTS[name].label;
    parts.push(level > 1 ? `${label} ${romanNumeral(level)}` : label);
  }
  return parts.join(', ');
}
