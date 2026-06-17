import { SETTINGS, DEFAULT_SETTINGS, saveSettings } from '../config.js';

/**
 * The fullscreen menu overlay: loading screen, start/pause menu, and the
 * settings panel. Pointer lock needs a user gesture, so this is also the
 * gateway into the game (clicking Play / anywhere on the backdrop).
 *
 * Callbacks wired by Game: onPlay, onSave, onNewWorld.
 * Settings changes are applied live via onSettingsChanged.
 */
export class Menu {
  constructor(audio) {
    this.audio = audio;
    this.onPlay = () => {};
    this.onSave = () => {};
    this.onNewWorld = () => {};
    this.onSettingsChanged = () => {};
    this.onToggleMode = () => {};

    this._root = document.querySelector('#menu');
    this._message = document.querySelector('#menu-message');
    this._buttons = document.querySelector('#menu-buttons');
    this._settings = document.querySelector('#settings-panel');
    this._saveNote = document.querySelector('#save-note');

    document.querySelector('#btn-play').addEventListener('click', () => {
      this.audio.uiClick();
      this.onPlay();
    });
    this._modeBtn = document.querySelector('#btn-mode');
    this._modeBtn.addEventListener('click', () => {
      this.audio.uiClick();
      this.onToggleMode();
    });
    document.querySelector('#btn-settings').addEventListener('click', () => {
      this.audio.uiClick();
      this._showSettings(true);
    });
    document.querySelector('#btn-save').addEventListener('click', () => {
      this.audio.uiClick();
      this.onSave();
      this.flashSaveNote('World saved');
    });
    // Two-step inline confirm (a native confirm() would block the page).
    const newWorldBtn = document.querySelector('#btn-new-world');
    newWorldBtn.addEventListener('click', () => {
      this.audio.uiClick();
      if (this._confirmingNewWorld) {
        this._confirmingNewWorld = false;
        newWorldBtn.textContent = 'New World';
        this.onNewWorld();
      } else {
        this._confirmingNewWorld = true;
        newWorldBtn.textContent = 'Delete world? Click to confirm';
        clearTimeout(this._confirmTimer);
        this._confirmTimer = setTimeout(() => {
          this._confirmingNewWorld = false;
          newWorldBtn.textContent = 'New World';
        }, 3000);
      }
    });
    document.querySelector('#btn-settings-back').addEventListener('click', () => {
      this.audio.uiClick();
      this._showSettings(false);
    });

    // Clicking the empty backdrop = Play (mirrors "click to play") — but
    // never during a loading/wipe screen, where resuming play would race
    // the operation in progress.
    this._loading = false;
    this._root.addEventListener('click', (e) => {
      if (
        e.target === this._root &&
        !this._loading &&
        !this._settings.matches('.visible')
      ) {
        this.onPlay();
      }
    });

    this._bindSettingsControls();
  }

  /** Loading state: message only, no buttons, clicks inert. */
  showLoading(text) {
    this._loading = true;
    this._message.textContent = text;
    this._message.classList.remove('error');
    this._showSettings(false); // before hiding buttons — it un-hides them
    this._buttons.classList.add('hidden');
    this._root.classList.remove('hidden');
  }

  /** Start/pause menu. */
  show(message = 'Paused') {
    this._loading = false;
    this._message.textContent = message;
    this._message.classList.remove('error');
    this._showSettings(false);
    this._buttons.classList.remove('hidden');
    this._root.classList.remove('hidden');
  }

  showError(message) {
    this._loading = true; // error screens are terminal: no play-through
    this._message.textContent = message;
    this._message.classList.add('error');
    this._showSettings(false);
    this._buttons.classList.add('hidden');
    this._root.classList.remove('hidden');
  }

  hide() {
    this._root.classList.add('hidden');
  }

  get visible() {
    return !this._root.classList.contains('hidden');
  }

  setModeLabel(mode) {
    this._modeBtn.textContent = `Mode: ${mode === 'creative' ? 'Creative' : 'Survival'}`;
  }

  flashSaveNote(text) {
    this._saveNote.textContent = text;
    this._saveNote.classList.add('visible');
    clearTimeout(this._saveNoteTimer);
    this._saveNoteTimer = setTimeout(
      () => this._saveNote.classList.remove('visible'),
      1600
    );
  }

  _showSettings(visible) {
    this._settings.classList.toggle('visible', visible);
    this._buttons.classList.toggle('hidden', visible);
    if (visible) this._syncSettingsControls();
  }

  // ---- settings controls ---------------------------------------------------

  _bindSettingsControls() {
    this._controls = [
      ['renderDistance', 'set-render', (v) => `${v} chunks`, Number],
      ['fov', 'set-fov', (v) => `${v}°`, Number],
      ['mouseSensitivity', 'set-sens', (v) => `${Number(v).toFixed(2)}x`, Number],
      ['masterVolume', 'set-master', (v) => `${Math.round(v * 100)}%`, Number],
      ['ambientVolume', 'set-ambient', (v) => `${Math.round(v * 100)}%`, Number],
      ['dayLengthSec', 'set-daylen', (v) => `${Math.round(v / 60)} min`, Number],
    ];
    for (const [key, id, fmt, cast] of this._controls) {
      const el = document.querySelector(`#${id}`);
      const label = document.querySelector(`#${id}-value`);
      el.addEventListener('input', () => {
        SETTINGS[key] = cast(el.value);
        label.textContent = fmt(el.value);
        saveSettings();
        this.onSettingsChanged();
      });
    }
    const dbg = document.querySelector('#set-debug');
    dbg.addEventListener('change', () => {
      SETTINGS.showDebug = dbg.checked;
      saveSettings();
      this.onSettingsChanged();
    });
    document.querySelector('#btn-settings-reset').addEventListener('click', () => {
      Object.assign(SETTINGS, DEFAULT_SETTINGS);
      saveSettings();
      this._syncSettingsControls();
      this.onSettingsChanged();
    });
  }

  _syncSettingsControls() {
    for (const [key, id, fmt] of this._controls) {
      const el = document.querySelector(`#${id}`);
      el.value = SETTINGS[key];
      document.querySelector(`#${id}-value`).textContent = fmt(SETTINGS[key]);
    }
    document.querySelector('#set-debug').checked = SETTINGS.showDebug;
  }
}
