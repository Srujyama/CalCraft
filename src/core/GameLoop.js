/**
 * Fixed-timestep game loop.
 *
 * Simulation (`update`) runs at a constant rate regardless of display
 * refresh, while rendering (`render`) runs once per animation frame. This
 * split is what keeps Phase 4 physics stable on 60 Hz and 144 Hz monitors
 * alike, and it's much easier to build in from day one than to retrofit.
 *
 * Pattern reference: https://gafferongames.com/post/fix_your_timestep/
 */
export class GameLoop {
  /**
   * @param {object} opts
   * @param {(dt: number) => void} opts.update  Fixed-step simulation tick.
   * @param {(delta: number, alpha: number) => void} opts.render
   *        Per-frame render. `delta` is the real frame time in seconds,
   *        `alpha` is the interpolation factor (0..1) between the last two
   *        simulation states.
   * @param {number} [opts.fixedTimestep]
   * @param {number} [opts.maxSubSteps]
   */
  constructor({ update, render, fixedTimestep = 1 / 60, maxSubSteps = 5 }) {
    this.fixedTimestep = fixedTimestep;
    this.maxSubSteps = maxSubSteps;
    this.running = false;

    this._update = update;
    this._render = render;
    this._accumulator = 0;
    this._lastTime = 0;
    this._rafId = 0;
    this._frame = this._frame.bind(this);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._accumulator = 0;
    this._lastTime = performance.now();
    this._rafId = requestAnimationFrame(this._frame);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this._rafId);
  }

  _frame(now) {
    if (!this.running) return;
    this._rafId = requestAnimationFrame(this._frame);

    let delta = (now - this._lastTime) / 1000;
    this._lastTime = now;

    // requestAnimationFrame pauses in background tabs; without this clamp,
    // returning after a minute away would queue thousands of catch-up steps.
    if (delta > 0.25) delta = 0.25;
    // The first rAF timestamp can precede the performance.now() captured in
    // start() (notably in Firefox); never let delta go negative.
    if (delta < 0) delta = 0;

    this._accumulator += delta;

    let steps = 0;
    while (this._accumulator >= this.fixedTimestep && steps < this.maxSubSteps) {
      this._update(this.fixedTimestep);
      this._accumulator -= this.fixedTimestep;
      steps++;
    }

    // If the machine can't keep up, drop the backlog: the game slows down
    // instead of freezing while it chases an ever-growing debt.
    if (steps === this.maxSubSteps && this._accumulator >= this.fixedTimestep) {
      this._accumulator = 0;
    }

    const alpha = this._accumulator / this.fixedTimestep;
    this._render(delta, alpha);
  }
}
