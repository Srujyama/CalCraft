import * as THREE from 'three';
import { CONFIG, SETTINGS } from '../config.js';
import { Chunk, ChunkState, CS } from './Chunk.js';
import { TerrainGenerator } from './TerrainGenerator.js';
import { relightChunk } from './LightEngine.js';
import { buildChunkMeshData } from './ChunkMesher.js';

/**
 * Chunk streaming: decides what exists, generates/lights/meshes it under a
 * per-frame time budget (nearest chunks first), and unloads what's left
 * behind — this is what makes the world "infinite".
 *
 * Pipeline per chunk:  NEW -> LOADING (async save lookup) -> GENERATED
 * (terrain or saved data) -> LIT (sky light BFS) -> READY (meshed, in
 * scene). One stage advances per visit so a single frame never absorbs a
 * whole chunk's full cost.
 */
export class ChunkManager {
  constructor(world, scene, atlas, materials, save) {
    this.world = world;
    this.scene = scene;
    this.atlas = atlas;
    this.materials = materials;
    this.save = save;
    this.generator = new TerrainGenerator(world.seed);

    this._offsets = []; // sorted ring of chunk offsets for current radius
    this._offsetsRadius = -1;
    this._lastCenter = 'none';
    this._desired = []; // chunks in radius, sorted near -> far
  }

  /** Advance streaming around the player. Call once per frame. */
  update(playerPos) {
    const pcx = Math.floor(playerPos.x / CS);
    const pcz = Math.floor(playerPos.z / CS);
    const radius = SETTINGS.renderDistance;

    this._refreshDesired(pcx, pcz, radius);

    const deadline = performance.now() + CONFIG.world.chunkBudgetMs;
    for (const chunk of this._desired) {
      if (chunk.state === ChunkState.READY && !chunk.needsMesh) continue;
      this._advance(chunk);
      if (performance.now() >= deadline) break;
    }

    // Chunks in the unload-margin band (outside _desired but still loaded
    // and rendered) can be flagged needsMesh by border edits/relights —
    // service them too or they'd keep stale geometry indefinitely.
    if (performance.now() < deadline) {
      for (const chunk of this.world.chunks.values()) {
        if (chunk.needsMesh && chunk.state === ChunkState.READY) {
          this._mesh(chunk);
          if (performance.now() >= deadline) break;
        }
      }
    }

    this._unloadFar(pcx, pcz, radius + CONFIG.world.unloadMargin);
  }

  /**
   * Synchronous generate+light+mesh of the spawn area so the player never
   * spawns into void. Awaits the save lookups first.
   */
  async ensureSpawnArea(wx, wz, radius = 1) {
    const cx = Math.floor(wx / CS);
    const cz = Math.floor(wz / CS);
    const chunks = [];
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        chunks.push(this._ensureChunk(cx + dx, cz + dz));
      }
    }
    await Promise.all(chunks.map((c) => this._ensureLoaded(c)));
    for (const c of chunks) if (c.state === ChunkState.LOADING) this._applyLoaded(c);
    for (const c of chunks) if (c.state === ChunkState.GENERATED) this._light(c);
    for (const c of chunks) if (c.state >= ChunkState.LIT) this._mesh(c);
  }

  /** Immediate remesh (block edits want same-frame feedback). */
  remeshNow(chunks) {
    for (const chunk of chunks) {
      if (chunk.state >= ChunkState.LIT) this._mesh(chunk);
    }
  }

  get stats() {
    let ready = 0;
    for (const c of this.world.chunks.values()) {
      if (c.state === ChunkState.READY) ready++;
    }
    return { loaded: this.world.chunks.size, ready };
  }

  dispose() {
    for (const chunk of [...this.world.chunks.values()]) {
      this._disposeMeshes(chunk);
      this.world.removeChunk(chunk);
    }
  }

  // ---- internals ---------------------------------------------------------

  _refreshDesired(pcx, pcz, radius) {
    if (this._offsetsRadius !== radius) {
      this._offsets = [];
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
          if (dx * dx + dz * dz <= (radius + 0.5) * (radius + 0.5)) {
            this._offsets.push([dx, dz, dx * dx + dz * dz]);
          }
        }
      }
      this._offsets.sort((a, b) => a[2] - b[2]);
      this._offsetsRadius = radius;
      this._lastCenter = 'none';
    }

    const center = `${pcx},${pcz}`;
    if (center === this._lastCenter) return;
    this._lastCenter = center;

    this._desired = [];
    for (const [dx, dz] of this._offsets) {
      this._desired.push(this._ensureChunk(pcx + dx, pcz + dz));
    }
  }

  _ensureChunk(cx, cz) {
    let chunk = this.world.getChunk(cx, cz);
    if (!chunk) {
      chunk = new Chunk(cx, cz);
      this.world.addChunk(chunk);
    }
    return chunk;
  }

  _advance(chunk) {
    switch (chunk.state) {
      case ChunkState.NEW:
        this._ensureLoaded(chunk); // kicks async lookup
        break;
      case ChunkState.LOADING:
        if (chunk.pendingData !== undefined) this._applyLoaded(chunk);
        break;
      case ChunkState.GENERATED:
        this._light(chunk);
        break;
      case ChunkState.LIT:
        this._mesh(chunk);
        break;
      case ChunkState.READY:
        if (chunk.needsMesh) this._mesh(chunk);
        break;
    }
  }

  _ensureLoaded(chunk) {
    if (chunk.state !== ChunkState.NEW) {
      return chunk._loadPromise ?? Promise.resolve();
    }
    chunk.state = ChunkState.LOADING;
    chunk._loadPromise = this.save
      .loadChunk(chunk.key)
      .catch(() => null)
      .then((data) => {
        chunk.pendingData = data; // Uint8Array or null
      });
    return chunk._loadPromise;
  }

  _applyLoaded(chunk) {
    if (chunk.pendingData) {
      chunk.blocks.set(chunk.pendingData);
      // Saved chunks skip generate(), so set their tint biome here.
      chunk.biome = this.generator.biomeAt(chunk.cx * CS + 8, chunk.cz * CS + 8);
    } else {
      this.generator.generate(chunk);
    }
    chunk.pendingData = undefined;
    chunk._loadPromise = undefined;
    chunk.state = ChunkState.GENERATED;
  }

  _light(chunk) {
    const { touched } = relightChunk(this.world, chunk);
    for (const t of touched) t.needsMesh = true;
    chunk.state = ChunkState.LIT;
    // Our solid borders change which faces neighbors should draw, and
    // their pre-existing meshes treated us as opaque while we were absent.
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = this.world.getChunk(chunk.cx + dx, chunk.cz + dz);
      if (n && n.state === ChunkState.READY) n.needsMesh = true;
    }
  }

  _mesh(chunk) {
    this._disposeMeshes(chunk);

    const data = buildChunkMeshData(this.world, chunk, this.atlas);
    chunk.opaqueMesh = this._makeMesh(chunk, data.opaque, this.materials.opaque);
    chunk.waterMesh = this._makeMesh(chunk, data.water, this.materials.water);

    chunk.needsMesh = false;
    chunk.state = ChunkState.READY;
  }

  _makeMesh(chunk, data, material) {
    if (!data) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(data.uv, 2));
    geo.setAttribute('aTileOffset', new THREE.BufferAttribute(data.tileOffset, 2));
    geo.setAttribute('aShade', new THREE.BufferAttribute(data.shade, 1));
    geo.setAttribute('aSky', new THREE.BufferAttribute(data.skyLight, 1));
    geo.setAttribute('aBlockLight', new THREE.BufferAttribute(data.blockLight, 1));
    geo.setAttribute('aColor', new THREE.BufferAttribute(data.color, 3));
    geo.setIndex(new THREE.BufferAttribute(data.index, 1));
    geo.computeBoundingSphere(); // enables three's per-chunk frustum culling

    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(chunk.cx * CS, 0, chunk.cz * CS);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    this.scene.add(mesh);
    return mesh;
  }

  _saveWithRetry(chunk, attempt = 0) {
    this.save.saveChunk(chunk.key, chunk.blocks).catch((err) => {
      if (attempt < 2) {
        setTimeout(() => this._saveWithRetry(chunk, attempt + 1), 1000 * (attempt + 1));
      } else {
        console.error(`Failed to save chunk ${chunk.key} — edits lost`, err);
      }
    });
  }

  _disposeMeshes(chunk) {
    for (const key of ['opaqueMesh', 'waterMesh']) {
      const mesh = chunk[key];
      if (mesh) {
        this.scene.remove(mesh);
        mesh.geometry.dispose();
        chunk[key] = null;
      }
    }
  }

  _unloadFar(pcx, pcz, maxDist) {
    const maxSq = (maxDist + 0.5) * (maxDist + 0.5);
    for (const chunk of [...this.world.chunks.values()]) {
      const dx = chunk.cx - pcx;
      const dz = chunk.cz - pcz;
      if (dx * dx + dz * dz <= maxSq) continue;
      if (chunk.modified && chunk.state >= ChunkState.GENERATED) {
        // This is the only in-memory copy of the player's edits once the
        // chunk is dropped, so retry failed writes before giving up.
        this._saveWithRetry(chunk);
      }
      this._disposeMeshes(chunk);
      this.world.removeChunk(chunk);
      if (this._desired.includes(chunk)) {
        // Shouldn't happen (desired ⊂ radius), but never strand a stale ref.
        this._lastCenter = 'none';
      }
    }
  }
}
