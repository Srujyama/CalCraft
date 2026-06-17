# CalCraft 🐻 — Go Bears!

A complete Minecraft-inspired voxel game built from scratch with
**JavaScript, Three.js, and Vite**, themed after **UC Berkeley** (Berkeley
Blue + California Gold). Runs in any modern browser at 60 FPS. No binary
assets: every texture is drawn procedurally onto a canvas and every sound is
synthesized with WebAudio at runtime.

![Phases complete](https://img.shields.io/badge/phases-10%2F10-brightgreen)
![End update](https://img.shields.io/badge/end%20update-shipped-blueviolet)
![Cal](https://img.shields.io/badge/UC-Berkeley-003262)

## Features

- **Survival & Creative modes** (toggle in the menu, saved per world)
- **Biomes**: plains, forest, desert, savanna, snowy tundra, mountains,
  beaches & oceans — each with biome-tinted grass/foliage (per-vertex
  colormap, like Minecraft), its own surface blocks, trees (oak/birch/
  spruce), flowers, tall grass, cacti and dead bushes
- Infinite procedurally generated world (seeded simplex noise: continents,
  hills, caves, **coal/iron/gold/diamond/redstone/lapis ore veins**,
  **lava lakes** in deep caves, **bedrock** floor, clay banks) streamed in
  16×64×16 chunks; trees and decorations cross chunk borders
- **70+ block types** (wool in 16 colors, ice, snow layers, obsidian,
  glowstone, pumpkins/jack-o'-lanterns, melons, bricks, sponge, storage
  blocks…) + a deep item set: tools across **5 tiers** (wood→diamond),
  hoes, shears, flint & steel, **bow & arrows**, **buckets**, beds, food
- Optimized meshing: face culling, **greedy meshing**, cross-quad plants,
  thin snow layers, per-chunk frustum culling, time-budgeted pipeline
- **Two-channel lighting**: BFS sky light scaled by time of day + block
  light (torches, glowstone, jack-o'-lanterns) with per-vertex AO
- Survival: **health, hunger, drowning, fall damage, lava/fire & cactus
  damage**, death & respawn, **armor** (4 slots, leather→diamond) with
  damage reduction, item drops, **timed mining** with tool tiers,
  durability, crack animation
- **Experience & enchanting**: XP orbs from mining ores, smelting and
  kills; an **enchanting table** that rolls Efficiency / Unbreaking /
  Sharpness / Protection / Fortune (consuming levels + lapis)
- **Furnaces with smelting** (iron, gold, glass, charcoal, bricks, cooked
  meats), burning while you wander off; contents persist
- **Combat & mobs**: melee with knockback + a charged **bow**;
  passive **pigs, cows, sheep (shearable), chickens (lay eggs)** that you can
  **breed** with wheat/seeds (love hearts → babies that grow up);
  hostile **zombies, skeletons (shoot arrows), spiders, creepers
  (explode and destroy terrain)**
- **TNT** (gunpowder + sand) — ignite with flint & steel, fuse, explode, and
  chain-detonate neighboring TNT — and **chests** (a 27-slot storage block
  that persists and spills its contents when broken)
- **Buckets & flowing fluids** (scoop/place water & lava, simple flow
  sim; water + lava forge cobblestone/obsidian), **beds** (sleep through
  the night, set spawn), **farming** (hoe → farmland, plant & grow wheat,
  bake bread, bone-meal growth)
- **Weather**: biome-aware rain & snow with sky dimming and thunder;
  **stars and a moon** at night
- **First-person hand/held-item view** that swings on mine/attack/place,
  plus **block-break particle bursts**
- Falling sand & gravel, glass, sneaking with ledge guard (Alt)
- Creative: flight, instant breaking, infinite items via a search palette
- Inventory + hotbar + Minecraft-style crafting (2×2 and 3×3 at a table)
- World persistence to IndexedDB (RLE chunks, block entities, armor, XP,
  weather, autosave)
- Day/night cycle driving sky/fog palette, sun/moon/stars, mob spawning,
  and terrain brightness
- Synthesized sound for everything: steps, mining, combat, eating,
  mob calls (moo/baa/cluck/groan/rattle/hiss), explosions, bow twang,
  rain, thunder, level-up — no audio files
- Settings menu: render distance, FOV, sensitivity, volumes, day length

## Running

```bash
npm install
npm run dev      # dev server, usually http://localhost:5173
npm run build    # production build into dist/
npm run preview  # serve the production build
```

Works in Chrome, Firefox, Edge, and Safari (WebGL2 required).

## Controls

| Input | Action |
| --- | --- |
| Click / Play | Capture mouse and play |
| Mouse | Look |
| W A S D | Move |
| Space | Jump (hold in water to swim up) |
| Shift | Sprint |
| Alt | Sneak (slow, won't fall off edges) |
| Left click | Mine block (hold) / attack mob |
| Right click | Place · use table/furnace/enchant table · eat · fill bucket · till with hoe · shear sheep · sleep in bed |
| Hold right (bow) | Draw the bow; release to fire an arrow |
| 1–9 / wheel | Select hotbar slot |
| Q | Drop the selected item |
| E | Inventory (creative: item palette); armor + craft grid |
| F | Toggle fly (creative mode only) |
| F3 | Debug overlay |
| Esc | Pause menu |

## Project structure

```
mc/
├── index.html                  # Page shell: canvas, HUD, inventory, menu
├── docs/ARCHITECTURE.md        # How every system works (read this!)
└── src/
    ├── main.js                 # Boot; error screen on WebGL failure
    ├── config.js               # Engine constants + persisted user settings
    ├── core/
    │   ├── Game.js             # Composition root, state machine
    │   ├── GameLoop.js         # Fixed-timestep sim + per-frame render
    │   ├── Input.js            # Keys, mouse, wheel, pointer lock
    │   ├── physics.js          # Shared AABB-vs-voxel collision
    │   ├── AudioEngine.js      # WebAudio synthesis (all sounds)
    │   └── SaveManager.js      # IndexedDB + RLE chunk compression
    ├── world/
    │   ├── Block.js            # Block/item registry
    │   ├── Chunk.js            # 16x64x16 data column
    │   ├── World.js            # Chunk map, block/light access, raycast
    │   ├── Noise.js            # Seeded simplex noise + hashes
    │   ├── TerrainGenerator.js # Heightmap, caves, water, trees
    │   ├── LightEngine.js      # Sky-light BFS
    │   ├── ChunkMesher.js      # Greedy meshing + AO + light baking
    │   ├── ChunkManager.js     # Streaming pipeline + budgets
    │   └── TextureAtlas.js     # Procedural texture atlas + item icons
    ├── render/
    │   ├── Renderer.js         # WebGLRenderer wrapper
    │   ├── TerrainMaterial.js  # Custom atlas/light/fog shaders
    │   └── SkySystem.js        # Day/night sky, sun, fog
    ├── player/
    │   ├── Player.js           # Movement, swimming, fly, camera
    │   └── Interaction.js      # Raycast targeting, break/place
    ├── entities/
    │   ├── Pathfinder.js       # A* over walkable voxels
    │   ├── Mob.js              # Pig model, physics, AI states
    │   └── MobManager.js       # Spawning/despawning
    ├── items/
    │   ├── Inventory.js        # 36 slots, stacks, quick-move
    │   └── Crafting.js         # Recipes + shaped/shapeless matcher
    └── ui/
        ├── Hud.js              # Crosshair + hotbar
        ├── InventoryUI.js      # Inventory & crafting panel
        ├── Menu.js             # Pause/settings menus
        └── DebugOverlay.js     # F3 diagnostics
```

## Performance notes

- Greedy meshing cuts terrain vertex counts ~5-10x vs naive culled cubes.
- Chunk generate/light/mesh work is budgeted (6 ms/frame, nearest first),
  so streaming never hitches the frame.
- Three.js frustum-culls each chunk mesh via its bounding sphere.
- Lighting is baked per-vertex; day/night is a single uniform update, not
  a relight.
- Geometry is disposed on chunk unload — GPU memory stays bounded while
  you travel.

## Saved data

- World (seed, time, player, inventory, edited chunks): IndexedDB
  `voxelcraft`. "New World" in the menu wipes it.
- Settings: localStorage `voxelcraft.settings`.
