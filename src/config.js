/**
 * Central tuning knobs for the whole game.
 *
 * `CONFIG` holds engine constants that never change at runtime.
 * `SETTINGS` holds user-adjustable values; the settings menu writes into
 * it and `saveSettings()` persists to localStorage.
 */
export const CONFIG = {
  camera: {
    near: 0.1,
    far: 1000,
  },

  renderer: {
    // Cap the device pixel ratio so 4K/retina displays don't quadruple the
    // fragment workload for marginal visual gain.
    maxPixelRatio: 2,
  },

  loop: {
    // Simulation runs on a fixed timestep; physics depends on this for
    // stable, framerate-independent behavior.
    fixedTimestep: 1 / 60,
    // Max simulation steps per rendered frame before we drop time instead
    // of trying to catch up ("spiral of death" guard).
    maxSubSteps: 5,
  },

  world: {
    chunkSize: 16, // horizontal blocks per chunk
    worldHeight: 64, // vertical blocks (one chunk = full column)
    seaLevel: 26,
    // Per-frame millisecond budget for chunk generation/lighting/meshing.
    chunkBudgetMs: 6,
    // Chunks beyond renderDistance + this margin get unloaded.
    unloadMargin: 2,
  },

  player: {
    width: 0.6,
    height: 1.8,
    eyeHeight: 1.62,
    walkSpeed: 4.3,
    sprintSpeed: 6.5,
    flySpeed: 14,
    flySprintMultiplier: 2.5,
    jumpSpeed: 8.8,
    gravity: 28,
    reach: 5,
    // Water movement
    swimSpeed: 3.0,
    swimUpSpeed: 4.0,
    waterDrag: 4.0,
    waterGravity: 6.0,
    sprintFovKick: 8, // degrees added to FOV while sprinting
  },

  mobs: {
    max: 8,
    spawnIntervalSec: 2,
    spawnMinDist: 12,
    spawnMaxDist: 24,
    despawnDist: 40,
    walkSpeed: 1.8,
    gravity: 28,
    jumpSpeed: 8.0,
    width: 0.7,
    height: 0.85,
  },

  interaction: {
    breakRepeatSec: 0.25, // creative instant-break repeat interval
    placeRepeatSec: 0.25,
    attackCooldownSec: 0.35,
  },

  survival: {
    maxHealth: 20,
    maxHunger: 20,
    maxAirSec: 12, // seconds of breath underwater
    drownDamagePerSec: 1.5,
    fallSafeBlocks: 3.2, // fall distance before damage starts
    invulnSec: 0.5, // i-frames after taking damage
    regenIntervalSec: 2, // 1 HP per interval when hunger high
    regenHungerMin: 18,
    starveIntervalSec: 3,
    exhaustionPerHunger: 4, // exhaustion units consumed per hunger point
    sneakSpeed: 1.35,
    eatSec: 0.4, // simplistic eat duration
  },

  mobsCombat: {
    pigHealth: 10,
    pigFleeSec: 5,
    pigFleeSpeed: 3.2,
    cowFleeSpeed: 3.0,
    sheepFleeSpeed: 3.0,
    chickenFleeSpeed: 3.4,
    zombieHealth: 20,
    zombieDamage: 3,
    zombieSpeed: 2.4,
    zombieAggroRange: 16,
    zombieAttackRange: 1.4,
    zombieAttackCooldown: 1.0,
    zombieBurnPerSec: 2,
    knockback: 6,
    // Passive farm animals
    cowHealth: 10,
    sheepHealth: 8,
    chickenHealth: 4,
    // Hostiles
    skeletonHealth: 20,
    skeletonSpeed: 2.2,
    skeletonShootRange: 14,
    skeletonShootCooldown: 1.6,
    skeletonBurnPerSec: 2,
    spiderHealth: 16,
    spiderSpeed: 3.2,
    spiderDamage: 2,
    spiderAttackRange: 1.5,
    spiderAttackCooldown: 1.0,
    creeperHealth: 20,
    creeperSpeed: 2.2,
    creeperFuseSec: 1.5, // fuse time once in blast range
    creeperBlastRange: 2.0, // start fuse within this
    creeperPower: 3.2, // explosion radius in blocks
  },

  // Experience: how much XP each level costs (linear-ish) and HUD config.
  xp: {
    orbMagnetDist: 4.0,
    orbPickupDist: 1.1,
    orbDespawnSec: 300,
    mobKillXp: { default: 2, pig: 1, cow: 2, sheep: 2, chicken: 1, zombie: 5, skeleton: 5, spider: 5, creeper: 5 },
  },

  // Projectiles (arrows, thrown eggs/pearls).
  projectile: {
    arrowSpeed: 38,
    arrowGravity: 14,
    arrowDamage: 5, // at full charge
    arrowDespawnSec: 30,
  },

  // Weather: chance per day-cycle to start, duration range.
  weather: {
    rainChance: 0.35, // probability a given day rolls into rain
    minDurationSec: 40,
    maxDurationSec: 140,
    particleCount: 900,
  },

  // Fluid spread (simple cellular flow on a slow tick).
  fluid: {
    tickSec: 0.25,
    waterRange: 5, // how far water flows from a source
    lavaRange: 3,
  },

  save: {
    dbName: 'voxelcraft',
    autosaveSec: 20,
  },

  light: {
    // Brightness floor so geometry stays barely readable in caves.
    ambient: 0.06,
    // uDayLight range across the day/night cycle.
    nightLight: 0.22,
  },

  debug: {
    overlayUpdateHz: 4,
  },
};

/** User-adjustable settings (persisted to localStorage). */
export const DEFAULT_SETTINGS = {
  renderDistance: 5, // chunks
  fov: 75,
  mouseSensitivity: 1.0, // multiplier on a 0.0022 rad/px base
  masterVolume: 0.8,
  ambientVolume: 0.5,
  dayLengthSec: 600,
  showDebug: false,
};

export const SETTINGS = { ...DEFAULT_SETTINGS };

const SETTINGS_KEY = 'voxelcraft.settings';

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      for (const k of Object.keys(DEFAULT_SETTINGS)) {
        if (typeof saved[k] === typeof DEFAULT_SETTINGS[k]) {
          SETTINGS[k] = saved[k];
        }
      }
    }
  } catch {
    // Corrupt or unavailable storage — keep defaults.
  }
  return SETTINGS;
}

export function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(SETTINGS));
  } catch {
    // Private mode / quota — settings just won't persist.
  }
}
