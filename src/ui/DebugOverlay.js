import { CONFIG } from '../config.js';

/**
 * F3-style diagnostics readout: FPS, position, chunk, time of day, chunk
 * streaming stats, mob count, draw calls and triangles. Text refreshes a
 * few times per second; per-frame DOM writes would cost more than they
 * tell you.
 */
export class DebugOverlay {
  constructor() {
    this._el = document.querySelector('#debug-overlay');
    this._frames = 0;
    this._elapsed = 0;
    this._interval = 1 / CONFIG.debug.overlayUpdateHz;
    this.visible = false;
  }

  setVisible(visible) {
    this.visible = visible;
    this._el.classList.toggle('hidden', !visible);
  }

  /**
   * @param {number} delta frame seconds
   * @param {object} stats {pos, chunk, time, chunks, mobs, info}
   */
  update(delta, stats) {
    if (!this.visible) return;
    this._frames++;
    this._elapsed += delta;
    if (this._elapsed < this._interval) return;

    const fps = this._frames / this._elapsed;
    const ms = (this._elapsed / this._frames) * 1000;
    this._frames = 0;
    this._elapsed = 0;

    const { pos, chunk, time, chunks, mobs, info } = stats;
    // time 0 = midnight, 0.5 = noon.
    const clock = `${String(Math.floor(time * 24)).padStart(2, '0')}:${String(
      Math.floor((time * 24 * 60) % 60)
    ).padStart(2, '0')}`;
    const isDay = time > 0.27 && time < 0.73;

    this._el.textContent =
      `${fps.toFixed(0)} fps  (${ms.toFixed(1)} ms)\n` +
      `xyz: ${pos.x.toFixed(1)} / ${pos.y.toFixed(1)} / ${pos.z.toFixed(1)}\n` +
      `chunk: ${chunk[0]} / ${chunk[1]}\n` +
      `time: ${clock} (${isDay ? 'day' : 'night'})\n` +
      `chunks: ${chunks.ready}/${chunks.loaded} ready\n` +
      `mobs: ${mobs}\n` +
      `draws: ${info.render.calls}  tris: ${info.render.triangles.toLocaleString()}`;
  }
}
