import { SMELTING, SMELT_SECONDS, fuelSeconds, maxStackFor } from '../world/Block.js';

/**
 * Furnace block-entity logic. The data object lives in
 * World.blockEntities (keyed by position) and is persisted in the save
 * meta. The UI reads/writes the same object directly.
 */

export function createFurnace() {
  return {
    type: 'furnace',
    input: null, // {id, count}
    fuel: null,
    output: null,
    burnLeft: 0, // seconds of current fuel remaining
    burnTotal: 0, // for the flame progress bar
    cook: 0, // seconds into the current smelt
  };
}

export function furnaceIsLit(f) {
  return f.burnLeft > 0;
}

/** @returns {boolean} true if anything changed (UI should re-render). */
export function tickFurnace(f, dt) {
  let changed = false;
  const recipe = f.input ? SMELTING[f.input.id] : null;
  const canSmelt = !!recipe && outputAccepts(f, recipe);

  // Ignite new fuel when there's something to smelt.
  if (f.burnLeft <= 0 && canSmelt && f.fuel) {
    const sec = fuelSeconds(f.fuel.id);
    if (sec > 0) {
      f.burnLeft = sec;
      f.burnTotal = sec;
      f.fuel.count -= 1;
      if (f.fuel.count <= 0) f.fuel = null;
      changed = true;
    }
  }

  if (f.burnLeft > 0) {
    f.burnLeft = Math.max(0, f.burnLeft - dt);
    changed = true;
    if (canSmelt) {
      f.cook += dt;
      if (f.cook >= SMELT_SECONDS) {
        f.cook = 0;
        if (f.output) f.output.count += recipe.count;
        else f.output = { id: recipe.id, count: recipe.count };
        f.input.count -= 1;
        if (f.input.count <= 0) f.input = null;
      }
    } else if (f.cook > 0) {
      f.cook = 0;
    }
  } else if (f.cook > 0) {
    // Fire went out: progress decays.
    f.cook = Math.max(0, f.cook - dt * 2);
    changed = true;
  }

  return changed;
}

function outputAccepts(f, recipe) {
  if (!f.output) return true;
  return (
    f.output.id === recipe.id &&
    f.output.count + recipe.count <= maxStackFor(recipe.id)
  );
}

/** All stacks inside (for dropping when the furnace is broken). */
export function furnaceContents(f) {
  return [f.input, f.fuel, f.output].filter(Boolean);
}

export { SMELT_SECONDS };
