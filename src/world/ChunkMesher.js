import { B, isOpaque, isCross, isLiquid, tintOf, BLOCKS } from './Block.js';
import { CS, WH } from './Chunk.js';
import { skyOf, blockLightOf } from './LightEngine.js';
import { tintColor, WHITE } from './Tint.js';

/**
 * Chunk meshing: face culling + greedy meshing + baked lighting.
 *
 * For each of the 6 face directions, every slice of the chunk is scanned
 * into a 2D mask of visible faces (face culling: a face exists only when
 * the neighboring cell doesn't hide it). Equal mask cells are then merged
 * into maximal rectangles (greedy meshing, the 0fps algorithm), which cuts
 * vertex counts by ~5-10x on natural terrain.
 *
 * Each emitted vertex carries:
 *   uv          tile-local coords (0..w, 0..h) — fract()ed in the shader so
 *               textures repeat across merged quads
 *   aTileOffset atlas offset of this face's tile
 *   aShade      face-direction shade x ambient occlusion
 *   aSky        sky light of the air cell in front of the face, 0..1
 *   aBlockLight block light 0..1
 *   aColor      biome/wool tint (white = no tint)
 *
 * Three classes of geometry:
 *   - greedy cube faces (opaque pass: everything solid-ish, water/lava pass)
 *   - special posts: torches
 *   - cross billboards: flowers, saplings, tall grass, wheat (opaque pass,
 *     alpha cutout, double-winding so they show from both sides)
 *   - thin snow layers: a low cube
 */

const AO_TABLE = [0.45, 0.65, 0.82, 1.0];
const SNOW_LAYER_H = 0.14; // fraction of a block for a snow layer

// Per-direction config. axis/u/v are component indices (0=x,1=y,2=z).
const DIRS = [
  { axis: 0, sign: 1, u: 2, v: 1, corners: [[1, 0], [0, 0], [0, 1], [1, 1]], shade: 0.8, face: 'side' },
  { axis: 0, sign: -1, u: 2, v: 1, corners: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.8, face: 'side' },
  { axis: 1, sign: 1, u: 0, v: 2, corners: [[0, 1], [1, 1], [1, 0], [0, 0]], shade: 1.0, face: 'top' },
  { axis: 1, sign: -1, u: 0, v: 2, corners: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.55, face: 'bottom' },
  { axis: 2, sign: 1, u: 0, v: 1, corners: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.68, face: 'side' },
  { axis: 2, sign: -1, u: 0, v: 1, corners: [[1, 0], [0, 0], [0, 1], [1, 1]], shade: 0.68, face: 'side' },
];

const DIM = [CS, WH, CS];

/** A solid cube for greedy-merge purposes: not air/water/lava/cross/torch. */
function isMeshCube(id) {
  if (id === B.AIR || id === B.WATER || id === B.LAVA || id === B.TORCH || id === B.SNOW) return false;
  return !isCross(id);
}

/**
 * Build geometry data for one chunk.
 * @returns {{opaque: object|null, water: object|null}} typed-array bundles
 *          ready for BufferGeometry, or null when a pass has no faces.
 */
export function buildChunkMeshData(world, chunk, atlas) {
  const ox = chunk.cx * CS;
  const oz = chunk.cz * CS;
  const biome = chunk.biome || 'plains';

  const blockAt = (x, y, z) => {
    if (y < 0 || y >= WH) return y >= WH ? B.AIR : null;
    const lx = x - ox;
    const lz = z - oz;
    if (lx >= 0 && lx < CS && lz >= 0 && lz < CS) {
      return chunk.blocks[(lx * CS + lz) * WH + y];
    }
    return world.getBlockOrNull(x, y, z);
  };
  const lightAt = (x, y, z) => {
    if (y >= WH) return 15 << 4; // packed: full sky light, no block light
    if (y < 0) return 0;
    const lx = x - ox;
    const lz = z - oz;
    if (lx >= 0 && lx < CS && lz >= 0 && lz < CS) {
      return chunk.light[(lx * CS + lz) * WH + y];
    }
    return world.getLightAt(x, y, z);
  };
  const opaqueAt = (x, y, z) => {
    const id = blockAt(x, y, z);
    return id !== null && isOpaque(id);
  };

  return {
    opaque: buildPass(chunk, atlas, biome, blockAt, lightAt, opaqueAt, false),
    water: buildPass(chunk, atlas, biome, blockAt, lightAt, opaqueAt, true),
  };
}

function buildPass(chunk, atlas, biome, blockAt, lightAt, opaqueAt, waterPass) {
  const positions = [];
  const uvs = [];
  const tileOffsets = [];
  const shades = [];
  const skyLights = [];
  const blockLights = [];
  const colors = [];
  const indices = [];
  let vertCount = 0;

  const ox = chunk.cx * CS;
  const oz = chunk.cz * CS;
  const origin = [ox, 0, oz];

  const pos = [0, 0, 0]; // scratch

  // Tint cache per block id (biome is fixed for this chunk).
  const tintCache = new Map();
  const tintFor = (id) => {
    if (!tintOf(id)) return WHITE;
    let c = tintCache.get(id);
    if (!c) { c = tintColor(id, biome); tintCache.set(id, c); }
    return c;
  };

  for (const dir of DIRS) {
    const { axis, sign, u, v, corners, shade, face } = dir;
    const dimU = DIM[u];
    const dimV = DIM[v];
    const mask = new Array(dimU * dimV);

    const opaqueAtUV = (nx, ny, nz, uu, vv) => {
      let x = nx, y = ny, z = nz;
      if (u === 0) x = uu;
      else if (u === 1) y = uu;
      else z = uu;
      if (v === 0) x = vv;
      else if (v === 1) y = vv;
      else z = vv;
      return opaqueAt(x, y, z);
    };

    for (let slice = 0; slice < DIM[axis]; slice++) {
      let anyFace = false;
      for (let mv = 0; mv < dimV; mv++) {
        for (let mu = 0; mu < dimU; mu++) {
          const mi = mv * dimU + mu;
          mask[mi] = null;

          pos[axis] = origin[axis] + slice;
          pos[u] = origin[u] + mu;
          pos[v] = origin[v] + mv;
          const x = pos[0], y = pos[1], z = pos[2];

          const id = blockAt(x, y, z);
          // Fluid pass meshes water + lava; cube pass meshes solid cubes only.
          if (waterPass) {
            if (id !== B.WATER && id !== B.LAVA) continue;
          } else if (!isMeshCube(id)) {
            continue;
          }

          const nx = x + (axis === 0 ? sign : 0);
          const ny = y + (axis === 1 ? sign : 0);
          const nz = z + (axis === 2 ? sign : 0);
          const nid = blockAt(nx, ny, nz);
          if (nid === null) {
            // unloaded chunk: opaque (no wall flash)
            continue;
          }
          if (waterPass) {
            // Skip faces between two same-fluid cells, and faces hidden by
            // opaque solids.
            if (nid === id) continue;
            if (isOpaque(nid)) continue;
          } else {
            if (isOpaque(nid) || nid === id) continue;
          }

          const light = lightAt(nx, ny, nz);

          let ao0 = 3, ao1 = 3, ao2 = 3, ao3 = 3;
          if (!waterPass) {
            const baseU = u === 0 ? nx : u === 1 ? ny : nz;
            const baseV = v === 0 ? nx : v === 1 ? ny : nz;
            for (let k = 0; k < 4; k++) {
              const du = corners[k][0] === 0 ? -1 : 1;
              const dv = corners[k][1] === 0 ? -1 : 1;
              const s1 = opaqueAtUV(nx, ny, nz, baseU + du, baseV);
              const s2 = opaqueAtUV(nx, ny, nz, baseU, baseV + dv);
              const c = opaqueAtUV(nx, ny, nz, baseU + du, baseV + dv);
              const ao = s1 && s2 ? 0 : 3 - (s1 + s2 + c);
              if (k === 0) ao0 = ao;
              else if (k === 1) ao1 = ao;
              else if (k === 2) ao2 = ao;
              else ao3 = ao;
            }
          }

          mask[mi] = { id, light, ao0, ao1, ao2, ao3 };
          anyFace = true;
        }
      }
      if (!anyFace) continue;

      for (let mv = 0; mv < dimV; mv++) {
        for (let mu = 0; mu < dimU; mu++) {
          const cell = mask[mv * dimU + mu];
          if (!cell) continue;

          let w = 1;
          while (mu + w < dimU && cellsEqual(mask[mv * dimU + mu + w], cell)) w++;

          let h = 1;
          outer: while (mv + h < dimV) {
            for (let k = 0; k < w; k++) {
              if (!cellsEqual(mask[(mv + h) * dimU + mu + k], cell)) break outer;
            }
            h++;
          }

          emitQuad(cell, slice, mu, mv, w, h);

          for (let dv2 = 0; dv2 < h; dv2++) {
            for (let du2 = 0; du2 < w; du2++) {
              mask[(mv + dv2) * dimU + mu + du2] = null;
            }
          }
        }
      }

      function emitQuad(cell, slice, u0, v0, w, h) {
        const tileUV = atlas.faceUV[cell.id][face];
        const planeCoord = slice + (sign > 0 ? 1 : 0);
        const skyNorm = skyOf(cell.light) / 15;
        const blockNorm = blockLightOf(cell.light) / 15;
        const tint = tintFor(cell.id);
        const isLavaTop = cell.id === B.LAVA;

        for (let k = 0; k < 4; k++) {
          const [cu, cv] = corners[k];
          pos[axis] = planeCoord;
          pos[u] = u0 + cu * w;
          pos[v] = v0 + cv * h;
          let py = pos[1];
          // Shoreline lip: fluid top surface sits slightly below the cell.
          if (waterPass && axis === 1 && sign === 1) py -= isLavaTop ? 0.06 : 0.12;
          positions.push(pos[0], py, pos[2]);
          uvs.push(cu * w, cv * h);
          tileOffsets.push(tileUV[0], tileUV[1]);
          const ao = k === 0 ? cell.ao0 : k === 1 ? cell.ao1 : k === 2 ? cell.ao2 : cell.ao3;
          shades.push(shade * AO_TABLE[ao]);
          skyLights.push(skyNorm);
          blockLights.push(blockNorm);
          colors.push(tint[0], tint[1], tint[2]);
        }

        const b = vertCount;
        if (cell.ao0 + cell.ao2 < cell.ao1 + cell.ao3) {
          indices.push(b + 1, b + 2, b + 3, b + 1, b + 3, b + 0);
        } else {
          indices.push(b + 0, b + 1, b + 2, b + 0, b + 2, b + 3);
        }
        vertCount += 4;
      }
    }
  }

  // ---- special geometry (opaque pass only) ----
  if (!waterPass) {
    const torchUV = atlas.faceUV[B.TORCH]?.side;
    for (let lx = 0; lx < CS; lx++) {
      for (let lz = 0; lz < CS; lz++) {
        const base = (lx * CS + lz) * WH;
        for (let y = 0; y < WH; y++) {
          const id = chunk.blocks[base + y];
          if (id === B.TORCH) emitTorch(lx, y, lz, torchUV);
          else if (isCross(id)) emitCross(lx, y, lz, id);
          else if (id === B.SNOW) emitSnowLayer(lx, y, lz);
        }
      }
    }
  }

  function lightAtLocal(lx, y, lz) {
    return chunk.light[(lx * CS + lz) * WH + y];
  }

  function emitCross(lx, y, lz, id) {
    // Two crossed billboards spanning the cell, each emitted with both
    // windings so it shows from either side in the FrontSide opaque material.
    const packed = lightAtLocal(lx, y, lz);
    const skyNorm = skyOf(packed) / 15;
    const blockNorm = blockLightOf(packed) / 15;
    const tint = tintFor(id);
    const tileUV = atlas.faceUV[id].side;
    const cx = lx + 0.5, cz = lz + 0.5;
    const r = 0.45;
    const topY = y + (id === B.WHEAT ? 0.85 : 0.95);
    // Each plane is given by its two base endpoints (a -> b) at y, rising to topY.
    const planes = [
      [cx - r, cz - r, cx + r, cz + r],
      [cx - r, cz + r, cx + r, cz - r],
    ];
    const uvSet = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (const [ax, az, bx, bz] of planes) {
      // front winding (a->b) and back winding (b->a) so both sides render.
      const quads = [
        [[ax, y, az], [bx, y, bz], [bx, topY, bz], [ax, topY, az]],
        [[bx, y, bz], [ax, y, az], [ax, topY, az], [bx, topY, bz]],
      ];
      for (const corners of quads) {
        const base = vertCount;
        for (let k = 0; k < 4; k++) {
          positions.push(corners[k][0], corners[k][1], corners[k][2]);
          uvs.push(uvSet[k][0], uvSet[k][1]);
          tileOffsets.push(tileUV[0], tileUV[1]);
          shades.push(0.92);
          skyLights.push(skyNorm);
          blockLights.push(blockNorm);
          colors.push(tint[0], tint[1], tint[2]);
        }
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        vertCount += 4;
      }
    }
  }

  function emitSnowLayer(lx, y, lz) {
    // A short cube (snow on the ground). Sides + top.
    const packed = lightAtLocal(lx, y, lz);
    const skyNorm = skyOf(packed) / 15;
    const blockNorm = blockLightOf(packed) / 15;
    const tileUV = atlas.faceUV[B.SNOW].top;
    const x0 = lx, z0 = lz, x1 = lx + 1, z1 = lz + 1;
    const yt = y + SNOW_LAYER_H;
    const quads = [
      // top
      { v: [[x0, yt, z1], [x1, yt, z1], [x1, yt, z0], [x0, yt, z0]], sh: 1.0 },
      // sides
      { v: [[x1, y, z0], [x0, y, z0], [x0, yt, z0], [x1, yt, z0]], sh: 0.7 },
      { v: [[x0, y, z1], [x1, y, z1], [x1, yt, z1], [x0, yt, z1]], sh: 0.7 },
      { v: [[x0, y, z0], [x0, y, z1], [x0, yt, z1], [x0, yt, z0]], sh: 0.8 },
      { v: [[x1, y, z1], [x1, y, z0], [x1, yt, z0], [x1, yt, z1]], sh: 0.8 },
    ];
    const uvSet = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (const q of quads) {
      const b = vertCount;
      for (let k = 0; k < 4; k++) {
        positions.push(q.v[k][0], q.v[k][1], q.v[k][2]);
        uvs.push(uvSet[k][0], uvSet[k][1]);
        tileOffsets.push(tileUV[0], tileUV[1]);
        shades.push(q.sh);
        skyLights.push(skyNorm);
        blockLights.push(blockNorm);
        colors.push(1, 1, 1);
      }
      indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
      vertCount += 4;
    }
  }

  function emitTorch(lx, y, lz, tileUV) {
    const packed = lightAtLocal(lx, y, lz);
    const skyNorm = skyOf(packed) / 15;
    const blockNorm = blockLightOf(packed) / 15;
    const cx = lx + 0.5;
    const cz = lz + 0.5;
    const r = 0.07;
    const h = 0.62;
    const sides = [
      [cx + r, cz - r, cx - r, cz - r],
      [cx + r, cz + r, cx + r, cz - r],
      [cx - r, cz + r, cx + r, cz + r],
      [cx - r, cz - r, cx - r, cz + r],
    ];
    for (const [x0, z0, x1, z1] of sides) {
      const b = vertCount;
      positions.push(x0, y, z0, x1, y, z1, x1, y + h, z1, x0, y + h, z0);
      uvs.push(0.35, 0, 0.65, 0, 0.65, 0.9, 0.35, 0.9);
      for (let k = 0; k < 4; k++) {
        tileOffsets.push(tileUV[0], tileUV[1]);
        shades.push(0.9);
        skyLights.push(skyNorm);
        blockLights.push(blockNorm);
        colors.push(1, 1, 1);
      }
      indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
      vertCount += 4;
    }
    const b = vertCount;
    positions.push(
      cx - r, y + h, cz + r,
      cx + r, y + h, cz + r,
      cx + r, y + h, cz - r,
      cx - r, y + h, cz - r
    );
    uvs.push(0.4, 0.72, 0.6, 0.72, 0.6, 0.88, 0.4, 0.88);
    for (let k = 0; k < 4; k++) {
      tileOffsets.push(tileUV[0], tileUV[1]);
      shades.push(1.0);
      skyLights.push(skyNorm);
      blockLights.push(blockNorm);
      colors.push(1, 1, 1);
    }
    indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
    vertCount += 4;
  }

  if (vertCount === 0) return null;
  return {
    position: new Float32Array(positions),
    uv: new Float32Array(uvs),
    tileOffset: new Float32Array(tileOffsets),
    shade: new Float32Array(shades),
    skyLight: new Float32Array(skyLights),
    blockLight: new Float32Array(blockLights),
    color: new Float32Array(colors),
    index: new Uint32Array(indices),
  };
}

function cellsEqual(a, b) {
  return (
    !!a && !!b &&
    a.id === b.id &&
    a.light === b.light &&
    a.ao0 === b.ao0 && a.ao1 === b.ao1 && a.ao2 === b.ao2 && a.ao3 === b.ao3
  );
}

// re-export for unused-import hygiene in tooling
export { isLiquid, BLOCKS };
