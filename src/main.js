import './style.css';
import { Game } from './core/Game.js';

async function boot() {
  try {
    const game = await Game.create(document.querySelector('#app'));
    game.start();
    // Console access for debugging ("game.world", "game.player", ...).
    window.game = game;
  } catch (err) {
    // Most likely cause: WebGL unavailable (software rendering disabled,
    // headless environment, very old GPU). Tell the player instead of
    // leaving a black page.
    console.error(err);
    const msg = document.querySelector('#menu-message');
    msg.textContent = err.message;
    msg.classList.add('error');
  }
}

boot();
