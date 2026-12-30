// EBBTIDE board model: 8 x 9 single-layer Lianliankan with column gravity.
//
// Rules
// - Tiles live in a width x height grid. Any tile may be selected.
// - Two tiles of the same face can be removed when an axis-aligned path with
//   at most two turns connects them through free cells or the one-cell open
//   margin around the board.
// - After a removal the remaining tiles in each column fall to the bottom,
//   keeping their top-to-bottom order. Columns are therefore always stacks
//   resting on the bottom row.
//
// Generation (guaranteed solvable, no retries)
// - The board is built as a schedule of pair insertions. Each insertion puts
//   one tile on the current top of two distinct columns. A column's tiles are
//   therefore ordered by the insertion rounds that used it.
// - Removing the insertions in reverse order always removes the top tile of
//   each participating column. Two top tiles in different columns can connect
//   through the empty cells above their stacks and the open top margin using
//   two turns. That reverse order is the stored solution certificate.
// - A target column-height vector is realizable exactly when its sum is even
//   and no column holds more than half the tiles; then a pair can always be
//   chosen from the two tallest columns. The initial board uses 9 tiles in
//   every column; a relayout uses a balanced vector so the condition holds for
//   every even tile count.

import { createRng, fingerprint } from './rng.js';
import { FACE_IDS, FACE_PAIRS } from './faces.js';
import { findConnection } from './pathfinder.js';

export const DEFAULT_WIDTH = 8;
export const DEFAULT_HEIGHT = 9;
export const MAX_PATH_TURNS = 2;
export const TILE_COUNT = DEFAULT_WIDTH * DEFAULT_HEIGHT;

export class GenerationError extends Error {
  constructor(seed, detail) {
    super(`Unable to generate a solvable board for seed "${seed}": ${detail}`);
    this.name = 'GenerationError';
    this.seed = seed;
  }
}

export function facePairsFromTiles(tiles) {
  const counts = new Map();
  for (const t of tiles) counts.set(t.face, (counts.get(t.face) || 0) + 1);
  const pairs = [];
  for (const face of FACE_IDS) {
    const n = counts.get(face) || 0;
    if (n % 2 !== 0) {
      throw new Error(`Tile count for face "${face}" is odd (${n}); cannot form pairs`);
    }
    for (let i = 0; i < n / 2; i++) pairs.push(face);
  }
  for (const face of counts.keys()) {
    if (!FACE_IDS.includes(face)) throw new Error(`Unknown face "${face}"`);
  }
  return pairs;
}

export function columnHeights(tiles, width = DEFAULT_WIDTH) {
  const heights = new Array(width).fill(0);
  for (const t of tiles) {
    if (!Number.isInteger(t.col) || t.col < 0 || t.col >= width) {
      throw new Error(`Tile ${t.id} has an out-of-range column ${t.col}`);
    }
    heights[t.col] += 1;
  }
  return heights;
}

export function balancedHeights(total, width = DEFAULT_WIDTH) {
  if (!Number.isInteger(total) || total < 0) throw new Error('total must be a non-negative integer');
  const base = Math.floor(total / width);
  const extra = total % width;
  return Array.from({ length: width }, (_, c) => base + (c < extra ? 1 : 0));
}

// Turn a height vector into a list of [colA, colB] insertions. Pairing the two
// tallest columns keeps "max <= half of the remaining total" true.
export function scheduleEdges(heights, rng, seed = '') {
  const width = heights.length;
  const degrees = heights.slice();
  let total = degrees.reduce((a, b) => a + b, 0);
  if (total % 2 !== 0) throw new GenerationError(seed, 'odd tile count');
  const max = Math.max(0, ...degrees);
  if (max > total / 2) throw new GenerationError(seed, 'one column holds more than half the tiles');

  const edges = [];
  while (total > 0) {
    const active = [];
    for (let c = 0; c < width; c++) {
      if (degrees[c] > 0) active.push(c);
    }
    if (active.length < 2) throw new GenerationError(seed, 'fewer than two active columns');
    const tieKey = new Map();
    for (const c of active) tieKey.set(c, rng.next());
    active.sort((a, b) => degrees[b] - degrees[a] || tieKey.get(a) - tieKey.get(b));
    const c1 = active[0];
    const c2 = active[1];
    edges.push([c1, c2]);
    degrees[c1] -= 1;
    degrees[c2] -= 1;
    total -= 2;
  }
  return edges;
}

/**
 * Generate a board with a stored, complete solution certificate.
 *
 * @param {{seed:string, facePairs:string[], width?:number, height?:number, heights?:number[]}} options
 */
export function generateSolvableBoard({
  seed,
  facePairs = FACE_PAIRS,
  width = DEFAULT_WIDTH,
  height = DEFAULT_HEIGHT,
  heights = null,
}) {
  if (!Array.isArray(facePairs)) throw new Error('facePairs must be an array');
  const tileCount = facePairs.length * 2;
  const targetHeights =
    heights === null
      ? Array.from({ length: width }, () => height)
      : heights.slice();
  if (targetHeights.length !== width) {
    throw new Error(`heights must have ${width} entries`);
  }
  let sum = 0;
  for (const h of targetHeights) {
    if (!Number.isInteger(h) || h < 0 || h > height) {
      throw new Error(`height ${h} is outside 0..${height}`);
    }
    sum += h;
  }
  if (sum !== tileCount) {
    throw new Error(`heights sum to ${sum}, but the face pairs need ${tileCount} tiles`);
  }
  if (tileCount === 0) {
    return { seed: String(seed), width, height, tiles: [], certificate: [], heights: targetHeights, fingerprint: fingerprint([]) };
  }
  if (tileCount % 2 !== 0) throw new Error('tileCount must be even');

  const rootRng = createRng(String(seed));
  const edgeRng = rootRng.fork('edges');
  const faceRng = rootRng.fork('faces');
  const edges = scheduleEdges(targetHeights, edgeRng, String(seed));
  const shuffledFaces = faceRng.shuffle(facePairs.slice());

  const rawTiles = [];
  const countPerColumn = new Array(width).fill(0);
  edges.forEach((edge, round) => {
    for (const col of edge) {
      const depth = countPerColumn[col];
      rawTiles.push({
        col,
        row: height - 1 - depth,
        face: shuffledFaces[round],
        round,
      });
      countPerColumn[col] += 1;
    }
  });

  // Row-major ids keep output stable and easy to inspect.
  rawTiles.sort((a, b) => a.row - b.row || a.col - b.col);
  const edgeIds = edges.map(() => []);
  const tiles = rawTiles.map((t, id) => {
    edgeIds[t.round].push(id);
    return { id, col: t.col, row: t.row, face: t.face };
  });
  const insertionOrder = edgeIds;
  const certificate = edgeIds.map((pair) => pair.slice()).reverse();

  return {
    seed: String(seed),
    width,
    height,
    tiles,
    certificate,
    insertionOrder,
    heights: targetHeights,
    fingerprint: fingerprint({ width, height, tiles }),
  };
}

export function findMoveBetween(tileA, tileB, tiles, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT) {
  if (!tileA || !tileB || tileA.id === tileB.id) return null;
  if (tileA.face !== tileB.face) return null;
  if (tileA.col === tileB.col && tileA.row === tileB.row) return null;
  const occupied = new Set(tiles.map((t) => `${t.col},${t.row}`));
  const isOccupied = (col, row) => occupied.has(`${col},${row}`);
  const connection = findConnection(tileA, tileB, isOccupied, width, height, MAX_PATH_TURNS);
  if (!connection) return null;
  return {
    a: { id: tileA.id, col: tileA.col, row: tileA.row, face: tileA.face },
    b: { id: tileB.id, col: tileB.col, row: tileB.row, face: tileB.face },
    path: connection.points,
    turns: connection.turns,
  };
}

/**
 * All legal pairs in deterministic order (face order, then row-major).
 * Every tile is selectable; only the path and the face matter.
 */
export function listMoves(tiles, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT, limit = 0) {
  const occupied = new Set(tiles.map((t) => `${t.col},${t.row}`));
  const isOccupied = (col, row) => occupied.has(`${col},${row}`);
  const byFace = new Map();
  for (const t of tiles) {
    if (!byFace.has(t.face)) byFace.set(t.face, []);
    byFace.get(t.face).push(t);
  }
  const moves = [];
  for (const face of FACE_IDS) {
    const list = byFace.get(face);
    if (!list || list.length < 2) continue;
    list.sort((a, b) => a.row - b.row || a.col - b.col);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const connection = findConnection(list[i], list[j], isOccupied, width, height, MAX_PATH_TURNS);
        if (connection) {
          moves.push({
            a: { id: list[i].id, col: list[i].col, row: list[i].row, face: list[i].face },
            b: { id: list[j].id, col: list[j].col, row: list[j].row, face: list[j].face },
            path: connection.points,
            turns: connection.turns,
          });
          if (limit > 0 && moves.length >= limit) return moves;
        }
      }
    }
  }
  return moves;
}

export function hasValidMove(tiles, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT) {
  return listMoves(tiles, width, height, 1).length > 0;
}

// Compact every column onto the bottom rows, preserving top-to-bottom order.
export function applyGravity(tiles, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT) {
  const byCol = Array.from({ length: width }, () => []);
  for (const t of tiles) {
    if (t.col < 0 || t.col >= width) throw new Error(`Tile ${t.id} has column ${t.col}`);
    byCol[t.col].push(t);
  }
  const out = [];
  for (let c = 0; c < width; c++) {
    const list = byCol[c].slice().sort((a, b) => a.row - b.row);
    const n = list.length;
    list.forEach((t, i) => {
      out.push({ ...t, row: height - n + i });
    });
  }
  return out.sort((a, b) => a.row - b.row || a.col - b.col);
}

// Verify a full certificate under the real rules, including gravity.
export function verifyCertificate(tiles, certificate, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT) {
  let remaining = tiles.map((t) => ({ ...t }));
  for (let step = 0; step < certificate.length; step++) {
    const [idA, idB] = certificate[step];
    const a = remaining.find((t) => t.id === idA);
    const b = remaining.find((t) => t.id === idB);
    if (!a || !b) return { ok: false, step, error: `tile ${!a ? idA : idB} already removed` };
    const move = findMoveBetween(a, b, remaining, width, height);
    if (!move) {
      return {
        ok: false,
        step,
        error: `pair ${idA}-${idB} is not removable (face ${a.face}/${b.face}, cells ${a.col},${a.row} & ${b.col},${b.row})`,
      };
    }
    remaining = applyGravity(
      remaining.filter((t) => t.id !== idA && t.id !== idB),
      width,
      height,
    );
  }
  if (remaining.length !== 0) {
    return { ok: false, step: certificate.length, error: `${remaining.length} tiles left` };
  }
  return { ok: true, steps: certificate.length };
}

// Rebuild the remaining tiles into a balanced, solvable board.
export function relayoutBoard(tiles, seed, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT) {
  if (!tiles || tiles.length === 0) return null;
  const facePairs = facePairsFromTiles(tiles);
  const heights = balancedHeights(tiles.length, width);
  return generateSolvableBoard({
    seed: `${seed}/relayout`,
    facePairs,
    width,
    height,
    heights,
  });
}

export function validMovesCount(tiles, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT) {
  return listMoves(tiles, width, height).length;
}
