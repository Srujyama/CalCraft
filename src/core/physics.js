import { B } from '../world/Block.js';

const EPS = 1e-3;

/**
 * Shared AABB-vs-voxel physics used by the player and mobs.
 *
 * Movement is resolved one axis at a time (X, then Z, then Y): move, find
 * solid voxels overlapping the box, clamp to the most restrictive face,
 * zero that velocity component. Axis separation is what makes wall sliding
 * fall out for free. Max speed (~6.5 m/s) x fixed step (1/60) keeps
 * penetration well under a block, so no swept tests are needed.
 *
 * Entities are feet-anchored: `pos` is the bottom-center of a box of
 * half-width `halfW` and height `height`.
 */

/**
 * @param {import('../world/World.js').World} world
 * @param {THREE.Vector3} pos mutated
 * @param {THREE.Vector3} vel mutated (components zeroed on impact)
 * @returns {{onGround: boolean, hitWall: boolean}}
 */
export function moveWithCollisions(world, pos, vel, halfW, height, dt) {
  let onGround = false;
  let hitWall = false;

  // X
  if (vel.x !== 0) {
    pos.x += vel.x * dt;
    const plane = solidPlane(world, pos, halfW, height, 'x', vel.x > 0);
    if (plane !== null) {
      pos.x = vel.x > 0 ? plane - halfW - EPS : plane + halfW + EPS;
      vel.x = 0;
      hitWall = true;
    }
  }

  // Z
  if (vel.z !== 0) {
    pos.z += vel.z * dt;
    const plane = solidPlane(world, pos, halfW, height, 'z', vel.z > 0);
    if (plane !== null) {
      pos.z = vel.z > 0 ? plane - halfW - EPS : plane + halfW + EPS;
      vel.z = 0;
      hitWall = true;
    }
  }

  // Y
  if (vel.y !== 0) {
    pos.y += vel.y * dt;
    const plane = solidPlane(world, pos, halfW, height, 'y', vel.y > 0);
    if (plane !== null) {
      if (vel.y > 0) {
        pos.y = plane - height - EPS;
      } else {
        pos.y = plane + EPS;
        onGround = true;
      }
      vel.y = 0;
    }
  }

  return { onGround, hitWall };
}

/**
 * Scan the entity's AABB for solid voxels and return the most restrictive
 * collision plane coordinate along `axis` (or null if no overlap).
 * For positive motion that's the smallest cell-min; for negative motion
 * the largest cell-max.
 */
function solidPlane(world, pos, halfW, height, axis, movingPositive) {
  const x0 = Math.floor(pos.x - halfW);
  const x1 = Math.floor(pos.x + halfW - EPS);
  const y0 = Math.floor(pos.y);
  const y1 = Math.floor(pos.y + height - EPS);
  const z0 = Math.floor(pos.z - halfW);
  const z1 = Math.floor(pos.z + halfW - EPS);

  let plane = null;
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        if (!world.isSolidAt(x, y, z)) continue;
        const cell = axis === 'x' ? x : axis === 'y' ? y : z;
        const candidate = movingPositive ? cell : cell + 1;
        if (plane === null) plane = candidate;
        else plane = movingPositive ? Math.min(plane, candidate) : Math.max(plane, candidate);
      }
    }
  }
  return plane;
}

/** Is any part of the entity's body inside water? */
export function bodyInWater(world, pos, halfW, height) {
  const x0 = Math.floor(pos.x - halfW);
  const x1 = Math.floor(pos.x + halfW - EPS);
  const y0 = Math.floor(pos.y);
  const y1 = Math.floor(pos.y + height - EPS);
  const z0 = Math.floor(pos.z - halfW);
  const z1 = Math.floor(pos.z + halfW - EPS);
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        if (world.getBlock(x, y, z) === B.WATER) return true;
      }
    }
  }
  return false;
}

/**
 * Which contact hazards/liquids overlap the body. Returns
 * { water, lava, cactus } booleans for swim physics and contact damage.
 */
export function bodyContacts(world, pos, halfW, height) {
  const x0 = Math.floor(pos.x - halfW);
  const x1 = Math.floor(pos.x + halfW - EPS);
  const y0 = Math.floor(pos.y);
  const y1 = Math.floor(pos.y + height - EPS);
  const z0 = Math.floor(pos.z - halfW);
  const z1 = Math.floor(pos.z + halfW - EPS);
  let water = false, lava = false, cactus = false;
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        const id = world.getBlock(x, y, z);
        if (id === B.WATER) water = true;
        else if (id === B.LAVA) lava = true;
        else if (id === B.CACTUS) cactus = true;
      }
    }
  }
  return { water, lava, cactus };
}

/** Would a box at this position overlap any solid block? (placement checks) */
export function boxOverlapsSolid(world, pos, halfW, height) {
  return world.boxIntersectsSolid(
    pos.x - halfW, pos.y, pos.z - halfW,
    pos.x + halfW, pos.y + height, pos.z + halfW
  );
}

/** Does a box overlap a specific block cell? */
export function boxOverlapsCell(pos, halfW, height, bx, by, bz) {
  return (
    pos.x + halfW > bx && pos.x - halfW < bx + 1 &&
    pos.y + height > by && pos.y < by + 1 &&
    pos.z + halfW > bz && pos.z - halfW < bz + 1
  );
}
