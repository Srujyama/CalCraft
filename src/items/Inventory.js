import { MAX_STACK, maxStackFor, isPlaceable, itemDef } from '../world/Block.js';

/**
 * 36 slots: 0-8 hotbar, 9-35 main inventory. A slot is null or
 * `{id, count}` with count 1..64. All mutation goes through methods so the
 * UI can re-render on every change via the onChange listeners.
 */
export class Inventory {
  constructor() {
    this.slots = new Array(36).fill(null);
    this.hotbarIndex = 0;
    this._listeners = new Set();
  }

  onChange(cb) {
    this._listeners.add(cb);
  }

  _emit() {
    for (const cb of this._listeners) cb(this);
  }

  get(i) {
    return this.slots[i];
  }

  set(i, stack) {
    this.slots[i] = stack && stack.count > 0 ? stack : null;
    this._emit();
  }

  /** Notify listeners after in-place stack mutation (e.g. durability). */
  touch() {
    this._emit();
  }

  /** Non-mutating capacity check: could `count` of `id` be added in full? */
  canFit(id, count) {
    const cap = maxStackFor(id);
    let space = 0;
    for (const s of this.slots) {
      if (!s) space += cap;
      else if (s.id === id && cap > 1) space += cap - s.count;
      if (space >= count) return true;
    }
    return false;
  }

  /**
   * Add items, filling existing stacks first, then empty slots (hotbar
   * before main). Tools never stack and carry durability. Returns the
   * count that did NOT fit.
   */
  add(id, count, dur = undefined, ench = undefined) {
    const cap = maxStackFor(id);
    let remaining = count;
    if (cap > 1) {
      for (let i = 0; i < 36 && remaining > 0; i++) {
        const s = this.slots[i];
        if (s && s.id === id && s.count < cap) {
          const take = Math.min(cap - s.count, remaining);
          s.count += take;
          remaining -= take;
        }
      }
    }
    for (let i = 0; i < 36 && remaining > 0; i++) {
      if (!this.slots[i]) {
        const take = Math.min(cap, remaining);
        const stack = { id, count: take };
        const tool = itemDef(id)?.tool;
        if (tool) stack.dur = dur ?? tool.durability;
        if (ench) stack.ench = ench; // preserve enchantments on returned items
        this.slots[i] = stack;
        remaining -= take;
      }
    }
    if (remaining !== count) this._emit();
    return remaining;
  }

  /**
   * Add a whole stack object, preserving dur + ench. Returns leftover count
   * (a stack that fully fits returns 0). Used for returning UI/loose stacks.
   */
  addStack(stack) {
    return this.add(stack.id, stack.count, stack.dur, stack.ench);
  }

  setHotbarIndex(i) {
    this.hotbarIndex = ((i % 9) + 9) % 9;
    this._emit();
  }

  scrollHotbar(direction) {
    this.setHotbarIndex(this.hotbarIndex + direction);
  }

  selected() {
    return this.slots[this.hotbarIndex];
  }

  /** Block id of the selected stack if it's placeable, else 0. */
  selectedBlockId() {
    const s = this.selected();
    return s && isPlaceable(s.id) ? s.id : 0;
  }

  consumeSelected(count = 1) {
    const s = this.selected();
    if (!s) return;
    s.count -= count;
    if (s.count <= 0) this.slots[this.hotbarIndex] = null;
    this._emit();
  }

  /** Total count of an item id across all slots. */
  count(id) {
    let n = 0;
    for (const s of this.slots) if (s && s.id === id) n += s.count;
    return n;
  }

  has(id, n = 1) {
    return this.count(id) >= n;
  }

  /** Remove up to `n` of an item id from anywhere. Returns amount removed. */
  removeOne(id, n = 1) {
    let need = n;
    for (let i = 0; i < 36 && need > 0; i++) {
      const s = this.slots[i];
      if (s && s.id === id) {
        const take = Math.min(s.count, need);
        s.count -= take;
        need -= take;
        if (s.count <= 0) this.slots[i] = null;
      }
    }
    if (need < n) this._emit();
    return n - need;
  }

  /** Move a stack between hotbar and main sections (shift-click). */
  quickMove(i) {
    const s = this.slots[i];
    if (!s) return;
    const cap = maxStackFor(s.id);
    const [from, to] = i < 9 ? [i, [9, 36]] : [i, [0, 9]];
    // Merge into existing stacks in the target section first.
    for (let j = to[0]; j < to[1] && s.count > 0 && cap > 1; j++) {
      const t = this.slots[j];
      if (t && t.id === s.id && t.count < cap) {
        const take = Math.min(cap - t.count, s.count);
        t.count += take;
        s.count -= take;
      }
    }
    if (s.count > 0) {
      for (let j = to[0]; j < to[1]; j++) {
        if (!this.slots[j]) {
          this.slots[j] = { ...s };
          s.count = 0;
          break;
        }
      }
    }
    if (s.count <= 0) this.slots[from] = null;
    this._emit();
  }

  /** Empty every slot, returning the removed stacks (death drops). */
  drainAll() {
    const stacks = this.slots.filter(Boolean);
    this.slots = new Array(36).fill(null);
    this._emit();
    return stacks;
  }

  serialize() {
    return {
      hotbarIndex: this.hotbarIndex,
      slots: this.slots.map((s) => {
        if (!s) return 0;
        // [id, count, dur|null, ench|null] — trailing fields dropped when
        // unused so old saves stay compact and v2 loaders still work.
        if (s.ench) return [s.id, s.count, s.dur ?? null, s.ench];
        if (s.dur !== undefined) return [s.id, s.count, s.dur];
        return [s.id, s.count];
      }),
    };
  }

  restore(data) {
    if (!data?.slots) return;
    this.hotbarIndex = data.hotbarIndex ?? 0;
    this.slots = data.slots.map((s) => {
      if (!Array.isArray(s)) return null;
      const stack = { id: s[0], count: s[1] };
      if (s[2] !== undefined && s[2] !== null) stack.dur = s[2];
      if (s[3]) stack.ench = s[3];
      return stack;
    });
    while (this.slots.length < 36) this.slots.push(null);
    this._emit();
  }
}
