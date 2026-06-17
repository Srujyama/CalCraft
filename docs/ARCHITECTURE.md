# VoxelCraft Architecture

This document describes how every system fits together. File paths are
relative to `src/`.

## End Update (v3)

The End Update layers a large feature set on top of v2. Highlights and where
they live:

- **Biomes** (`world/Biome.js`): a `BiomeSampler` classifies each column from
  two low-frequency noise fields (temperature, humidity) plus elevation →
  one of plains/forest/desert/savanna/snowy/mountains/beach/ocean. Each biome
  carries surface block, tint key, and vegetation/tree weights. The dominant
  biome of a chunk (its centre column) is stored on `chunk.biome`.
- **Biome tinting** (`world/Tint.js` + a new `aColor` vertex attribute): grass
  and leaves are drawn neutral grey-green in the atlas and multiplied by a
  per-vertex colour at mesh time (`ChunkMesher` resolves `tintColor(id, biome)`).
  Wool carries a fixed tint baked into its block def. The terrain shader gained
  `attribute vec3 aColor` and multiplies it into the fragment colour.
- **New geometry classes** (`world/ChunkMesher.js`): besides greedy cubes and
  torch posts, the mesher now emits **cross billboards** (flowers, saplings,
  tall grass, wheat — double-winded so both faces show in the cutout opaque
  pass), **thin snow layers**, and meshes **lava** alongside water in the
  transparent fluid pass.
- **70+ blocks / deep item set** (`world/Block.js`): ids are appended, never
  renumbered (save-format stable). Block defs gained `render`, `tint`,
  `liquid`, `contactDamage`, `flammable`, `needsSupport`, `dropCount`. Tools
  span 5 tiers (wood→diamond) plus hoes/shears/bow; armor items carry an
  `{armor}` table; foods/materials fill out the rest.
- **Experience & enchanting** (`items/Enchanting.js`, `player/Player.js`):
  `player.level`/`xpProgress` with `addXp()`/`spendLevels()`; XP orbs are a new
  `EntityManager` entity granted by ore mining, smelting and kills. An
  enchanting table (`InventoryUI` `enchant` mode) rolls Efficiency / Unbreaking
  / Sharpness / Protection / Fortune onto a held item for levels + lapis;
  `applyEnchantStats()` feeds `breakTime`, `attackDamage`, durability loss and
  drops.
- **Armor** (`Game._recomputeArmor`, `Player.damage`): four equip slots in the
  inventory UI; total defense points reduce incoming damage (~4%/point, capped).
- **Mobs** (`entities/`): passive **Cow/Sheep/Chicken** and hostile
  **Skeleton/Creeper/Spider** extend the same `Mob` base as Pig/Zombie.
  `MobManager` spawns from weighted day/night tables and bridges new AI hooks
  (`onShootArrow`, `onLayEgg`, `onExplode`) to `EntityManager`.
- **Projectiles & explosions** (`entities/EntityManager.js`): arrows (player &
  mob), and a spherical block-destroying `explode()` (creepers) that drops a
  fraction of broken blocks and damages the player by proximity.
- **Fluids** (`world/FluidSim.js`): a bounded cellular flow for placed
  water/lava (down-first, surface-hugging sideways spread with a per-cell depth
  budget and per-tick cell cap); water + lava forge cobblestone/obsidian.
- **Beds / farming** (`player/Interaction.js`, `Game._trySleep`): sleep skips
  to dawn and sets spawn; a hoe tills farmland, seeds plant wheat (a `crop`
  block entity that matures over time or via bone meal).
- **Weather & sky** (`render/Weather.js`, `render/SkySystem.js`): a single
  `THREE.Points` rain/snow field tied to the player's biome, dimming the sky
  and firing thunder; `SkySystem` gained a star dome and a moon that fade with
  daylight, and takes a `weatherDim` factor.
- **Juice** (`render/HandView.js`, `render/Particles.js`): a first-person
  held-item view (a child of the camera, depth-test-off) that swings on
  mine/attack/place, and block-break particle bursts textured from each block's
  icon.
- **Save meta v3**: adds armor, weather, XP/level (in the player blob), `ench`
  on inventory stacks, and a `crop` block-entity type. v1/v2 saves load with
  sensible defaults.

## Survival Update (v2)

On top of the base game below, the Survival Update adds:

- **Game modes** (`Game.mode`, persisted): *survival* (health, hunger,
  air, timed mining, drops, death) and *creative* (flight, instant break,
  infinite items via the palette, no stats). Toggle in the menu.
- **Dual-channel lighting** (`world/LightEngine.js`): each light byte
  packs sky light in the high nibble and block light (torch luminance 14,
  BFS-spread) in the low nibble. The mesher emits `aSky`/`aBlockLight`
  attributes; the shader uses `max(sky * dayFactor, block)`, so torch
  light ignores the day/night cycle. Torches render as custom post
  geometry, not cubes.
- **Tools & timed mining** (`world/Block.js` tables +
  `player/Interaction.js`): per-block hardness and best-tool class;
  `breakTime = hardness * (correct ? 1.5/speed : 5)`. Pickaxe-class
  blocks need a pickaxe to drop (iron ore needs stone tier+). Tools carry
  durability in their stack (`{id, count, dur}`), never stack, and break
  with a snap. A 4-stage crack overlay tracks mining progress.
- **Combat**: view-ray vs mob AABB picks attack targets within reach;
  damage by held item (swords strongest), knockback, red hurt-flash via
  per-mob cloned materials. Pigs flee when hurt and drop porkchops;
  zombies (night spawns) chase via A* with a direct-shamble fallback,
  melee the player, and burn off in daylight.
- **World entities** (`entities/EntityManager.js`): dropped items are
  billboard sprites with physics, magnetized to the player; unsupported
  sand/gravel converts to falling-block entities that re-solidify where
  they land (`onBlockChanged` hook after every edit).
- **Furnaces** (`items/Furnace.js` + `World.blockEntities`): per-position
  block-entity data (input/fuel/output/burn/cook), ticked every fixed
  step even while closed, persisted in the save meta. Smelting: iron,
  glass, stone, cooked porkchop, charcoal. Fuel: coal, planks, sticks,
  wood.
- **Player stats** (`player/Player.js`): 20 HP, 20 hunger (exhaustion
  from sprinting/jumping drains it; ≥18 regenerates HP, 0 starves), 12 s
  of air with drowning damage, fall damage past 3.2 blocks (apex
  tracking), 0.5 s i-frames, death → inventory scatters as item entities
  → respawn at the world spawn point. Sneak (Alt) slows movement, lowers
  the eye, and edge-guards against walking off ledges.
- **Save meta v2**: adds mode, spawnPoint, blockEntities, player stats,
  tool durability in inventory slots. v1 saves load with survival
  defaults.

## Layering

```
core/Game.js  ──────────── composition root, state machine, update routing
 ├─ core/GameLoop.js       fixed-timestep simulation + per-frame render
 ├─ core/Input.js          keys, mouse buttons, wheel, pointer lock
 ├─ core/SaveManager.js    IndexedDB persistence (meta + RLE chunk data)
 ├─ core/AudioEngine.js    WebAudio synthesis (no audio files)
 ├─ core/physics.js        shared AABB-vs-voxel collision (player + mobs)
 ├─ render/Renderer.js     WebGLRenderer wrapper
 ├─ render/SkySystem.js    day/night: sun, sky/fog palette, light levels
 ├─ render/TerrainMaterial.js  custom ShaderMaterial (atlas + light + fog)
 ├─ world/…                voxel data, generation, lighting, meshing
 ├─ player/…               player controller + block interaction
 ├─ entities/…             mobs, AI, A* pathfinding
 ├─ items/…                inventory + crafting
 └─ ui/…                   DOM HUD: hotbar, inventory, menus, debug
```

## World data

- **Blocks** (`world/Block.js`): `Uint8` ids. 0=air, 1=grass, 2=dirt,
  3=stone, 4=sand, 5=wood log, 6=leaves, 7=water, 8=planks,
  9=crafting table, 10=stone bricks, 11=sandstone, 12=bookshelf.
  Item-only ids start at 100 (stick). The registry maps each id to
  texture tiles (top/side/bottom), opacity (0 air, 1 leaves, 2 water,
  15 solid), drops, and sound material.
- **Chunk** (`world/Chunk.js`): a 16×64×16 column. `blocks` and `light`
  are flat `Uint8Array`s indexed `(x*16+z)*64+y`. Flags: `state`
  (loading → generated → lit → ready), `modified` (needs saving).
- **World** (`world/World.js`): `Map<"cx,cz", Chunk>` plus world-space
  `getBlock/setBlock/getLight/setLight`, surface queries, and a DDA
  voxel raycast (Amanatides–Woo) used for block targeting.
- **ChunkManager** (`world/ChunkManager.js`): drives infinite streaming.
  Each frame, chunks inside `renderDistance` of the player are advanced
  one stage (load-from-save → generate → light → mesh) under a
  millisecond budget, nearest first. Chunks far outside the radius are
  saved (if modified), disposed, and dropped. Block edits enqueue an
  immediate remesh of the touched chunk plus border neighbors.

## Terrain generation (`world/TerrainGenerator.js`)

Seeded simplex noise (`world/Noise.js`, Gustavson's public-domain
implementation + mulberry32 PRNG):

- height = 26 (sea level) + continents(0.004 freq) + hills(0.02) +
  roughness(0.09), clamped to [3, 52].
- Surface: grass above shore, sand at/below shore+1, bare stone above
  y≈44 (mountains). Dirt 3 deep, stone below, water fills to sea level.
- Caves: 3D simplex > 0.6 carves air, only under land columns.
- Trees: per-column deterministic hash decides placement; chunks scan a
  3-block margin beyond their borders and stamp only the blocks that
  fall inside them, so trees cross chunk boundaries seamlessly.

## Lighting (`world/LightEngine.js`)

Sky light only (no torches): per chunk, sunlight descends each column at
level 15, attenuated by opacity (water −2, leaves −1, solid → 0); then a
6-way BFS spreads light laterally (−1 per step − opacity), crossing
chunk borders through world setters and marking touched neighbors for
remesh. A relight runs on generation and on every block edit (plus the
adjacent chunk when the edit is within 2 blocks of a border). Removal
of light is handled by full chunk relight rather than incremental
unlighting — ~2 ms per chunk, only on edits.

Day/night does NOT relight: the mesher bakes `skyLight/15` into a vertex
attribute and the terrain shader multiplies it by a `uDayLight` uniform
that `SkySystem` animates. Vertex AO + per-face directional shading are
baked into a second attribute.

## Meshing (`world/ChunkMesher.js`)

Greedy meshing (0fps algorithm): for each of 6 face directions, build a
2D mask per slice where each cell holds (tile, light, 4×AO); merge
equal rectangles into single quads. UVs are emitted in tile units
(`fract()` in the shader tiles the atlas texture across merged quads, so
greedy merging works with a texture atlas). Faces are emitted only when
the neighbor is non-opaque (face culling); water skips water–water
faces and drops its top surface by 0.1 under air for a shoreline lip.
Missing neighbor chunks count as opaque so no wall flashes at the
streaming frontier (the chunk remeshes when the neighbor arrives).
Each chunk produces an opaque mesh (leaves use alpha-discard cutout)
and a transparent water mesh. Frustum culling is per-chunk via three.js
bounding spheres.

## Rendering (`render/TerrainMaterial.js`)

One custom ShaderMaterial pair (opaque + water) sharing uniforms:
atlas sampler (nearest, no mips), `uDayLight`, `uAmbient`, `uTime`
(water UV scroll), fog (color/near/far, matched to the sky each frame).
Vertex attributes: position, tile-local uv, tile offset, shade (face
direction × AO), light (sky 0..1). The texture atlas itself is drawn
procedurally onto a canvas at startup (`world/TextureAtlas.js`) — the
project ships zero binary assets.

## Player (`player/Player.js`, `core/physics.js`)

Feet-anchored AABB 0.6×1.8, eye at +1.62. Fixed-step physics: gravity
28, jump 8.8, walk 4.3, sprint 6.5 (Shift, with FOV kick), water swim
with drag and buoyancy. Collision = axis-separated move-and-clamp
against solid voxels (X, Z, then Y), shared with mobs. `F` toggles fly
mode (the Phase 1 fly controls). Physics is skipped while the standing
chunk is still loading.

## Interaction (`player/Interaction.js`)

DDA raycast 5 m from the eye (water ignored). Left mouse breaks (with
hold-repeat), right mouse places the selected hotbar block into the
face-adjacent cell (rejected if it would intersect the player or a
mob). A wireframe highlight box shows the target. Grass drops dirt;
everything else drops itself.

## Inventory & crafting (`items/`)

36 slots (9 hotbar + 27), stacks of 64. DOM UI: hotbar always visible
(1–9 / wheel to select); `E` opens the inventory panel with a 2×2
crafting grid — right-clicking a placed crafting table opens the same
panel with a 3×3 grid. Click/right-click/shift-click slot semantics
follow Minecraft. Recipes (`items/Crafting.js`) are shaped (translation
invariant) or shapeless: log→4 planks, 2 planks→4 sticks, 2×2 planks→
crafting table, 2×2 stone→4 stone bricks, 2×2 sand→sandstone,
3×3 planks-ring+planks-center… see RECIPES for the full list.

## Persistence (`core/SaveManager.js`)

IndexedDB `voxelcraft`: store `meta` (seed, time of day, player
transform, inventory) + store `chunks` (RLE-compressed block arrays,
only chunks ever modified). Autosave every 20 s, on tab hide, and on
chunk unload; "Save" button in the pause menu. "New world" wipes the DB
and reloads. Settings live separately in localStorage.

## Day/night (`render/SkySystem.js`)

`world.time` ∈ [0,1), full cycle default 600 s. Sun elevation drives a
`daylight` factor → sky/fog color palette (night/sunrise/day/sunset),
directional + hemisphere light intensity, and the terrain `uDayLight`
uniform. Mobs/player props are lit by the scene lights.

## Mobs (`entities/`)

Pigs: procedurally textured box-model (body/head/legs, animated walk).
Spawned on grass within 12–24 m of the player (population cap, despawn
beyond 40 m). AI: idle ↔ wander via A* (`Pathfinder.js`) over walkable
voxel cells (solid below, 2-high clearance, step up 1, drop ≤ 3),
following waypoints with the shared AABB physics (jumps at steps).
Curious: nearby players get looked at; occasional synthesized oinks.

## Audio (`core/AudioEngine.js`)

Pure WebAudio synthesis: filtered-noise footsteps/break/place keyed to
block material, UI clicks, wind ambience, daytime bird chirps, night
crickets, pig oinks. AudioContext unlocks on the first click (the
click-to-play gesture). Master/ambience volumes in settings.

## Game states (`core/Game.js`)

`menu` (start/pause, unlocked, sim paused) · `playing` (locked) ·
`inventory` (unlocked, sim runs, world visible). Esc always exits
pointer lock → menu; `E` toggles inventory; clicking the canvas
re-locks. Settings changes apply live (render distance, FOV,
sensitivity, volumes, day length, debug overlay/F3).
