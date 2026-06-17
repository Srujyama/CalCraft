# End Update — "have all features, go crazy"

Implemented every staple that was previously listed as out-of-scope, plus a
generous "end update" feature set. Built in coherent layers (foundation →
systems → integration → adversarial verification → fixes), verified by a clean
`vite build`, headless runtime tests in-browser, and a 19-agent adversarial
review (7 confirmed bugs found and fixed).

## Shipped

- [x] **Biomes** — plains/forest/desert/savanna/snowy/mountains/beach/ocean
  with biome-tinted grass & foliage (new `aColor` vertex attribute), per-biome
  surfaces, trees (oak/birch/spruce), flowers, tall grass, cacti, dead bushes.
- [x] **Block-break particles** — icon-textured dust bursts, per-sprite fade.
- [x] **Hand / held-item view** — first-person model that swings on
  mine/attack/place.
- [x] **Buckets & flowing water/lava** — scoop/place fluids; bounded flow sim;
  water + lava forge cobblestone/obsidian.
- [x] **Beds & sleeping** — sleep through the night, skip to dawn, set spawn.
- [x] **XP** — orbs from ore mining, smelting and kills; HUD bar + levels.
- [x] **Enchanting** — table UI rolls Efficiency/Unbreaking/Sharpness/
  Protection/Fortune for levels + lapis; stats feed mining/combat/durability.
- [x] **More biomes** — see above (8 total).
- [x] **Armor** — leather/iron/diamond/gold sets, 4 equip slots, damage cut.
- [x] **Bow & arrows** — charged shots; mob arrows (skeletons).
- [x] **New mobs** — cow, sheep (shearable), chicken (eggs), skeleton, creeper
  (explodes & destroys terrain), spider.
- [x] **Weather** — biome-aware rain/snow, sky dimming, thunder.
- [x] **Stars & moon** at night.
- [x] **Ores & blocks** — gold/diamond/redstone/lapis ore, obsidian, bedrock,
  clay, bricks, glowstone, pumpkins/jack-o'-lanterns, melons, ice/packed ice,
  snow, sponge, 16 wool colours, storage blocks, +5 tool tiers, hoes, shears.
- [x] **Farming** — hoe → farmland, plant/grow wheat, bake bread, bone meal.

## Follow-up round ("keep it going")

- [x] **Verified the live play loop** end-to-end by driving the real `window.game`
  instance headlessly (bypassing the un-automatable pointer lock): block
  edits, mining→XP orbs, armor damage reduction, lava→fire, all 6 mobs
  ticking, arrows, explosions, fluids, enchanting, sleep, save — zero errors.
- [x] **TNT** — gunpowder+sand recipe; flint & steel primes it; primed-TNT
  entity falls/blinks/fuses then explodes; explosions chain-detonate nearby
  TNT. Verified: full prime→explode cycle, terrain destruction, chaining.
- [x] **Chests** — 8-plank recipe; a `chest` block-entity with 27 slots and a
  dedicated inventory panel (shift-click routing both ways); contents persist
  in the save and spill as drops when broken/exploded. Verified: open in
  chest mode, store/read items, drop-on-break, DOM render.
- [x] **Mob breeding** — feed two adult animals their food (wheat for
  cow/sheep/pig, seeds for chicken) → love mode (heart particles) → a baby
  spawns, is half-size, can't breed, and grows up over time; parents get a
  60s cooldown. Verified: feed, pair→baby (scale 0.55), grow-up, cooldown.

## Correctness sweeps

- [x] **Atlas sweep** — found & fixed invisible **birch leaves** (an undrawn,
  fully-transparent atlas tile that the cutout shader discarded). Audited all
  158 tiles: 0 blank, 0 wrongly-transparent cubes, every block has faceUV,
  every item icon resolves. Visually confirmed a birch tree renders.
- [x] **Correctness sweep (live + 26-agent adversarial review)** — verified
  save/load round-trips, dupe/loss-prone chest paths, TNT chaining, and
  explosion+armor live; the review surfaced **18 confirmed bugs**, all fixed:
  - *dupe-loss (5):* dropped-item serializer dropped `ench`; UI loose-stack
    `pendingStacks()` dropped `dur`/`ench`; `close()` returned items without
    `ench`; `Inventory.add` had no `ench` param; feeding an already-in-love
    animal wasted the food. (Added `Inventory.addStack`; ench/dur now survive
    death-drops, autosaves, and UI close. Legacy saves still load.)
  - *wrong-behavior (8):* furnace XP never awarded the final/single-item smelt
    (`&& entity.input` guard) and rounded sub-1.0 food XP to 0 (now banked
    fractionally); creative milk/scoop consumed buckets; bow charge leaked
    across UI sessions; baby chickens laid eggs; chicken speed corrupted after
    fleeing; breeding consumed love even when the mob cap blocked the baby.
  - *minor (5):* feeding a corpse, lit-TNT skipped support/fall updates,
    falling sand destroyed torches without dropping them, furnace reload
    re-counted smelted output, baby sheep were shearable.
  - Plus a defensive guard so mobs no longer crash on a null `ctx.playerPos`.

## Deliberately skipped

- **Multiplayer** — out of scope per the request (separate networked
  architecture; would dwarf everything else).

## Verification

- [x] `vite build` clean (52 modules).
- [x] Boots in-browser, renders biome terrain, zero console errors.
- [x] Headless runtime tests: all 8 biomes generate; new blocks appear
  (lava/bedrock/ores/snow/cactus/birch/poppy/ice/tall grass); mesher emits the
  tint attribute (lengths match); all 6 new mobs construct with correct
  HP/drops; recipes (bread, diamond pickaxe, armor) and enchanting compute;
  Efficiency speeds mining; Sharpness adds damage; top-of-world faces light
  correctly; FluidSim runs 30 ticks bounded with no hang.
- [x] Adversarial review (19 agents): 7 confirmed bugs fixed —
  egg-throw particle crash, shared-material particle fade, sheep/chicken flee
  speed, HandView atlas-texture dispose, top-of-world light packing.
- [ ] Live in-browser play-test of the full input loop — pointer lock can't be
  driven by automation (browser security), so movement/mining/combat were
  verified by headless system tests rather than synthetic gameplay.
