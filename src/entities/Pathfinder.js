import { B } from '../world/Block.js';

/**
 * A* over walkable voxel cells for ground mobs.
 *
 * A cell (x,y,z) is standable when the block below is solid and the two
 * blocks at body height are clear (and not water). Horizontal neighbors
 * may step up 1 (requires headroom) or drop up to 3.
 *
 * Capped at `maxNodes` expansions — failure just means the mob wanders
 * somewhere else, so we never burn long frames on impossible paths.
 */
export function findPath(world, start, goal, maxNodes = 300) {
  const sx = Math.floor(start.x);
  const sy = Math.floor(start.y);
  const sz = Math.floor(start.z);

  // An entity standing across a cell boundary can have its center over
  // air (ledge edges), so snap the goal to the nearest standable cell.
  const snapped = snapToStandable(world, Math.floor(goal.x), Math.floor(goal.y), Math.floor(goal.z));
  if (!snapped) return null;
  const [gx, gy, gz] = snapped;

  const key = (x, y, z) => `${x},${y},${z}`;
  const open = [{ x: sx, y: sy, z: sz, g: 0, f: heuristic(sx, sy, sz), parent: null }];
  const seen = new Map([[key(sx, sy, sz), open[0]]]);
  let expanded = 0;

  function heuristic(x, y, z) {
    // Vertical weight must not exceed the 0.4/block marginal move cost
    // below, or the heuristic overestimates on descending paths
    // (inadmissible A* = suboptimal paths).
    return Math.abs(x - gx) + Math.abs(y - gy) * 0.4 + Math.abs(z - gz);
  }

  while (open.length > 0 && expanded < maxNodes) {
    // Small open sets: linear extract-min beats heap bookkeeping here.
    let best = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[best].f) best = i;
    const node = open.splice(best, 1)[0];
    // A better route to this cell superseded the entry while it sat in
    // `open` — skip it without spending expansion budget.
    if (seen.get(key(node.x, node.y, node.z)) !== node) continue;
    expanded++;

    if (node.x === gx && node.y === gy && node.z === gz) {
      const path = [];
      for (let n = node; n; n = n.parent) {
        path.push({ x: n.x + 0.5, y: n.y, z: n.z + 0.5 });
      }
      path.reverse();
      path.shift(); // current cell isn't a waypoint
      return path;
    }

    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      // Try level, step-up, then drops.
      for (const dy of [0, 1, -1, -2, -3]) {
        const nx = node.x + dx;
        const ny = node.y + dy;
        const nz = node.z + dz;
        if (!standable(world, nx, ny, nz)) continue;
        // Stepping up needs headroom above the current cell.
        if (dy === 1 && solid(world, node.x, node.y + 2, node.z)) break;
        // Dropping: the mob walks off at its current level and falls, so
        // the whole transit column above the landing must be clear (a
        // solid lip at current height means it can't actually walk off).
        if (dy < 0) {
          let blocked = false;
          for (let yy = ny + 2; yy <= node.y + 1; yy++) {
            if (solid(world, nx, yy, nz)) { blocked = true; break; }
          }
          if (blocked) break; // deeper drops share the same blocked column
        }

        const g = node.g + 1 + Math.abs(dy) * 0.4;
        const k = key(nx, ny, nz);
        const existing = seen.get(k);
        if (existing && existing.g <= g) break;
        const next = { x: nx, y: ny, z: nz, g, f: g + heuristic(nx, ny, nz), parent: node };
        seen.set(k, next);
        open.push(next);
        break; // take the highest valid landing per direction
      }
    }
  }
  return null;
}

function solid(world, x, y, z) {
  return world.isSolidAt(x, y, z);
}

/** The goal cell itself, a step up/down, or a horizontal neighbor. */
function snapToStandable(world, x, y, z) {
  for (const [dx, dy, dz] of [
    [0, 0, 0], [0, -1, 0], [0, 1, 0],
    [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1],
    [1, -1, 0], [-1, -1, 0], [0, -1, 1], [0, -1, -1],
  ]) {
    if (standable(world, x + dx, y + dy, z + dz)) return [x + dx, y + dy, z + dz];
  }
  return null;
}

export function standable(world, x, y, z) {
  if (!solid(world, x, y - 1, z)) return false;
  const feet = world.getBlock(x, y, z);
  const head = world.getBlock(x, y + 1, z);
  return (
    feet !== B.WATER && !solid(world, x, y, z) && !solid(world, x, y + 1, z) && head !== B.WATER
  );
}
