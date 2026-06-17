import * as THREE from 'three';
import { BLOCKS, ITEMS } from '../world/Block.js';
import { TILE_UV } from '../world/TextureAtlas.js';

/**
 * First-person held-item / hand view.
 *
 * A small Group attached as a child of the player camera so it rides the
 * view transform for free. Everything in it draws with depthTest off and a
 * high renderOrder, so the hand always paints over the world and ignores
 * fog/lighting (the materials are MeshBasic).
 *
 * The held object is a textured cube for blocks (side tile mapped onto a
 * BoxGeometry, like EntityManager._blockGeometry) or a flat alpha-tested
 * quad for items, built lazily and cached by id. setItem only rebuilds when
 * the id actually changes.
 *
 * swing() kicks a short arc (~0.25s) that dips and returns; update() eases
 * the group back to a resting pose with a subtle idle sway on top.
 */

const REST_POS = new THREE.Vector3(0.55, -0.5, -0.9);
const REST_ROT = new THREE.Euler(-0.1, 0.35, 0.1);
const SWING_TIME = 0.25;

export class HandView {
  constructor(atlas) {
    this.atlas = atlas;

    this.group = new THREE.Group();
    this.group.renderOrder = 1000;

    // Holder carries the currently-shown item/arm so the outer group keeps
    // a stable rest transform while the holder animates.
    this.holder = new THREE.Group();
    this.group.add(this.holder);

    // Reusable bare arm (skin-colored box). Built once, reused as the
    // fallback when nothing is held.
    const armGeo = new THREE.BoxGeometry(0.3, 0.3, 0.7);
    const armMat = new THREE.MeshBasicMaterial({ color: 0xd9a578, depthTest: false });
    this._arm = new THREE.Mesh(armGeo, armMat);
    this._arm.renderOrder = 1000;

    this._itemCache = new Map(); // id -> THREE.Object3D
    this._currentId = null; // -1 sentinel so the first setItem always builds
    this._currentObj = null;

    this._swingT = 0; // remaining swing seconds (0 = at rest)
    this._idlePhase = 0;
    this._visible = true;

    this.setItem(0);
  }

  /** Attach to the camera so the hand renders in the first-person view. */
  attach(camera) {
    camera.add(this.group);
    this.group.position.copy(REST_POS);
    this.group.rotation.copy(REST_ROT);
  }

  /**
   * Show the held stack. null/0 → bare arm; block id (<100) → textured cube;
   * item id (>=100) → flat icon quad. Cached by id; only rebuilds on change.
   */
  setItem(stackId) {
    const id = stackId || 0;
    if (id === this._currentId) return;
    this._currentId = id;

    const obj = id === 0 ? this._arm : this._buildItem(id);
    if (this._currentObj && this._currentObj !== obj) {
      this.holder.remove(this._currentObj);
    }
    // _buildItem can fall back to the arm if the id has no usable art.
    this.holder.add(obj);
    this._currentObj = obj;
  }

  /** Trigger a swing (mine / attack / place). Snappy, restarts each call. */
  swing() {
    this._swingT = SWING_TIME;
  }

  setVisible(v) {
    this._visible = v;
    this.group.visible = v;
  }

  /** Animate the swing arc + idle sway. `dt` is frame seconds. */
  update(dt) {
    this._idlePhase += dt;

    const obj = this._currentObj;
    if (!obj) return;

    // Idle sway: a tiny breathing bob so the hand isn't dead-still.
    const swayY = Math.sin(this._idlePhase * 1.6) * 0.012;
    const swayRotZ = Math.sin(this._idlePhase * 1.2) * 0.02;

    if (this._swingT > 0) {
      this._swingT = Math.max(0, this._swingT - dt);
      // p goes 0 -> 1 over the swing; a single sine hump dips then returns.
      const p = 1 - this._swingT / SWING_TIME;
      const arc = Math.sin(p * Math.PI);
      obj.position.set(-0.18 * arc, swayY - 0.22 * arc, -0.12 * arc);
      obj.rotation.set(-1.5 * arc, 0.6 * arc, swayRotZ - 0.4 * arc);
    } else {
      obj.position.set(0, swayY, 0);
      obj.rotation.set(0, 0, swayRotZ);
    }
  }

  dispose() {
    if (this.group.parent) this.group.parent.remove(this.group);
    this._arm.geometry.dispose();
    this._arm.material.dispose();
    for (const obj of this._itemCache.values()) {
      obj.traverse((child) => {
        if (child.isMesh) {
          child.geometry?.dispose();
          const mat = child.material;
          // Block-held items map the SHARED world atlas texture — never
          // dispose it here or the whole world goes black. Only per-mesh
          // CanvasTextures (item-icon quads) are ours to free.
          if (mat?.map && mat.map !== this.atlas.texture) mat.map.dispose();
          mat?.dispose?.();
        }
      });
    }
    this._itemCache.clear();
  }

  // ---------------------------------------------------------------------------

  /** Build (and cache) the held object for an id. Falls back to the arm. */
  _buildItem(id) {
    if (this._itemCache.has(id)) return this._itemCache.get(id);

    let obj = null;
    if (id < 100) obj = this._buildBlock(id);
    else obj = this._buildIcon(id);

    if (!obj) return this._arm; // no usable art — show the bare hand instead
    this._itemCache.set(id, obj);
    return obj;
  }

  /** Small textured cube using the block's side tile (like a held block). */
  _buildBlock(id) {
    const tiles = BLOCKS[id]?.tiles;
    if (!tiles?.side) return null;

    const geo = new THREE.BoxGeometry(0.4, 0.4, 0.4);
    const [u0, v0] = this.atlas.tileUV(tiles.side);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, u0 + uv.getX(i) * TILE_UV, v0 + uv.getY(i) * TILE_UV);
    }
    uv.needsUpdate = true;

    const mat = new THREE.MeshBasicMaterial({ map: this.atlas.texture, depthTest: false });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 1000;
    // Tilt so three faces read like a held cube.
    mesh.rotation.set(-0.4, 0.6, 0);
    return mesh;
  }

  /** Flat quad textured with the item's icon canvas. */
  _buildIcon(id) {
    if (!ITEMS[id]) return null;
    const canvas = this.atlas.iconCanvasFor(id);
    if (!canvas) return null;

    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;

    const geo = new THREE.PlaneGeometry(0.45, 0.45);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      depthTest: false,
      transparent: true,
      alphaTest: 0.1,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 1000;
    // Angle the flat icon slightly toward the viewer.
    mesh.rotation.set(0, -0.3, 0.15);
    return mesh;
  }
}
