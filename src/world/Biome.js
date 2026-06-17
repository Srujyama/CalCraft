import { CONFIG } from '../config.js';
import { SimplexNoise } from './Noise.js';

const SEA = CONFIG.world.seaLevel;

/**
 * Biome selection from two low-frequency noise fields (temperature and
 * humidity), plus elevation overrides for ocean/beach/mountains. Each biome
 * carries the parameters terrain generation and rendering need: surface
 * block, sub-surface block, tint key (resolved in Tint.js), vegetation
 * weights, and tree style.
 *
 * Biomes are sampled per column; a chunk's *dominant* biome (its center
 * column) is stored on the chunk for grass/leaf tinting.
 */

export const BIOMES = {
  ocean: { surface: 'sand', tint: 'ocean', trees: 0, plants: 0, grass: 0 },
  beach: { surface: 'sand', tint: 'beach', trees: 0, plants: 0.01, grass: 0 },
  plains: { surface: 'grass', tint: 'plains', trees: 0.004, plants: 0.08, grass: 0.18, tree: 'oak' },
  forest: { surface: 'grass', tint: 'forest', trees: 0.06, plants: 0.05, grass: 0.14, tree: 'mixed' },
  desert: { surface: 'sand', tint: 'desert', trees: 0, plants: 0.012, grass: 0, cactus: 0.02, deadbush: 0.015 },
  savanna: { surface: 'grass', tint: 'savanna', trees: 0.01, plants: 0.05, grass: 0.2, tree: 'oak' },
  snowy: { surface: 'snow', tint: 'snowy', trees: 0.02, plants: 0.01, grass: 0.03, tree: 'spruce', snow: true },
  mountains: { surface: 'grass', tint: 'mountains', trees: 0.008, plants: 0.02, grass: 0.05, tree: 'oak' },
};

export class BiomeSampler {
  constructor(seed) {
    this.tempNoise = new SimplexNoise(seed ^ 0x1f1f1f1f);
    this.humidNoise = new SimplexNoise(seed ^ 0x2c2c2c2c);
    this.varNoise = new SimplexNoise(seed ^ 0x77aa55cc);
  }

  /** Temperature in [-1,1] (cold→hot). */
  temperature(wx, wz) {
    return this.tempNoise.fbm2(wx * 0.0016, wz * 0.0016, 2);
  }

  /** Humidity in [-1,1] (dry→wet). */
  humidity(wx, wz) {
    return this.humidNoise.fbm2(wx * 0.0019 + 411.2, wz * 0.0019 - 88.7, 2);
  }

  /**
   * Pick a biome key for a column, given its surface height.
   * Elevation overrides climate for ocean/beach/mountains.
   */
  biomeKey(wx, wz, height) {
    if (height <= SEA - 2) return 'ocean';
    if (height <= SEA + 1) return 'beach';
    if (height >= 46) return 'mountains';

    const t = this.temperature(wx, wz);
    const h = this.humidity(wx, wz);

    if (t < -0.35) return 'snowy';
    if (t > 0.38 && h < -0.05) return 'desert';
    if (t > 0.2 && h < 0.15) return 'savanna';
    if (h > 0.2) return 'forest';
    return 'plains';
  }
}
