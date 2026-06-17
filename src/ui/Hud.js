import { CONFIG } from '../config.js';
import { displayName, itemDef } from '../world/Block.js';
import { describeEnchants } from '../items/Enchanting.js';

/**
 * Always-on-screen HUD: crosshair, hotbar, and (survival only) hearts,
 * hunger and air rows plus the damage vignette. The hotbar renders from
 * the shared Inventory (slots 0-8) on every inventory change.
 */
export class Hud {
  constructor(inventory, atlas) {
    this.inventory = inventory;
    this.atlas = atlas;
    this._root = document.querySelector('#hud');
    this._hotbar = document.querySelector('#hotbar');
    this._label = document.querySelector('#hotbar-label');
    this._health = document.querySelector('#health-bar');
    this._hunger = document.querySelector('#hunger-bar');
    this._air = document.querySelector('#air-bar');
    this._armor = document.querySelector('#armor-bar');
    this._xpBar = document.querySelector('#xp-fill');
    this._xpLevel = document.querySelector('#xp-level');
    this._fire = document.querySelector('#fire-overlay');
    this._flash = document.querySelector('#damage-flash');
    this._labelTimer = null;
    this._flashTimer = null;

    this._slots = [];
    for (let i = 0; i < 9; i++) {
      const slot = document.createElement('div');
      slot.className = 'slot';
      this._hotbar.appendChild(slot);
      this._slots.push(slot);
    }

    this._lastStats = '';

    inventory.onChange(() => this.render());
    this.render();
  }

  setPlaying(playing) {
    this._root.classList.toggle('playing', playing);
  }

  /** Toggles the survival stat rows (hidden entirely in creative). */
  setSurvival(survival) {
    this._root.classList.toggle('survival', survival);
  }

  render() {
    for (let i = 0; i < 9; i++) {
      renderSlot(this._slots[i], this.inventory.get(i), this.atlas);
      this._slots[i].classList.toggle('selected', i === this.inventory.hotbarIndex);
    }
    // Flash the name only when the SELECTION changes — render() also runs
    // for unrelated inventory changes (drops while mining, panel clicks),
    // which shouldn't keep re-lighting the label.
    const sel = this.inventory.selected();
    const selId = sel ? sel.id : null;
    if (selId !== this._lastSelId || this.inventory.hotbarIndex !== this._lastIndex) {
      this._lastSelId = selId;
      this._lastIndex = this.inventory.hotbarIndex;
      this._showLabel();
    }
  }

  /** Survival stat rows. Cheap string-keyed dirty check. */
  updateStats(player) {
    const S = CONFIG.survival;
    const key = `${player.health}|${player.hunger}|${Math.ceil(player.air)}|${player.armorPoints}|${player.level}|${player.xpProgress.toFixed(2)}|${player.onFire}`;
    if (key === this._lastStats) return;
    this._lastStats = key;

    this._health.innerHTML = pictographRow('♥', player.health, S.maxHealth);
    this._hunger.innerHTML = pictographRow('🍗', player.hunger, S.maxHunger);
    // Armor: only shown when wearing something.
    if (this._armor) {
      this._armor.innerHTML = player.armorPoints > 0
        ? pictographRow('🛡', Math.min(20, player.armorPoints * 2), 20)
        : '';
    }
    // Air: only visible while holding breath.
    const bubbles = Math.ceil((player.air / S.maxAirSec) * 10);
    this._air.innerHTML =
      player.air < S.maxAirSec - 0.01 ? pictographRow('●', bubbles * 2, 20) : '';

    // Experience bar + level.
    if (this._xpBar) this._xpBar.style.width = `${Math.round(player.xpProgress * 100)}%`;
    if (this._xpLevel) this._xpLevel.textContent = player.level > 0 ? String(player.level) : '';

    // Fire overlay.
    if (this._fire) this._fire.classList.toggle('active', player.onFire);
  }

  /** Red vignette pulse on damage. */
  damageFlash() {
    this._flash.classList.add('active');
    clearTimeout(this._flashTimer);
    this._flashTimer = setTimeout(() => this._flash.classList.remove('active'), 120);
  }

  /** Flash the selected item's name above the hotbar. */
  _showLabel() {
    const s = this.inventory.selected();
    this._label.textContent = s ? displayName(s.id) : '';
    this._label.classList.add('visible');
    clearTimeout(this._labelTimer);
    this._labelTimer = setTimeout(() => this._label.classList.remove('visible'), 1500);
  }
}

/** 10 icons representing `value` out of `max` (2 points per icon). */
function pictographRow(glyph, value, max) {
  let html = '';
  for (let i = 0; i < max / 2; i++) {
    const pts = value - i * 2;
    const cls = pts >= 2 ? '' : pts >= 1 ? 'half' : 'empty';
    html += `<span class="${cls}">${glyph}</span>`;
  }
  return html;
}

/** Shared slot renderer (hotbar + inventory panel use the same look). */
export function renderSlot(el, stack, atlas) {
  el.innerHTML = '';
  if (!stack) {
    el.title = '';
    return;
  }
  const toolDef = itemDef(stack.id)?.tool;
  const enchStr = stack.ench ? ` — ${describeEnchants(stack.ench)}` : '';
  el.title =
    displayName(stack.id) +
    (toolDef && stack.dur !== undefined ? ` (${stack.dur}/${toolDef.durability})` : '') +
    enchStr;
  const img = document.createElement('img');
  img.src = atlas.iconFor(stack.id);
  img.alt = displayName(stack.id);
  img.draggable = false;
  el.appendChild(img);
  el.classList.toggle('enchanted', !!stack.ench);
  if (stack.count > 1) {
    const count = document.createElement('span');
    count.className = 'count';
    count.textContent = stack.count;
    el.appendChild(count);
  }
  // Durability bar for tools.
  const tool = itemDef(stack.id)?.tool;
  if (tool && stack.dur !== undefined && stack.dur < tool.durability) {
    const bar = document.createElement('div');
    bar.className = 'dur-bar';
    const fill = document.createElement('div');
    const frac = stack.dur / tool.durability;
    fill.style.width = `${Math.round(frac * 100)}%`;
    fill.style.background = frac > 0.5 ? '#6ee050' : frac > 0.2 ? '#e0c040' : '#e05040';
    bar.appendChild(fill);
    el.appendChild(bar);
  }
}
