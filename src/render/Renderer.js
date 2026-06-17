import * as THREE from 'three';
import { CONFIG } from '../config.js';

/**
 * Thin wrapper around THREE.WebGLRenderer.
 *
 * Owns canvas creation, sizing, and color space so the rest of the game
 * never touches WebGL setup details. Phase 8 will extend this with shadow
 * map configuration.
 */
export class Renderer {
  /** @param {HTMLElement} container Element the canvas is appended to. */
  constructor(container) {
    try {
      this.webgl = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      throw new Error(
        'WebGL is not available. Enable hardware acceleration or use a ' +
          'browser with WebGL2 support.',
        { cause: err }
      );
    }

    this.webgl.setPixelRatio(
      Math.min(window.devicePixelRatio, CONFIG.renderer.maxPixelRatio)
    );
    this.webgl.setSize(window.innerWidth, window.innerHeight);
    this.webgl.outputColorSpace = THREE.SRGBColorSpace;

    container.appendChild(this.webgl.domElement);
  }

  /** The canvas element (pointer lock target). */
  get canvas() {
    return this.webgl.domElement;
  }

  /** Render statistics (draw calls, triangles) for the debug overlay. */
  get info() {
    return this.webgl.info;
  }

  setSize(width, height) {
    // devicePixelRatio changes at runtime (browser zoom, dragging the
    // window to a display with different DPI) and both fire 'resize', so
    // re-read it here instead of trusting the startup value.
    this.webgl.setPixelRatio(
      Math.min(window.devicePixelRatio, CONFIG.renderer.maxPixelRatio)
    );
    this.webgl.setSize(width, height);
  }

  /**
   * @param {THREE.Scene} scene
   * @param {THREE.Camera} camera
   */
  render(scene, camera) {
    this.webgl.render(scene, camera);
  }

  dispose() {
    this.webgl.dispose();
    this.webgl.domElement.remove();
  }
}
