import { CONFIG } from '../config.js';

/**
 * IndexedDB persistence.
 *
 * Stores:
 *   meta   — single record: seed, time of day, player transform, inventory
 *   chunks — RLE-compressed block arrays, keyed "cx,cz", written only for
 *            chunks the player has modified
 *
 * Chunk data compresses extremely well with run-length encoding (long
 * vertical runs of stone/air): typically 16 KB -> well under 1 KB.
 * If IndexedDB is unavailable (some private-browsing modes), every method
 * degrades to a no-op and the game simply doesn't persist.
 */
export class SaveManager {
  constructor() {
    this.db = null;
  }

  async open() {
    try {
      this.db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(CONFIG.save.dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
          if (!db.objectStoreNames.contains('chunks')) db.createObjectStore('chunks');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      console.warn('IndexedDB unavailable — world will not persist.', err);
      this.db = null;
    }
  }

  _tx(store, mode, fn) {
    if (!this.db) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      let result = null;
      req.onsuccess = () => {
        result = req.result ?? null;
        // Reads can resolve immediately; writes must wait for the COMMIT —
        // a put's success event fires before durability, and the
        // transaction can still abort afterwards (quota, crash).
        if (mode === 'readonly') resolve(result);
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
      tx.onerror = () => reject(tx.error ?? req.error);
    });
  }

  async loadMeta() {
    return this._tx('meta', 'readonly', (s) => s.get('world'));
  }

  async saveMeta(meta) {
    return this._tx('meta', 'readwrite', (s) => s.put(meta, 'world'));
  }

  /** @returns {Promise<Uint8Array|null>} decoded block array or null */
  async loadChunk(key) {
    const encoded = await this._tx('chunks', 'readonly', (s) => s.get(key));
    return encoded ? rleDecode(encoded) : null;
  }

  async saveChunk(key, blocks) {
    return this._tx('chunks', 'readwrite', (s) => s.put(rleEncode(blocks), key));
  }

  async clearAll() {
    if (!this.db) return;
    await this._tx('meta', 'readwrite', (s) => s.clear());
    await this._tx('chunks', 'readwrite', (s) => s.clear());
  }
}

/** Run-length encode: [count, value] byte pairs, runs capped at 255. */
export function rleEncode(data) {
  const out = [];
  let i = 0;
  while (i < data.length) {
    const v = data[i];
    let run = 1;
    while (i + run < data.length && data[i + run] === v && run < 255) run++;
    out.push(run, v);
    i += run;
  }
  return new Uint8Array(out);
}

export function rleDecode(encoded) {
  let total = 0;
  for (let i = 0; i < encoded.length; i += 2) total += encoded[i];
  const out = new Uint8Array(total);
  let o = 0;
  for (let i = 0; i < encoded.length; i += 2) {
    out.fill(encoded[i + 1], o, o + encoded[i]);
    o += encoded[i];
  }
  return out;
}
