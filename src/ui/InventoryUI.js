import { maxStackFor, creativePalette, itemDef, displayName, armorOf, SMELTING, fuelSeconds, ITEM } from '../world/Block.js';
import { matchRecipes } from '../items/Crafting.js';
import { furnaceIsLit, SMELT_SECONDS } from '../items/Furnace.js';
import { enchantableType, rollEnchantments, xpCostFor, lapisCostFor } from '../items/Enchanting.js';
import { renderSlot } from './Hud.js';

const ARMOR_SLOTS = ['helmet', 'chest', 'legs', 'boots'];

/**
 * The inventory screen: crafting grid (2x2 from `E`, 3x3 from a crafting
 * table) + result slot, 27 main slots, and the 9 hotbar slots mirrored.
 *
 * Click semantics follow Minecraft:
 *   left click   pick up / put down / swap / merge a whole stack
 *   right click  pick up half / put down one
 *   shift click  quick-move between hotbar and main (or craft the result
 *                straight into the inventory)
 * The held stack follows the cursor. On close, held + crafting-grid items
 * return to the inventory.
 */
export class InventoryUI {
  constructor(inventory, atlas, audio) {
    this.inventory = inventory;
    this.atlas = atlas;
    this.audio = audio;
    this.isOpen = false;
    /** '2x2' | '3x3' | 'furnace' | 'creative' */
    this.mode = '2x2';
    this.gridWidth = 2;
    /** Furnace block-entity object while mode === 'furnace'. */
    this.furnace = null;
    /** Chest block-entity object while mode === 'chest'. */
    this.chest = null;

    /** Crafting cells, row-major, always 3x3 capacity. */
    this.craftCells = new Array(9).fill(null);
    this.held = null;

    /** Equipped armor {helmet, chest, legs, boots} — owned by Game, passed in. */
    this.armor = null;
    /** Enchant table interaction state. */
    this.enchant = { item: null, lapis: null };
    /** Hooks wired by Game. */
    this.onArmorChanged = null; // () => void, recompute armorPoints
    this.player = null; // set by Game so enchanting can spend levels
    this.audioEnchant = null; // optional sound hook

    this._panel = document.querySelector('#inventory-panel');
    this._craftSection = document.querySelector('#craft-section');
    this._craftGrid = document.querySelector('#craft-grid');
    this._resultSlot = document.querySelector('#craft-result');
    this._furnaceSection = document.querySelector('#furnace-section');
    this._furnaceInput = document.querySelector('#furnace-input');
    this._furnaceFuel = document.querySelector('#furnace-fuel');
    this._furnaceOutput = document.querySelector('#furnace-output');
    this._furnaceFlame = document.querySelector('#furnace-flame');
    this._furnaceArrowFill = document.querySelector('#furnace-arrow-fill');
    this._creativeSection = document.querySelector('#creative-section');
    this._palette = document.querySelector('#creative-palette');
    this._search = document.querySelector('#palette-search');
    this._search.addEventListener('input', () => this._filterPalette());
    this._mainGrid = document.querySelector('#inv-main');
    this._hotbarGrid = document.querySelector('#inv-hotbar');
    this._cursor = document.querySelector('#cursor-stack');

    // Armor slots (always present in the survival inventory).
    this._armorSection = document.querySelector('#armor-section');
    this._armorSlots = {};
    for (const slot of ARMOR_SLOTS) {
      const el = document.querySelector(`#armor-${slot}`);
      this._armorSlots[slot] = el;
      el?.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this._clickArmor(slot, e.button === 2);
      });
    }

    // Enchant table slots + tier buttons.
    this._enchantSection = document.querySelector('#enchant-section');
    this._enchantItem = document.querySelector('#enchant-item');
    this._enchantLapis = document.querySelector('#enchant-lapis');
    this._enchantOpts = [...document.querySelectorAll('.enchant-opt')];
    this._enchantItem?.addEventListener('mousedown', (e) => {
      e.preventDefault();
      this.enchant.item = this._slotClick(this.enchant.item, e.button === 2);
      this.render();
    });
    this._enchantLapis?.addEventListener('mousedown', (e) => {
      e.preventDefault();
      this.enchant.lapis = this._slotClick(this.enchant.lapis, e.button === 2);
      this.render();
    });
    for (const btn of this._enchantOpts) {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this._doEnchant(Number(btn.dataset.tier));
      });
    }

    this._furnaceInput.addEventListener('mousedown', (e) => {
      e.preventDefault();
      this._clickFurnaceSlot('input', e.button === 2);
    });
    this._furnaceFuel.addEventListener('mousedown', (e) => {
      e.preventDefault();
      this._clickFurnaceSlot('fuel', e.button === 2);
    });
    this._furnaceOutput.addEventListener('mousedown', (e) => {
      e.preventDefault();
      this._takeFurnaceOutput(e.shiftKey);
    });
    this._buildPalette();

    this._mainSlots = this._buildSlots(this._mainGrid, 27, (i, e) => this._clickInv(i + 9, e));
    this._hotbarSlots = this._buildSlots(this._hotbarGrid, 9, (i, e) => this._clickInv(i, e));
    this._chestGrid = document.querySelector('#chest-grid');
    this._chestSection = document.querySelector('#chest-section');
    this._chestSlots = this._buildSlots(this._chestGrid, 27, (i, e) => this._clickChest(i, e));
    this._craftSlots = [];

    this._resultSlot.addEventListener('mousedown', (e) => {
      e.preventDefault();
      this._clickResult(e.shiftKey);
    });

    document.addEventListener('mousemove', (e) => {
      if (this.held) {
        this._cursor.style.left = `${e.clientX}px`;
        this._cursor.style.top = `${e.clientY}px`;
      }
    });

    inventory.onChange(() => {
      if (this.isOpen) this.render();
    });
  }

  /**
   * @param {'2x2'|'3x3'|'furnace'|'creative'} mode
   * @param {object|null} furnace furnace block-entity for mode 'furnace'
   */
  open(mode, entity = null) {
    this.mode = mode;
    // The "entity" arg is a furnace for furnace mode, a chest for chest mode.
    this.furnace = mode === 'furnace' ? entity : null;
    this.chest = mode === 'chest' ? entity : null;
    this.gridWidth = mode === '3x3' ? 3 : 2;
    this.isOpen = true;

    const crafting = mode === '2x2' || mode === '3x3';
    this._craftSection.classList.toggle('hidden', !crafting);
    this._furnaceSection.classList.toggle('hidden', mode !== 'furnace');
    this._chestSection?.classList.toggle('hidden', mode !== 'chest');
    this._creativeSection.classList.toggle('hidden', mode !== 'creative');
    this._enchantSection?.classList.toggle('hidden', mode !== 'enchant');
    // Armor slots show in personal inventory views (not furnace/enchant/creative).
    this._armorSection?.classList.toggle('hidden', !(this.armor && crafting));
    if (mode === 'creative') {
      this._search.value = '';
      this._filterPalette();
      setTimeout(() => this._search.focus(), 0);
    }

    if (crafting) this._rebuildCraftGrid();
    this._panel.classList.remove('hidden');
    this.render();
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this._panel.classList.add('hidden');
    this._cursor.classList.add('hidden');
    this.furnace = null; // contents live in the block entity, not here
    this.chest = null;

    // Return held + crafting items to the inventory. Whatever does NOT
    // fit stays where it was (held / in its craft cell) — it survives in
    // memory, gets saved via pendingStacks(), and reappears next open.
    // Never silently destroy items. (Creative-held stacks are conjured,
    // so they just evaporate.)
    // addStack() preserves dur + ench when returning items to the inventory.
    if (this.held) {
      if (this.mode === 'creative') {
        this.held = null;
      } else {
        const left = this.inventory.addStack(this.held);
        this.held = left > 0 ? { ...this.held, count: left } : null;
      }
    }
    for (let i = 0; i < 9; i++) {
      const cell = this.craftCells[i];
      if (!cell) continue;
      const left = this.inventory.addStack(cell);
      this.craftCells[i] = left > 0 ? { ...cell, count: left } : null;
    }
    // Return enchant-table slot contents (enchanted item preserved).
    for (const key of ['item', 'lapis']) {
      const cell = this.enchant[key];
      if (!cell) continue;
      const left = this.inventory.addStack(cell);
      this.enchant[key] = left > 0 ? { ...cell, count: left } : null;
    }
  }

  /** Equip/unequip an armor piece by clicking its slot with a held stack. */
  _clickArmor(slot, right) {
    if (!this.armor) return;
    this.audio.uiClick();
    const current = this.armor[slot];
    const held = this.held;
    // Only armor of the matching slot can be placed.
    if (held) {
      const a = armorOf(held.id);
      if (a && a.slot === slot) {
        this.armor[slot] = held;
        this.held = current;
        this.onArmorChanged?.();
        this.render();
        return;
      }
      // Holding something else: do nothing (can't put non-armor here).
      return;
    }
    // Empty hand: pick up the equipped piece.
    if (current) {
      this.held = current;
      this.armor[slot] = null;
      this.onArmorChanged?.();
    }
    this.render();
  }

  /** Apply an enchantment tier to the item slot, spending levels + lapis. */
  _doEnchant(tier) {
    const item = this.enchant.item;
    if (!item || !this.player) return;
    if (!enchantableType(item.id)) return;
    if (item.ench) return; // already enchanted (one-shot)

    const lapisNeed = lapisCostFor(tier);
    const lvlNeed = xpCostFor(tier);
    const haveLapis = this.enchant.lapis?.id === ITEM.LAPIS ? this.enchant.lapis.count : 0;
    if (haveLapis < lapisNeed) return;
    if (this.player.level < lvlNeed) return;

    const ench = rollEnchantments(item.id, tier);
    if (!ench || Object.keys(ench).length === 0) return;
    item.ench = ench;

    // Spend currency.
    this.player.spendLevels(lvlNeed);
    this.enchant.lapis.count -= lapisNeed;
    if (this.enchant.lapis.count <= 0) this.enchant.lapis = null;

    this.audioEnchant?.();
    this.render();
  }

  /**
   * Stacks that live only inside this UI (cursor + craft grid + enchant
   * slots) — included in saves so closing the tab mid-craft can't lose
   * items. Returns full stack objects so durability + enchantments survive.
   * @returns {Array<{id, count, dur?, ench?}>}
   */
  pendingStacks() {
    const out = [];
    const push = (s) => { if (s) out.push({ id: s.id, count: s.count, ...(s.dur !== undefined ? { dur: s.dur } : {}), ...(s.ench ? { ench: s.ench } : {}) }); };
    push(this.held);
    for (const c of this.craftCells) push(c);
    push(this.enchant.item);
    push(this.enchant.lapis);
    return out;
  }

  // ---- slot interaction ----------------------------------------------------

  _buildSlots(container, count, onClick) {
    const slots = [];
    for (let i = 0; i < count; i++) {
      const el = document.createElement('div');
      el.className = 'slot';
      el.addEventListener('mousedown', (e) => {
        e.preventDefault();
        onClick(i, e);
      });
      container.appendChild(el);
      slots.push(el);
    }
    return slots;
  }

  _rebuildCraftGrid() {
    this._craftGrid.innerHTML = '';
    this._craftGrid.style.gridTemplateColumns = `repeat(${this.gridWidth}, var(--slot))`;
    this._craftSlots = [];
    const n = this.gridWidth * this.gridWidth;
    for (let i = 0; i < n; i++) {
      const el = document.createElement('div');
      el.className = 'slot';
      el.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this._clickCraft(i, e);
      });
      this._craftGrid.appendChild(el);
      this._craftSlots.push(el);
    }
  }

  _clickInv(index, e) {
    const right = e.button === 2;
    const shift = e.shiftKey;
    this.audio.uiClick();

    if (shift && !right) {
      // With a furnace open, shift-click routes smeltables/fuel into it.
      if (this.mode === 'furnace' && this.furnace && this._shiftIntoFurnace(index)) {
        return;
      }
      // With a chest open, shift-click moves the stack into the chest.
      if (this.mode === 'chest' && this.chest && this._shiftIntoChest(index)) {
        return;
      }
      this.inventory.quickMove(index);
      return;
    }
    const slot = this.inventory.get(index);
    this.inventory.set(index, this._slotClick(slot, right));
  }

  _clickChest(i, e) {
    if (!this.chest) return;
    const right = e.button === 2;
    this.audio.uiClick();
    if (e.shiftKey && !right) {
      // Shift-click a chest slot moves it into the player inventory.
      const stack = this.chest.slots[i];
      if (stack) {
        const left = this.inventory.add(stack.id, stack.count, stack.dur);
        this.chest.slots[i] = left > 0 ? { ...stack, count: left } : null;
        this.render();
      }
      return;
    }
    this.chest.slots[i] = this._slotClick(this.chest.slots[i], right);
    this.render();
  }

  /** Move an inventory stack into the first available chest slot. */
  _shiftIntoChest(index) {
    const stack = this.inventory.get(index);
    if (!stack) return false;
    const cap = maxStackFor(stack.id);
    // Merge into existing chest stacks first.
    for (let i = 0; i < 27 && stack.count > 0 && cap > 1; i++) {
      const t = this.chest.slots[i];
      if (t && t.id === stack.id && t.count < cap) {
        const take = Math.min(cap - t.count, stack.count);
        t.count += take; stack.count -= take;
      }
    }
    // Then fill an empty chest slot.
    if (stack.count > 0) {
      for (let i = 0; i < 27; i++) {
        if (!this.chest.slots[i]) { this.chest.slots[i] = { ...stack }; stack.count = 0; break; }
      }
    }
    this.inventory.set(index, stack.count > 0 ? stack : null);
    this.render();
    return true;
  }

  _clickCraft(i, e) {
    const right = e.button === 2;
    this.audio.uiClick();
    this.craftCells[i] = this._slotClick(this.craftCells[i], right);
    this.render();
  }

  /**
   * Core click-with-held-stack logic. Takes the slot's current stack,
   * mutates `this.held`, returns the slot's new stack.
   * copyStack() preserves tool durability — a naive `{id, count}` literal
   * here would silently repair damaged tools when split or placed singly.
   */
  _slotClick(slot, right) {
    const held = this.held;

    if (!held) {
      if (!slot) return null;
      if (right) {
        const take = Math.ceil(slot.count / 2);
        this.held = copyStack(slot, take);
        const rest = slot.count - take;
        return rest > 0 ? copyStack(slot, rest) : null;
      }
      this.held = slot;
      return null;
    }

    if (!slot) {
      if (right) {
        this.held = held.count > 1 ? copyStack(held, held.count - 1) : null;
        return copyStack(held, 1);
      }
      this.held = null;
      return held;
    }

    if (slot.id === held.id) {
      const move = right ? 1 : held.count;
      const take = Math.min(maxStackFor(slot.id) - slot.count, move);
      slot.count += take;
      held.count -= take;
      if (held.count <= 0) this.held = null;
      return slot;
    }

    // Different items: swap (right-click swaps too — simpler than MC).
    this.held = slot;
    return held;
  }

  // (module-scope helper defined at the bottom of this file)

  _clickResult(shift) {
    const result = this._currentResult();
    if (!result) return;
    const resultDur = itemDef(result.id)?.tool?.durability;

    if (shift) {
      // Craft straight into the inventory — but only when the WHOLE
      // result fits. A partial add would bank part of the result while
      // the early return skips consuming the ingredients (item dupe).
      if (!this.inventory.canFit(result.id, result.count)) return;
      this.inventory.add(result.id, result.count, resultDur);
    } else if (!this.held) {
      this.held = { ...result };
      if (resultDur !== undefined) this.held.dur = resultDur;
    } else if (
      this.held.id === result.id &&
      this.held.count + result.count <= maxStackFor(result.id)
    ) {
      this.held.count += result.count;
    } else {
      return; // held something incompatible
    }

    // Consume one item from every used cell.
    for (let i = 0; i < 9; i++) {
      const c = this.craftCells[i];
      if (c) {
        c.count -= 1;
        if (c.count <= 0) this.craftCells[i] = null;
      }
    }
    this.audio.craft();
    this.render();
  }

  _currentResult() {
    const w = this.gridWidth;
    const cells = [];
    for (let y = 0; y < w; y++) {
      for (let x = 0; x < w; x++) {
        cells.push(this.craftCells[y * w + x]?.id ?? 0);
      }
    }
    return matchRecipes(cells, w);
  }

  // ---- furnace --------------------------------------------------------------

  _clickFurnaceSlot(which, right) {
    if (!this.furnace) return;
    this.audio.uiClick();
    this.furnace[which] = this._slotClick(this.furnace[which], right);
    this.render();
  }

  /**
   * Shift-click routing: smeltables go to the input slot, fuels to the
   * fuel slot. Returns true if anything moved.
   */
  _shiftIntoFurnace(index) {
    const stack = this.inventory.get(index);
    if (!stack) return false;
    const which = SMELTING[stack.id] ? 'input' : fuelSeconds(stack.id) > 0 ? 'fuel' : null;
    if (!which) return false;

    const target = this.furnace[which];
    if (!target) {
      this.furnace[which] = stack;
      this.inventory.set(index, null);
    } else if (target.id === stack.id) {
      const take = Math.min(maxStackFor(stack.id) - target.count, stack.count);
      if (take <= 0) return false;
      target.count += take;
      stack.count -= take;
      this.inventory.set(index, stack.count > 0 ? stack : null);
    } else {
      return false;
    }
    this.render();
    return true;
  }

  _takeFurnaceOutput(shift) {
    const f = this.furnace;
    if (!f?.output) return;
    if (shift) {
      const left = this.inventory.add(f.output.id, f.output.count);
      f.output = left > 0 ? { id: f.output.id, count: left } : null;
    } else if (!this.held) {
      this.held = f.output;
      f.output = null;
    } else if (
      this.held.id === f.output.id &&
      this.held.count + f.output.count <= maxStackFor(f.output.id)
    ) {
      this.held.count += f.output.count;
      f.output = null;
    } else {
      return;
    }
    this.audio.uiClick();
    this.render();
  }

  /** Enable enchant buttons only when the item, lapis, and levels suffice. */
  _refreshEnchantButtons() {
    const item = this.enchant.item;
    const canEnchant = item && enchantableType(item.id) && !item.ench;
    const haveLapis = this.enchant.lapis?.id === ITEM.LAPIS ? this.enchant.lapis.count : 0;
    for (const btn of this._enchantOpts) {
      const tier = Number(btn.dataset.tier);
      const ok = canEnchant &&
        haveLapis >= lapisCostFor(tier) &&
        (this.player?.level ?? 0) >= xpCostFor(tier);
      btn.disabled = !ok;
    }
  }

  /** Live progress refresh while the furnace panel is open. */
  renderFurnaceProgress() {
    if (this.mode !== 'furnace' || !this.furnace) return;
    const f = this.furnace;
    this._furnaceFlame.classList.toggle('lit', furnaceIsLit(f));
    this._furnaceArrowFill.style.width = `${Math.round((f.cook / SMELT_SECONDS) * 100)}%`;
  }

  // ---- creative palette --------------------------------------------------------

  _buildPalette() {
    this._paletteEntries = [];
    for (const id of creativePalette()) {
      const el = document.createElement('div');
      el.className = 'slot';
      el.title = displayName(id);
      const img = document.createElement('img');
      img.src = this.atlas.iconFor(id);
      img.draggable = false;
      el.appendChild(img);
      this._paletteEntries.push({ id, el, name: displayName(id).toLowerCase() });
      el.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.audio.uiClick();
        if (this.held && this.held.id === id && e.button !== 2) {
          this.held = null; // tap the same tile to clear the cursor
        } else {
          const count = e.button === 2 ? 1 : maxStackFor(id);
          this.held = { id, count };
          const dur = itemDef(id)?.tool?.durability;
          if (dur !== undefined) this.held.dur = dur;
        }
        this.render();
      });
      this._palette.appendChild(el);
    }
  }

  _filterPalette() {
    const q = this._search.value.trim().toLowerCase();
    for (const entry of this._paletteEntries) {
      entry.el.style.display = !q || entry.name.includes(q) ? '' : 'none';
    }
  }

  // ---- rendering -------------------------------------------------------------

  render() {
    for (let i = 0; i < 27; i++) {
      renderSlot(this._mainSlots[i], this.inventory.get(i + 9), this.atlas);
    }
    for (let i = 0; i < 9; i++) {
      renderSlot(this._hotbarSlots[i], this.inventory.get(i), this.atlas);
    }

    if (this.mode === '2x2' || this.mode === '3x3') {
      const n = this.gridWidth * this.gridWidth;
      for (let i = 0; i < n; i++) {
        renderSlot(this._craftSlots[i], this.craftCells[i], this.atlas);
      }
      renderSlot(this._resultSlot, this._currentResult(), this.atlas);
    } else if (this.mode === 'furnace' && this.furnace) {
      renderSlot(this._furnaceInput, this.furnace.input, this.atlas);
      renderSlot(this._furnaceFuel, this.furnace.fuel, this.atlas);
      renderSlot(this._furnaceOutput, this.furnace.output, this.atlas);
      this.renderFurnaceProgress();
    } else if (this.mode === 'enchant') {
      renderSlot(this._enchantItem, this.enchant.item, this.atlas);
      renderSlot(this._enchantLapis, this.enchant.lapis, this.atlas);
      this._refreshEnchantButtons();
    } else if (this.mode === 'chest' && this.chest) {
      for (let i = 0; i < 27; i++) {
        renderSlot(this._chestSlots[i], this.chest.slots[i], this.atlas);
      }
    }

    // Armor slots (when visible).
    if (this.armor && !this._armorSection?.classList.contains('hidden')) {
      for (const slot of ARMOR_SLOTS) {
        renderSlot(this._armorSlots[slot], this.armor[slot], this.atlas);
      }
    }

    if (this.held) {
      this._cursor.classList.remove('hidden');
      renderSlot(this._cursor, this.held, this.atlas);
    } else {
      this._cursor.classList.add('hidden');
    }
  }
}

/** Copy a stack with a new count, preserving extra fields (durability). */
function copyStack(stack, count) {
  const copy = { ...stack, count };
  return copy;
}
