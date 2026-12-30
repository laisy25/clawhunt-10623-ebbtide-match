import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_HEIGHT,
  DEFAULT_WIDTH,
  applyGravity,
  balancedHeights,
  columnHeights,
  facePairsFromTiles,
  generateSolvableBoard,
  listMoves,
  relayoutBoard,
  verifyCertificate,
} from '../src/engine/board.js';
import { FACE_IDS, FACE_PAIRS } from '../src/engine/faces.js';

test('initial board is 8x9, 72 tiles, 18 faces x 4', () => {
  const board = generateSolvableBoard({
    seed: 'board-001',
    facePairs: FACE_PAIRS,
    height: DEFAULT_HEIGHT,
    width: DEFAULT_WIDTH,
    heights: Array.from({ length: DEFAULT_WIDTH }, () => DEFAULT_HEIGHT),
  });
  assert.equal(board.width, 8);
  assert.equal(board.height, 9);
  assert.equal(board.tiles.length, 72);
  const counts = new Map();
  for (const t of board.tiles) counts.set(t.face, (counts.get(t.face) || 0) + 1);
  assert.equal(counts.size, 18);
  for (const face of FACE_IDS) assert.equal(counts.get(face), 4, face);
  assert.deepEqual(columnHeights(board.tiles, 8), Array(8).fill(9));
});

test('same seed is byte-identical; different seed differs', () => {
  const opts = {
    facePairs: FACE_PAIRS,
    width: 8,
    height: 9,
    heights: Array(8).fill(9),
  };
  const a = generateSolvableBoard({ seed: 'same-seed', ...opts });
  const b = generateSolvableBoard({ seed: 'same-seed', ...opts });
  const c = generateSolvableBoard({ seed: 'other-seed', ...opts });
  assert.equal(JSON.stringify(a.tiles), JSON.stringify(b.tiles));
  assert.equal(a.fingerprint, b.fingerprint);
  assert.notEqual(a.fingerprint, c.fingerprint);
});

test('certificate clears 120 seeds under <=2-turn + gravity rules', () => {
  for (let i = 0; i < 120; i++) {
    const board = generateSolvableBoard({
      seed: `cert-${String(i).padStart(3, '0')}`,
      facePairs: FACE_PAIRS,
      width: 8,
      height: 9,
      heights: Array(8).fill(9),
    });
    const result = verifyCertificate(board.tiles, board.certificate, 8, 9);
    assert.equal(result.ok, true, `seed ${i}: ${result.error || ''}`);
    assert.equal(result.steps, 36);
  }
});

test('certificate pairs are same-face and remove top tiles', () => {
  const board = generateSolvableBoard({
    seed: 'top-check',
    facePairs: FACE_PAIRS,
    width: 8,
    height: 9,
    heights: Array(8).fill(9),
  });
  const byId = new Map(board.tiles.map((t) => [t.id, t]));
  const heights = columnHeights(board.tiles, 8);
  for (const [a, b] of board.certificate) {
    const ta = byId.get(a);
    const tb = byId.get(b);
    assert.equal(ta.face, tb.face);
    assert.notEqual(ta.col, tb.col);
    assert.equal(ta.row, 9 - heights[ta.col]);
    assert.equal(tb.row, 9 - heights[tb.col]);
    heights[ta.col] -= 1;
    heights[tb.col] -= 1;
  }
  assert.deepEqual(heights, Array(8).fill(0));
});

test('relayout balances columns, preserves faces, and is solvable', () => {
  const board = generateSolvableBoard({
    seed: 'relayout-source',
    facePairs: FACE_PAIRS,
    width: 8,
    height: 9,
    heights: Array(8).fill(9),
  });
  // Remove 10 certificate pairs, then gravity.
  let tiles = board.tiles;
  for (let i = 0; i < 10; i++) {
    const [a, b] = board.certificate[i];
    tiles = applyGravity(tiles.filter((t) => t.id !== a && t.id !== b), 8, 9);
  }
  const before = new Map();
  for (const t of tiles) before.set(t.face, (before.get(t.face) || 0) + 1);
  const rebuilt = relayoutBoard(tiles, 'relayout-test', 8, 9);
  assert.ok(rebuilt);
  assert.equal(rebuilt.tiles.length, tiles.length);
  assert.equal(rebuilt.certificate.length, tiles.length / 2);
  assert.deepEqual(columnHeights(rebuilt.tiles, 8), balancedHeights(tiles.length, 8));
  const after = new Map();
  for (const t of rebuilt.tiles) after.set(t.face, (after.get(t.face) || 0) + 1);
  assert.deepEqual([...after.entries()].sort(), [...before.entries()].sort());
  assert.equal(verifyCertificate(rebuilt.tiles, rebuilt.certificate, 8, 9).ok, true);
  assert.ok(listMoves(rebuilt.tiles, 8, 9).length > 0);
});

test('relayout works for every even remaining count from 2 to 72', () => {
  const board = generateSolvableBoard({
    seed: 'relayout-counts',
    facePairs: FACE_PAIRS,
    width: 8,
    height: 9,
    heights: Array(8).fill(9),
  });
  const byId = new Map(board.tiles.map((t) => [t.id, t]));
  for (let pairsLeft = 1; pairsLeft <= 36; pairsLeft++) {
    // Keep the first `pairsLeft` certificate pairs: a face-even, playable slice.
    const ids = new Set();
    for (const [a, b] of board.certificate.slice(0, pairsLeft)) {
      ids.add(a);
      ids.add(b);
    }
    const compacted = applyGravity(
      [...ids].map((id) => ({ ...byId.get(id) })),
      8,
      9,
    );
    const pairs = facePairsFromTiles(compacted);
    assert.equal(pairs.length * 2, compacted.length);
    const rebuilt = relayoutBoard(compacted, `n-${compacted.length}`, 8, 9);
    assert.ok(rebuilt, `n=${compacted.length}`);
    assert.equal(
      verifyCertificate(rebuilt.tiles, rebuilt.certificate, 8, 9).ok,
      true,
      `n=${compacted.length}`,
    );
  }
});

test('gravity compacts each column and preserves order', () => {
  const tiles = [
    { id: 0, col: 0, row: 0, face: 'anchor' },
    { id: 1, col: 0, row: 2, face: 'bell' },
    { id: 2, col: 2, row: 5, face: 'crab' },
  ];
  const out = applyGravity(tiles, 8, 9);
  const col0 = out.filter((t) => t.col === 0).sort((a, b) => a.row - b.row);
  assert.deepEqual(col0.map((t) => t.face), ['anchor', 'bell']);
  assert.deepEqual(col0.map((t) => t.row), [7, 8]);
  const col2 = out.filter((t) => t.col === 2);
  assert.equal(col2[0].row, 8);
});
