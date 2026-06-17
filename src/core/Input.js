/**
 * Keyboard + pointer-lock mouse input.
 *
 * Owns all DOM event plumbing so the rest of the game polls clean state:
 *   - `isDown(code)` for held keys (KeyboardEvent.code, layout-independent)
 *   - `consumeMouseDelta()` for accumulated mouse movement since last read
 *   - `pointerLocked` + 'lockchange' events for the play/pause flow
 *
 * Phase 5 will extend this with mouse button events for block breaking
 * and placement.
 */
export class Input {
  /**
   * @param {HTMLElement} lockTarget Element that pointer lock attaches to
   *                                 (the WebGL canvas).
   */
  constructor(lockTarget) {
    this._lockTarget = lockTarget;
    this._keys = new Set();
    this._buttons = new Set();
    this._mouseDX = 0;
    this._mouseDY = 0;
    this._lockListeners = new Set();
    this._lockErrorListeners = new Set();
    this._keyListeners = new Set();
    this._wheelListeners = new Set();

    this._onKeyDown = (e) => {
      // macOS suppresses keyup for non-modifier keys while Cmd is held, so
      // anything pressed alongside Cmd can get stuck "down" forever. Drop
      // all held keys whenever Cmd transitions — losing one input beats a
      // camera that flies away on its own.
      if (e.code === 'MetaLeft' || e.code === 'MetaRight') {
        this._keys.clear();
        return;
      }
      this._keys.add(e.code);
      this._syncModifiers(e);
      // Keep Space from scrolling the page if the canvas loses focus styling,
      // and Alt (sneak) from opening the browser's menu bar.
      if (e.code === 'Space' || e.code === 'AltLeft' || e.code === 'AltRight') {
        e.preventDefault();
      }
      if (!e.repeat) {
        for (const cb of this._keyListeners) cb(e.code, e);
      }
    };
    this._onKeyUp = (e) => {
      if (e.code === 'MetaLeft' || e.code === 'MetaRight') {
        this._keys.clear();
        return;
      }
      this._keys.delete(e.code);
      this._syncModifiers(e);
    };
    this._onMouseMove = (e) => {
      if (!this.pointerLocked) return;
      this._mouseDX += e.movementX;
      this._mouseDY += e.movementY;
      this._syncModifiers(e);
    };
    this._onMouseDown = (e) => {
      if (!this.pointerLocked) return;
      if (e.button === 1) e.preventDefault(); // middle = pick block, not autoscroll
      this._buttons.add(e.button);
    };
    this._onMouseUp = (e) => {
      this._buttons.delete(e.button);
    };
    this._onWheel = (e) => {
      if (!this.pointerLocked) return;
      const dir = Math.sign(e.deltaY);
      if (dir !== 0) {
        for (const cb of this._wheelListeners) cb(dir);
      }
    };
    this._onContextMenu = (e) => {
      // Right click means "place block" on the canvas and "half/one" in
      // the inventory UI — never the browser menu. (mousedown's
      // preventDefault does not suppress the separate contextmenu event.)
      if (
        e.target === this._lockTarget ||
        this.pointerLocked ||
        (e.target.closest && e.target.closest('#inventory-panel'))
      ) {
        e.preventDefault();
      }
    };
    this._onLockChange = () => {
      if (!this.pointerLocked) {
        // We never receive the keyup for keys held across a lock loss, and
        // stuck movement keys are one of the most annoying bugs in
        // pointer-lock games. On *acquisition* the window kept focus the
        // whole time, so key state is still valid — don't clear it there
        // (that would silently drop a held Shift, which never auto-repeats).
        this._keys.clear();
      }
      this._buttons.clear();
      this._mouseDX = 0;
      this._mouseDY = 0;
      for (const cb of this._lockListeners) cb(this.pointerLocked);
    };
    this._onLockError = () => {
      // Browsers throttle re-locking right after Esc (~1-1.5s cooldown), so
      // an immediate "click to resume" can be silently rejected. Let the UI
      // tell the player to click again.
      console.warn('Pointer lock request rejected (browser cooldown?)');
      for (const cb of this._lockErrorListeners) cb();
    };
    this._onBlur = () => {
      this._keys.clear();
    };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('mousemove', this._onMouseMove);
    document.addEventListener('mousedown', this._onMouseDown);
    document.addEventListener('mouseup', this._onMouseUp);
    document.addEventListener('wheel', this._onWheel, { passive: true });
    document.addEventListener('contextmenu', this._onContextMenu);
    document.addEventListener('pointerlockchange', this._onLockChange);
    document.addEventListener('pointerlockerror', this._onLockError);
  }

  get pointerLocked() {
    return document.pointerLockElement === this._lockTarget;
  }

  requestPointerLock() {
    if (this.pointerLocked) return;
    // Some browsers return a promise that rejects on cooldown; swallow it,
    // pointerlockerror already covers logging.
    const result = this._lockTarget.requestPointerLock();
    if (result && typeof result.catch === 'function') result.catch(() => {});
  }

  exitPointerLock() {
    if (this.pointerLocked) document.exitPointerLock();
  }

  /** @param {(locked: boolean) => void} cb */
  onLockChange(cb) {
    this._lockListeners.add(cb);
  }

  /** @param {() => void} cb Fired when a pointer lock request is rejected. */
  onLockError(cb) {
    this._lockErrorListeners.add(cb);
  }

  /**
   * Modifier keys never auto-repeat and can be pressed/released while we
   * miss the event (held across a lock transition, eaten by the OS), so
   * tracked state drifts. Every keyboard/mouse event carries authoritative
   * modifier flags — resync from those.
   * @param {KeyboardEvent | MouseEvent} e
   */
  _syncModifiers(e) {
    if (e.shiftKey) {
      if (!this._keys.has('ShiftLeft') && !this._keys.has('ShiftRight')) {
        this._keys.add('ShiftLeft');
      }
    } else {
      this._keys.delete('ShiftLeft');
      this._keys.delete('ShiftRight');
    }
    if (e.ctrlKey) {
      if (!this._keys.has('ControlLeft') && !this._keys.has('ControlRight')) {
        this._keys.add('ControlLeft');
      }
    } else {
      this._keys.delete('ControlLeft');
      this._keys.delete('ControlRight');
    }
    if (e.altKey) {
      if (!this._keys.has('AltLeft') && !this._keys.has('AltRight')) {
        this._keys.add('AltLeft');
      }
    } else {
      this._keys.delete('AltLeft');
      this._keys.delete('AltRight');
    }
  }

  /** @param {(code: string, e: KeyboardEvent) => void} cb Non-repeat keydowns. */
  onKey(cb) {
    this._keyListeners.add(cb);
  }

  /** @param {(direction: 1|-1) => void} cb Wheel steps while locked. */
  onWheel(cb) {
    this._wheelListeners.add(cb);
  }

  /** @param {string} code KeyboardEvent.code, e.g. 'KeyW', 'ShiftLeft' */
  isDown(code) {
    return this._keys.has(code);
  }

  /** @param {number} button 0 = left, 2 = right (held while pointer locked) */
  isMouseDown(button) {
    return this._buttons.has(button);
  }

  /**
   * Returns mouse movement accumulated since the previous call and resets
   * the accumulator. Call exactly once per frame from whoever owns the
   * camera so deltas are never double-applied or lost.
   */
  consumeMouseDelta() {
    const dx = this._mouseDX;
    const dy = this._mouseDY;
    this._mouseDX = 0;
    this._mouseDY = 0;
    return { dx, dy };
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('mousemove', this._onMouseMove);
    document.removeEventListener('mousedown', this._onMouseDown);
    document.removeEventListener('mouseup', this._onMouseUp);
    document.removeEventListener('wheel', this._onWheel);
    document.removeEventListener('contextmenu', this._onContextMenu);
    document.removeEventListener('pointerlockchange', this._onLockChange);
    document.removeEventListener('pointerlockerror', this._onLockError);
  }
}
