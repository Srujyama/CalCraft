import * as THREE from 'three';
import { CONFIG, SETTINGS, loadSettings, saveSettings } from '../config.js';
import { GameLoop } from './GameLoop.js';
import { Input } from './Input.js';
import { AudioEngine } from './AudioEngine.js';
import { SaveManager } from './SaveManager.js';
import { Renderer } from '../render/Renderer.js';
import { SkySystem } from '../render/SkySystem.js';
import { Weather } from '../render/Weather.js';
import { Particles } from '../render/Particles.js';
import { HandView } from '../render/HandView.js';
import { createTerrainMaterials } from '../render/TerrainMaterial.js';
import { TextureAtlas } from '../world/TextureAtlas.js';
import { World } from '../world/World.js';
import { ChunkManager } from '../world/ChunkManager.js';
import { ChunkState } from '../world/Chunk.js';
import { FluidSim } from '../world/FluidSim.js';
import { BLOCKS, B, ITEM, armorOf } from '../world/Block.js';
import { Player } from '../player/Player.js';
import { Interaction } from '../player/Interaction.js';
import { Inventory } from '../items/Inventory.js';
import { tickFurnace } from '../items/Furnace.js';
import { SMELT_XP } from '../world/Block.js';
import { MobManager } from '../entities/MobManager.js';
import { EntityManager } from '../entities/EntityManager.js';
import { Hud } from '../ui/Hud.js';
import { InventoryUI } from '../ui/InventoryUI.js';
import { Menu } from '../ui/Menu.js';
import { DebugOverlay } from '../ui/DebugOverlay.js';

/**
 * Composition root and game state machine.
 *
 * States:
 *   'menu'      pointer unlocked, menu overlay visible, simulation paused
 *   'playing'   pointer locked, full simulation
 *   'inventory' pointer unlocked, inventory panel open, world keeps running
 *
 * Construction is async (`Game.create`): it opens the save database,
 * restores or seeds the world, and synchronously prepares the spawn area
 * before the loop starts.
 */
export class Game {
  static async create(container) {
    loadSettings();

    const renderer = new Renderer(container);
    const audio = new AudioEngine();
    const menu = new Menu(audio);
    menu.showLoading('Loading world…');

    const save = new SaveManager();
    await save.open();
    const meta = await save.loadMeta();

    const seed = meta?.seed ?? ((Math.random() * 0x7fffffff) | 0);
    const world = new World(seed);
    if (meta?.time !== undefined) world.time = meta.time;

    const scene = new THREE.Scene();
    const atlas = new TextureAtlas();
    const materials = createTerrainMaterials(atlas.texture);
    const sky = new SkySystem(scene, materials.shared);
    const chunkManager = new ChunkManager(world, scene, atlas, materials, save);

    const input = new Input(renderer.canvas);
    const inventory = new Inventory();
    if (meta?.inventory) inventory.restore(meta.inventory);

    // Items that were on the cursor / in the craft grid when last saved.
    // New format: full stack objects (dur + ench preserved). Legacy format:
    // [id, count] tuples — still loadable.
    if (meta?.inventory?.loose) {
      for (const entry of meta.inventory.loose) {
        if (Array.isArray(entry)) inventory.add(entry[0], entry[1]);
        else inventory.addStack(entry);
      }
    }

    const aspect = window.innerWidth / window.innerHeight;
    const player = new Player(world, input, aspect);

    menu.showLoading('Generating terrain…');
    let spawnPoint;
    if (meta?.player?.pos) {
      await chunkManager.ensureSpawnArea(meta.player.pos[0], meta.player.pos[2], 1);
      player.restore(meta.player);
      spawnPoint = new THREE.Vector3().fromArray(meta.spawnPoint ?? meta.player.pos);
    } else {
      await chunkManager.ensureSpawnArea(8.5, 8.5, 1);
      player.spawn(8.5, 8.5);
      spawnPoint = player.position.clone();
    }

    const mode = meta?.mode === 'creative' ? 'creative' : 'survival';
    player.creative = mode === 'creative';

    // A save taken on the death screen stores health 0; entering play as a
    // frozen corpse would softlock. Respawn them now (their items were
    // already scattered when they died).
    if (player.dead) {
      await chunkManager.ensureSpawnArea(spawnPoint.x, spawnPoint.z, 1);
      player.respawn(spawnPoint);
    }

    // Restore furnaces and other block entities.
    if (meta?.blockEntities) {
      for (const [key, data] of meta.blockEntities) {
        world.blockEntities.set(key, reviveBlockEntity(data));
      }
    }

    const entityManager = new EntityManager(world, scene, atlas, chunkManager, audio);
    if (meta?.droppedItems) entityManager.restoreItems(meta.droppedItems);
    const mobManager = new MobManager(world, scene, audio, entityManager);
    const interaction = new Interaction({
      world,
      player,
      input,
      inventory,
      chunkManager,
      scene,
      atlas,
      audio,
      entityManager,
      mobs: mobManager,
    });

    // End-update systems.
    const weather = new Weather(scene, audio);
    if (meta?.weather) weather.restore(meta.weather);
    const particles = new Particles(scene, atlas);
    const hand = new HandView(atlas);
    hand.attach(player.camera);
    const fluids = new FluidSim(world, chunkManager);

    // Equipped armor (4 slots), restored from the save.
    const armor = { helmet: null, chest: null, legs: null, boots: null };
    if (meta?.armor) {
      for (const k of Object.keys(armor)) {
        if (meta.armor[k]) armor[k] = meta.armor[k];
      }
    }

    const game = new Game({
      renderer, audio, menu, save, world, scene, atlas, sky, chunkManager,
      input, inventory, player, mobManager, entityManager, interaction,
      weather, particles, hand, fluids, armor,
      mode, spawnPoint,
    });
    menu.show(meta ? 'Welcome back to Berkeley' : 'A new campus awaits — Go Bears!');
    return game;
  }

  constructor(deps) {
    Object.assign(this, deps);

    this.state = 'menu';
    this._expectInventory = false;
    this._inventoryGrid = '2x2';
    this._inventoryFurnace = null;
    // Set during the New-World wipe: blocks every save path so the
    // unload-time saves can't resurrect the deleted world.
    this._shuttingDown = false;

    this.hud = new Hud(this.inventory, this.atlas);
    this.hud.setSurvival(this.mode === 'survival');
    this.inventoryUI = new InventoryUI(this.inventory, this.atlas, this.audio);
    this.inventoryUI.armor = this.armor;
    this.inventoryUI.player = this.player;
    this.inventoryUI.onArmorChanged = () => this._recomputeArmor();
    this.inventoryUI.audioEnchant = () => this.audio.enchant();
    this.debug = new DebugOverlay();
    this.debug.setVisible(SETTINGS.showDebug);
    this.menu.setModeLabel(this.mode);

    // Compute initial armor defense.
    this._recomputeArmor();

    this.interaction.onOpenCraftingTable = () => this._openInventory('3x3');
    this.interaction.onOpenFurnace = (pos) => {
      const entity = this.world.getBlockEntity(...pos);
      if (entity?.type === 'furnace') this._openInventory('furnace', entity);
    };
    this.interaction.onOpenEnchant = () => this._openInventory('enchant');
    this.interaction.onOpenChest = (pos) => {
      let entity = this.world.getBlockEntity(...pos);
      if (!entity || entity.type !== 'chest') {
        // Defensive: a chest with no entity (e.g. legacy) gets a fresh one.
        entity = { type: 'chest', slots: new Array(27).fill(null) };
        this.world.setBlockEntity(...pos, entity);
      }
      this._openInventory('chest', entity);
    };
    this.interaction.onSleep = (x, y, z) => this._trySleep(x, y, z);
    this.interaction.onThrow = (kind, origin, dir) => this._throw(kind, origin, dir);
    this.mobManager._ctx.onAttackPlayer = (dmg, dir) => this.player.damage(dmg, dir);
    // Heart particles when an animal enters love mode / a baby is born.
    this.mobManager.onLove = (pos) => {
      this.particles.spawn(
        new THREE.Vector3(pos.x, pos.y + 1.0, pos.z), 6,
        { color: 0xff5b86, life: 0.8, speed: 1.2 }
      );
    };

    // ---- end-update hooks ----
    // FP hand swing + break particles + fluid placement.
    this.interaction.onSwing = () => this.hand.swing();
    this.interaction.onBreakParticles = (x, y, z, id) => this.particles.blockBreak(x, y, z, id);
    this.interaction.onFluidPlaced = (x, y, z, id) => this.fluids.addSource(x, y, z, id);

    // XP orbs → player; arrows → mobs/player; explosions → player.
    this.entityManager.onXpCollected = (amt) => this.player.addXp(amt);
    this.entityManager.getMobs = () => this.mobManager.mobs;
    this.entityManager.onExplodePlayer = (dmg, dir) => this.player.damage(dmg, dir);
    this.entityManager.onArrowHitPlayer = (dmg, dir) => this.player.damage(dmg, dir);
    this.entityManager.playerPosRef = this.player.position;

    // Audio/UI hooks: movement, blocks, damage, death.
    this.player.events.step = (id) => this.audio.footstep(BLOCKS[id]?.sound);
    this.player.events.land = () => this.audio.land();
    this.player.events.splash = () => this.audio.splash();
    this.player.events.hurt = () => {
      this.hud.damageFlash();
      this.audio.playerHurt();
    };
    this.player.events.death = () => this._onPlayerDeath();
    this.player.events.levelUp = () => this.audio.levelUp();
    this.interaction.events.broke = (id) => this.audio.blockBreak(BLOCKS[id]?.sound);
    this.interaction.events.placed = (id) => this.audio.blockPlace(BLOCKS[id]?.sound);

    // Keep the first-person hand showing the selected item.
    this._lastHandId = -1;
    this.inventory.onChange(() => {
      const sel = this.inventory.selected();
      const id = sel ? sel.id : 0;
      if (id !== this._lastHandId) {
        this._lastHandId = id;
        this.hand.setItem(id);
      }
    });
    this.hand.setItem(this.inventory.selected()?.id ?? 0);

    this.loop = new GameLoop({
      update: (dt) => this._update(dt),
      render: (delta, alpha) => this._render(delta, alpha),
      fixedTimestep: CONFIG.loop.fixedTimestep,
      maxSubSteps: CONFIG.loop.maxSubSteps,
    });

    this._wireEvents();
  }

  start() {
    this.loop.start();
  }

  // ---- state transitions ---------------------------------------------------

  _wireEvents() {
    const { input, menu, audio } = this;

    menu.onPlay = () => {
      if (this.state === 'dead') return;
      audio.init(); // first user gesture unlocks WebAudio
      input.requestPointerLock();
    };
    menu.onSave = () => this.saveWorld();
    menu.onNewWorld = () => this._newWorld();
    menu.onSettingsChanged = () => this._applySettings();
    menu.onToggleMode = () => this.setMode(this.mode === 'creative' ? 'survival' : 'creative');

    document.querySelector('#btn-respawn').addEventListener('click', () => {
      this.audio.uiClick();
      this._respawn();
    });

    input.onLockChange((locked) => {
      if (locked) {
        this.state = 'playing';
        this._expectInventory = false; // defensive: never leave it armed
        this.menu.hide();
        this.inventoryUI.close();
        this.hud.setPlaying(true);
      } else if (this.state === 'dead') {
        // Lock release triggered by death — the death screen owns the UI.
      } else if (this._expectInventory) {
        this._expectInventory = false;
        this.state = 'inventory';
        this.inventoryUI.open(this._inventoryGrid, this._inventoryFurnace);
        this._inventoryFurnace = null;
        this.hud.setPlaying(false);
      } else {
        this.state = 'menu';
        this.inventoryUI.close();
        this.menu.show('Paused');
        this.hud.setPlaying(false);
      }
    });

    input.onLockError(() => {
      // Pointer-lock cooldown after Esc: tell the player to click again.
      if (this.state === 'dead') return;
      this.state = 'menu';
      this.menu.show('One moment — click again to resume');
    });

    input.onKey((code, e) => this._onKey(code, e));
    input.onWheel((dir) => {
      if (this.state === 'playing') this.inventory.scrollHotbar(dir);
    });

    window.addEventListener('resize', () => {
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.player.setAspect(window.innerWidth / window.innerHeight);
    });

    // Persistence triggers. Autosave runs in EVERY state — paused-in-menu
    // is the safest moment to save (sim stopped, data stable), and a
    // browser/OS crash is exactly what autosave exists for. Only the
    // toast is suppressed over the menu (it has its own Save button).
    this._autosaveTimer = setInterval(() => {
      this.saveWorld();
      if (this.state !== 'menu') this.menu.flashSaveNote('Autosaved');
    }, CONFIG.save.autosaveSec * 1000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.saveWorld();
    });
    window.addEventListener('beforeunload', () => {
      this.saveWorld(); // best effort
    });
  }

  _onKey(code, e) {
    if (code === 'F3') {
      e.preventDefault();
      SETTINGS.showDebug = !SETTINGS.showDebug;
      saveSettings();
      this.debug.setVisible(SETTINGS.showDebug);
      return;
    }

    if (this.state === 'playing') {
      if (code === 'KeyE') {
        this._openInventory(this.mode === 'creative' ? 'creative' : '2x2');
      } else if (code === 'KeyF') this.player.toggleFly();
      else if (code === 'KeyQ') this._dropSelected();
      else if (code.startsWith('Digit')) {
        const d = Number(code.slice(5));
        if (d >= 1 && d <= 9) this.inventory.setHotbarIndex(d - 1);
      }
    } else if (this.state === 'inventory') {
      if (code === 'KeyE' || code === 'Escape') this._closeInventory();
    }
  }

  /** Q: toss one of the selected item in the look direction. */
  _dropSelected() {
    const stack = this.inventory.selected();
    if (!stack) return;
    const dropped = { id: stack.id, count: 1 };
    if (stack.dur !== undefined) dropped.dur = stack.dur;
    this.inventory.consumeSelected();

    const cam = this.player.camera;
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);
    const vel = dir.clone().multiplyScalar(6);
    vel.y += 2;
    this.entityManager.spawnItem(
      cam.position.x + dir.x * 0.4,
      cam.position.y - 0.2,
      cam.position.z + dir.z * 0.4,
      dropped, false, vel
    );
    this.audio.pop();
  }

  _openInventory(mode, furnace = null) {
    // Also require the lock to actually be held: after Esc the lock is
    // already gone while its lockchange event is still queued — arming
    // _expectInventory then would hijack the pending pause into the
    // inventory screen.
    if (this.state !== 'playing' || !this.input.pointerLocked) return;
    this._inventoryGrid = mode;
    this._inventoryFurnace = furnace;
    this._expectInventory = true;
    this.input.exitPointerLock(); // lockchange callback opens the UI
  }

  _closeInventory() {
    this.inventoryUI.close();
    // Re-lock; on cooldown the error handler will surface the menu.
    this.input.requestPointerLock();
  }

  // ---- modes & death ----------------------------------------------------------

  setMode(mode) {
    this.mode = mode;
    this.player.creative = mode === 'creative';
    if (!this.player.creative && this.player.fly) this.player.fly = false;
    this.hud.setSurvival(mode === 'survival');
    this.menu.setModeLabel(mode);
    this.saveWorld();
  }

  /** Recompute total armor defense from the equipped pieces. */
  _recomputeArmor() {
    let pts = 0;
    for (const slot of ['helmet', 'chest', 'legs', 'boots']) {
      const stack = this.armor[slot];
      if (!stack) continue;
      const a = armorOf(stack.id);
      if (a) pts += a.points;
    }
    this.player.armorPoints = pts;
  }

  /** Sleep in a bed at night: fast-forward to dawn and set the spawn point. */
  _trySleep(x, y, z) {
    const t = this.world.time;
    const isNight = t > 0.75 || t < 0.2;
    if (!isNight) {
      this.menu.flashSaveNote('You can only sleep at night');
      return;
    }
    // New spawn point at the bed.
    this.spawnPoint.set(x + 0.5, y + 1, z + 0.5);
    const overlay = document.querySelector('#sleep-overlay');
    overlay?.classList.remove('hidden');
    overlay?.classList.add('fading');
    setTimeout(() => {
      this.world.time = 0.0; // dawn
      // Burn off lingering hostiles in daylight handles itself.
      setTimeout(() => {
        overlay?.classList.remove('fading');
        setTimeout(() => overlay?.classList.add('hidden'), 600);
      }, 200);
    }, 650);
    this.audio.uiClick();
  }

  /** Throw an egg or ender pearl as a small projectile entity. */
  _throw(kind, origin, dir) {
    // Reuse the arrow entity machinery with no damage; on landing, eggs
    // sometimes spawn a chicken, pearls teleport the player. We approximate
    // with an immediate effect for simplicity + reliability.
    if (kind === 'pearl') {
      // Teleport to where the look ray hits, up to reach*5.
      const hit = this.world.raycast(origin, dir, 32);
      if (hit) {
        this.player.position.set(hit.x + 0.5, hit.y + hit.ny + 1.0, hit.z + 0.5);
        this.player.velocity.set(0, 0, 0);
        this.player.damage(2); // pearl fall damage flavor
        this.audio.pop();
      }
      return;
    }
    if (kind === 'egg') {
      // ~12% chance to hatch a chicken where it lands.
      const hit = this.world.raycast(origin, dir, 24);
      const px = hit ? hit.x + 0.5 : origin.x + dir.x * 6;
      const py = hit ? hit.y + 1 : origin.y;
      const pz = hit ? hit.z + 0.5 : origin.z + dir.z * 6;
      this.particles.spawn(new THREE.Vector3(px, py, pz), 6, { life: 0.5, speed: 2 });
      if (Math.random() < 0.12 && this.world.isReadyAt(px, pz)) {
        // Lazy import avoided: ask MobManager to spawn via a small helper.
        this.mobManager.spawnChickenAt?.(px, py, pz);
      }
    }
  }

  _onPlayerDeath() {
    this.state = 'dead';
    this._expectInventory = false;
    this.inventoryUI.close();

    // Scatter the inventory where the player fell.
    const p = this.player.position;
    for (const stack of this.inventory.drainAll()) {
      this.entityManager.spawnItem(p.x, p.y + 1, p.z, stack);
    }

    this.input.exitPointerLock();
    this.hud.setPlaying(false);
    document.querySelector('#death-screen').classList.remove('hidden');
    this.saveWorld();
  }

  async _respawn() {
    document.querySelector('#death-screen').classList.add('hidden');
    this.menu.showLoading('Respawning…');
    await this.chunkManager.ensureSpawnArea(this.spawnPoint.x, this.spawnPoint.z, 1);
    this.player.respawn(this.spawnPoint);
    this.state = 'menu';
    this.menu.show('Back at spawn');
    this.input.requestPointerLock();
  }

  // ---- persistence -----------------------------------------------------------

  saveWorld() {
    if (this._shuttingDown) return;

    const inventory = this.inventory.serialize();
    // Stacks on the cursor / in the craft grid live only inside the UI;
    // without this they'd vanish from a save taken mid-craft.
    inventory.loose = this.inventoryUI.pendingStacks();

    const meta = {
      version: 3,
      seed: this.world.seed,
      time: this.world.time,
      mode: this.mode,
      spawnPoint: this.spawnPoint.toArray(),
      player: this.player.serialize(),
      inventory,
      armor: this.armor,
      weather: this.weather.serialize(),
      blockEntities: [...this.world.blockEntities.entries()],
      droppedItems: this.entityManager.serializeItems(),
    };
    this.save.saveMeta(meta).catch((err) => console.warn('Meta save failed', err));
    for (const chunk of this.world.chunks.values()) {
      if (chunk.modified && chunk.state >= ChunkState.GENERATED) {
        // Optimistically clear the flag, restore it if the commit fails so
        // the next autosave retries instead of silently dropping edits.
        chunk.modified = false;
        this.save.saveChunk(chunk.key, chunk.blocks).catch((err) => {
          chunk.modified = true;
          console.warn(`Chunk ${chunk.key} save failed — will retry`, err);
        });
      }
    }
  }

  async _newWorld() {
    this._shuttingDown = true; // no save may run past this point
    clearInterval(this._autosaveTimer);
    this.menu.showLoading('Deleting world…');
    try {
      await this.save.clearAll();
    } finally {
      location.reload();
    }
  }

  _applySettings() {
    this.audio.applyVolumes();
    this.debug.setVisible(SETTINGS.showDebug);
    // Render distance & fog adapt automatically (read every frame);
    // FOV eases in via Player.updateLook.
  }

  // ---- frame routing ----------------------------------------------------------

  _update(dt) {
    if (this.state === 'menu') return; // hard pause

    this.world.time = (this.world.time + dt / SETTINGS.dayLengthSec) % 1;
    const daylight = daylightAt(this.world.time);

    if (this.state === 'playing') this.player.update(dt);

    this.mobManager.update(dt, {
      playerPos: this.player.position,
      daylight,
      playerDead: this.player.dead,
      playerCreative: this.player.creative,
    });
    this.entityManager.update(
      dt, this.player.position, this.inventory, !this.player.dead
    );

    // Flowing fluids.
    this.fluids.update(dt);

    // Furnaces smelt even while you're away from them; award smelting XP.
    let furnaceChanged = false;
    for (const entity of this.world.blockEntities.values()) {
      if (entity.type === 'furnace') {
        const before = entity._produced ?? (entity.output?.count ?? 0);
        // Capture the input id BEFORE the tick — a completed smelt nulls
        // entity.input on the same tick it grows the output.
        if (entity.input) entity._lastInput = entity.input.id;
        if (tickFurnace(entity, dt)) {
          furnaceChanged = true;
          const out = entity.output?.count ?? 0;
          // Output grew → a smelt completed this tick. Bank fractional XP and
          // award whole levels as they accumulate (so 0.35-per-food adds up).
          if (out > before) {
            const xp = SMELT_XP[entity._lastInput] ?? 0.1;
            this._smeltXpFrac = (this._smeltXpFrac ?? 0) + xp;
            const whole = Math.floor(this._smeltXpFrac);
            if (whole > 0) {
              this._smeltXpFrac -= whole;
              this.player.addXp(whole);
            }
          }
        }
        entity._produced = entity.output?.count ?? 0;
      } else if (entity.type === 'crop') {
        // Crops mature over real time (and with bone meal in Interaction).
        entity.age = Math.min(7, (entity.age ?? 0) + dt * 0.06);
      }
    }
    if (furnaceChanged && this.inventoryUI.isOpen && this.inventoryUI.mode === 'furnace') {
      this.inventoryUI.render();
    }

    this.audio.ambientTick(dt, daylight);
  }

  _render(delta, alpha) {
    const playing = this.state === 'playing' && this.input.pointerLocked;
    this.player.updateLook(delta, alpha, playing);
    this.interaction.update(delta, playing);

    // Chunk streaming is budgeted per RENDERED frame — running it in the
    // fixed update would multiply the budget by up to maxSubSteps during
    // slow frames, amplifying exactly the hitches it exists to prevent.
    if (this.state !== 'menu') {
      this.chunkManager.update(this.player.position);
    }

    // Weather (rain/snow) tied to the player's biome.
    const biome = this.chunkManager.generator.biomeAt(
      Math.floor(this.player.position.x), Math.floor(this.player.position.z)
    );
    if (this.state !== 'menu') {
      this.weather.update(delta, this.world.time, this.player.camera.position, biome);
    }

    this.sky.update(
      this.world.time,
      this.state === 'menu' ? 0 : delta,
      this.player.position,
      this.player.isEyeUnderwater(),
      this.weather.skyDim
    );

    // Particles + first-person hand.
    if (this.state !== 'menu') {
      this.particles.update(delta);
      this.hand.update(delta);
    }

    this.renderer.render(this.scene, this.player.camera);

    if (this.mode === 'survival') this.hud.updateStats(this.player);

    if (this.debug.visible) {
      this.debug.update(delta, {
        pos: this.player.position,
        chunk: this.player.chunkCoords(),
        time: this.world.time,
        chunks: this.chunkManager.stats,
        mobs: this.mobManager.mobs.length,
        info: this.renderer.info,
      });
    }
  }
}

/** Same curve SkySystem uses — daylight factor for sounds & mob AI. */
function daylightAt(time) {
  const sunEl = Math.sin((time - 0.25) * Math.PI * 2);
  const t = Math.max(0, Math.min(1, (sunEl + 0.08) / 0.26));
  return t * t * (3 - 2 * t);
}

/** Saved block entities arrive as plain JSON; ensure expected fields. */
function reviveBlockEntity(data) {
  if (data?.type === 'furnace') {
    return {
      type: 'furnace',
      input: data.input ?? null,
      fuel: data.fuel ?? null,
      output: data.output ?? null,
      burnLeft: data.burnLeft ?? 0,
      burnTotal: data.burnTotal ?? 0,
      cook: data.cook ?? 0,
      // Baseline the XP tracking to the saved state so the first post-reload
      // tick doesn't re-count already-smelted output as a fresh smelt.
      _produced: data.output?.count ?? 0,
      _lastInput: data.input?.id,
    };
  }
  if (data?.type === 'crop') {
    return { type: 'crop', age: data.age ?? 0 };
  }
  if (data?.type === 'chest') {
    const slots = Array.isArray(data.slots) ? data.slots.slice(0, 27) : [];
    while (slots.length < 27) slots.push(null);
    return { type: 'chest', slots };
  }
  return data;
}
