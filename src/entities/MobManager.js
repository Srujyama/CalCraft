import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { B, ITEM } from '../world/Block.js';
import { boxOverlapsCell } from '../core/physics.js';
import { Pig } from './Pig.js';
import { Cow } from './Cow.js';
import { Sheep } from './Sheep.js';
import { Chicken } from './Chicken.js';
import { Zombie } from './Zombie.js';
import { Skeleton } from './Skeleton.js';
import { Creeper } from './Creeper.js';
import { Spider } from './Spider.js';

const M = CONFIG.mobs;

// Spawn tables. Passive animals spawn by day on grass; hostiles by night.
const PASSIVE = [
  { Type: Pig, weight: 3 },
  { Type: Cow, weight: 3 },
  { Type: Sheep, weight: 3 },
  { Type: Chicken, weight: 2 },
];
const HOSTILE = [
  { Type: Zombie, weight: 4 },
  { Type: Skeleton, weight: 3 },
  { Type: Spider, weight: 2 },
  { Type: Creeper, weight: 3 },
];

/**
 * Mob population control. Passive farm animals spawn on daytime grass;
 * hostiles spawn in the dark and (zombies/skeletons) burn off in the
 * morning. Mobs that die drop their loot as item entities. The manager
 * also bridges mob AI hooks (attacks, arrows, eggs, explosions) to the
 * rest of the game via its `_ctx` object.
 */
export class MobManager {
  constructor(world, scene, audio, entityManager) {
    this.world = world;
    this.scene = scene;
    this.audio = audio;
    this.entityManager = entityManager;
    /** @type {import('./Mob.js').Mob[]} */
    this.mobs = [];
    this._spawnTimer = M.spawnIntervalSec;

    this._ctx = {
      playerPos: null,
      daylight: 1,
      playerDead: false,
      playerCreative: false,
      onAttackPlayer: null, // wired by Game
      onSound: (kind) => {
        if (kind === 'zombie') this.audio.zombieGroan();
        else if (kind === 'skeleton') this.audio.skeletonRattle();
        else if (kind === 'creeperHiss') this.audio.creeperHiss();
        else if (kind === 'fuse') this.audio.fuse();
      },
      onShootArrow: (from, target) => this._shootArrow(from, target),
      onLayEgg: (pos) => this._layEgg(pos),
      onExplode: (x, y, z, power) => this.entityManager.explode(x, y, z, power),
    };
  }

  /** @param {object} opts {playerPos, daylight, playerDead, playerCreative} */
  update(dt, opts) {
    this._ctx.playerPos = opts.playerPos;
    this._ctx.daylight = opts.daylight;
    this._ctx.playerDead = opts.playerDead;
    this._ctx.playerCreative = opts.playerCreative ?? false;

    this._spawnTimer -= dt;
    if (this._spawnTimer <= 0) {
      this._spawnTimer = M.spawnIntervalSec;
      this._trySpawn(opts.playerPos, opts.daylight);
    }

    this._tryBreed();

    for (let i = this.mobs.length - 1; i >= 0; i--) {
      const mob = this.mobs[i];
      const dx = mob.position.x - opts.playerPos.x;
      const dz = mob.position.z - opts.playerPos.z;
      if (dx * dx + dz * dz > M.despawnDist * M.despawnDist || mob.position.y < -8) {
        this._remove(i);
        continue;
      }
      mob.update(dt, this._ctx);
      if (mob.dead) {
        // Babies drop nothing (and no XP) — only grown animals do.
        if (!mob.baby) {
          for (const drop of mob.drops()) {
            if (!drop || drop.count <= 0) continue;
            this.entityManager.spawnItem(
              mob.position.x, mob.position.y + 0.5, mob.position.z, drop
            );
          }
          const xp = CONFIG.xp.mobKillXp[mobKind(mob)] ?? CONFIG.xp.mobKillXp.default;
          this.entityManager.spawnXp(mob.position.x, mob.position.y + 0.4, mob.position.z, xp);
        }
        this.audio.mobDeath();
        this._remove(i);
      }
    }
  }

  /** True if any mob's AABB overlaps the given block cell (placement veto). */
  overlapsCell(x, y, z) {
    return this.mobs.some((m) =>
      boxOverlapsCell(m.position, m.halfW, m.height, x, y, z)
    );
  }

  count(Type) {
    return this.mobs.filter((m) => m instanceof Type).length;
  }

  /** Nearest living mob within `maxDist` of a point, or null. */
  nearest(point, maxDist) {
    let best = null, bestSq = maxDist * maxDist;
    for (const m of this.mobs) {
      if (m.dead) continue;
      const dSq = m.position.distanceToSquared(point);
      if (dSq < bestSq) { bestSq = dSq; best = m; }
    }
    return best;
  }

  _trySpawn(playerPos, daylight) {
    const night = daylight < 0.2;
    const table = night ? HOSTILE : PASSIVE;
    // Soft cap on total mobs.
    if (this.mobs.length >= M.max + (night ? 4 : 0)) return;

    const angle = Math.random() * Math.PI * 2;
    const dist = M.spawnMinDist + Math.random() * (M.spawnMaxDist - M.spawnMinDist);
    const wx = Math.floor(playerPos.x + Math.cos(angle) * dist);
    const wz = Math.floor(playerPos.z + Math.sin(angle) * dist);

    if (!this.world.isReadyAt(wx, wz)) return;
    const sy = this.world.findSurfaceY(wx, wz);
    if (sy < 0) return;
    const surface = this.world.getBlock(wx, sy, wz);
    if (surface === B.WATER || surface === B.LAVA || surface === B.LEAVES) return;
    if (this.world.getBlock(wx, sy + 1, wz) !== B.AIR) return;
    if (this.world.getBlock(wx, sy + 2, wz) !== B.AIR) return;

    const Type = pickWeighted(table);
    // Passive animals only spawn on grass; chickens/cows/sheep/pigs need it.
    if (!night && surface !== B.GRASS) return;

    const mob = new Type(this.world, wx + 0.5, sy + 1.01, wz + 0.5);
    this.mobs.push(mob);
    this.scene.add(mob.object);
  }

  /** Spawn a chicken at a world position (thrown-egg hatch). */
  spawnChickenAt(x, y, z) {
    if (this.mobs.length >= M.max + 6) return;
    const mob = new Chicken(this.world, x, y + 0.5, z);
    this.mobs.push(mob);
    this.scene.add(mob.object);
  }

  /**
   * Feed an animal its breeding food: adult, not on cooldown → enters love
   * mode. Returns true if the feed was accepted.
   */
  feed(mob, itemId) {
    if (!mob || mob.dead || mob.baby || mob.breedFood == null) return false;
    if (mob.breedFood !== itemId) return false;
    if (mob.breedCooldown > 0) return false;
    if (mob.loveTimer > 0) return false; // already in love — don't waste food
    mob.loveTimer = 20; // 20s window to find a mate
    this.onLove?.(mob.position); // heart particles
    return true;
  }

  /** Pair up two in-love same-species animals into a baby. */
  _tryBreed() {
    for (let i = 0; i < this.mobs.length; i++) {
      const a = this.mobs[i];
      if (!a.position || a.loveTimer <= 0 || a.baby || a.dead) continue;
      for (let j = i + 1; j < this.mobs.length; j++) {
        const b = this.mobs[j];
        if (!b.position || b.loveTimer <= 0 || b.baby || b.dead) continue;
        if (b.constructor !== a.constructor) continue;
        if (a.position.distanceToSquared(b.position) > 9) continue; // within 3 blocks

        // Only breed if there's room for the baby; otherwise leave both in
        // love (don't consume love / set cooldown when nothing was spawned).
        if (this.mobs.length >= M.max + 8) continue;

        // Spawn a baby between the parents.
        const bx = (a.position.x + b.position.x) / 2;
        const bz = (a.position.z + b.position.z) / 2;
        const by = a.position.y;
        const baby = new a.constructor(this.world, bx, by, bz);
        baby.makeBaby();
        this.mobs.push(baby);
        this.scene.add(baby.object);
        this.onLove?.(baby.position);

        // Consume love, set a cooldown, reward XP.
        a.loveTimer = 0; b.loveTimer = 0;
        a.breedCooldown = 60; b.breedCooldown = 60;
        this.entityManager.spawnXp(bx, by + 0.5, bz, 1 + Math.floor(Math.random() * 6));
        break;
      }
    }
  }

  _shootArrow(from, target) {
    const origin = new THREE.Vector3(from.x, from.y + 1.2, from.z);
    const aim = new THREE.Vector3(target.x, target.y + 0.9, target.z).sub(origin);
    const dist = aim.length();
    aim.normalize();
    aim.y += dist * 0.012; // slight arc compensation
    aim.normalize();
    this.entityManager.spawnArrow(origin, aim, { fromPlayer: false, damage: 4, speed: 28 });
    this.audio.bowShoot();
  }

  _layEgg(pos) {
    this.entityManager.spawnItem(pos.x, pos.y + 0.3, pos.z, { id: ITEM.EGG, count: 1 });
  }

  _remove(i) {
    const mob = this.mobs[i];
    this.scene.remove(mob.object);
    mob.dispose();
    this.mobs.splice(i, 1);
  }

  dispose() {
    while (this.mobs.length) this._remove(this.mobs.length - 1);
  }
}

function pickWeighted(table) {
  const total = table.reduce((s, e) => s + e.weight, 0);
  let r = Math.random() * total;
  for (const e of table) {
    r -= e.weight;
    if (r <= 0) return e.Type;
  }
  return table[0].Type;
}

function mobKind(mob) {
  const name = mob.constructor.name.toLowerCase();
  return name;
}
