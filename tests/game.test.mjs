import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS,
  boardSeedFor,
  createGame,
  makeDailySeed,
  pause,
  restoreSave,
  resume,
  selectTile,
  serializeSave,
  tick,
  useHint,
  useShuffle,
  validateSeed,
} from '../src/engine/game.js';
import {
  columnHeights,
  generateSolvableBoard,
  listMoves,
} from '../src/engine/board.js';
import { FACE_PAIRS } from '../src/engine/faces.js';

function boardFor(seed) {
  return generateSolvableBoard({
    seed: boardSeedFor('hard', seed),
    facePairs: FACE_PAIRS,
    width: 8,
    height: 9,
    heights: Array(8).fill(9),
  });
}

function playCertificate(game, certificate, now = 0) {
  let state = game;
  let event = null;
  for (const [a, b] of certificate) {
    ({ state, event } = selectTile(state, a, now));
    ({ state, event } = selectTile(state, b, now));
  }
  return { state, event };
}

test('createGame starts a 72-tile, 36-pair, 300s hard game', () => {
  const game = createGame({ seed: 'game-001', now: 0 });
  assert.equal(game.width, 8);
  assert.equal(game.height, 9);
  assert.equal(game.tiles.length, 72);
  assert.equal(game.initialCount, 72);
  assert.equal(game.timeLeftMs, 300000);
  assert.equal(game.hintsLeft, 3);
  assert.equal(game.shufflesLeft, 2);
  assert.equal(game.status, 'playing');
  assert.equal(game.score, 0);
  assert.deepEqual(columnHeights(game.tiles, 8), Array(8).fill(9));
  assert.ok(listMoves(game.tiles, 8, 9).length > 0);
});

test('same seed reproduces the same board; daily seed is stable', () => {
  const a = createGame({ seed: 'same', now: 0 });
  const b = createGame({ seed: 'same', now: 0 });
  assert.equal(JSON.stringify(a.tiles), JSON.stringify(b.tiles));
  const day = makeDailySeed(new Date(2026, 11, 30));
  assert.equal(day, 'daily-2026-12-30');
  const d1 = createGame({ seed: day, mode: 'daily', now: 0 });
  const d2 = createGame({ seed: day, mode: 'daily', now: 0 });
  assert.equal(JSON.stringify(d1.tiles), JSON.stringify(d2.tiles));
  assert.equal(validateSeed('ok seed .:-@+').ok, true);
  assert.equal(validateSeed('bad seed!').ok, false);
});

test('tick drains time, pause freezes it, resume continues', () => {
  let g = createGame({ seed: 'time', now: 0 });
  ({ state: g } = tick(g, 1000));
  assert.equal(g.timeLeftMs, 299000);
  ({ state: g } = pause(g, 1000));
  assert.equal(g.status, 'paused');
  ({ state: g } = tick(g, 60000));
  assert.equal(g.timeLeftMs, 299000);
  ({ state: g } = resume(g, 60000));
  ({ state: g } = tick(g, 61000));
  assert.equal(g.timeLeftMs, 298000);
  ({ state: g } = tick(g, 360000));
  assert.equal(g.status, 'lost');
  assert.equal(g.timeLeftMs, 0);
});

test('selecting, deselecting and switching selection', () => {
  let g = createGame({ seed: 'select', now: 0 });
  const a = g.tiles[0];
  const b = g.tiles.find((t) => t.face !== a.face);
  ({ state: g } = selectTile(g, a.id, 0));
  assert.equal(g.selectedId, a.id);
  ({ state: g } = selectTile(g, a.id, 0));
  assert.equal(g.selectedId, null);
  ({ state: g } = selectTile(g, a.id, 0));
  ({ state: g } = selectTile(g, b.id, 0));
  assert.equal(g.selectedId, b.id);
});

test('matching the first certificate pair scores 100 and compacts columns', () => {
  const board = boardFor('match');
  let g = createGame({ seed: 'match', now: 0 });
  const [a, b] = board.certificate[0];
  let event;
  ({ state: g, event } = selectTile(g, a, 0));
  ({ state: g, event } = selectTile(g, b, 0));
  assert.equal(event.type, 'match');
  assert.equal(event.points, 100);
  assert.equal(event.combo, 1);
  assert.equal(g.score, 100);
  assert.equal(g.combo, 1);
  assert.equal(g.pairsMatched, 1);
  assert.equal(g.tiles.length, 70);
  assert.equal(columnHeights(g.tiles, 8).reduce((x, y) => x + y, 0), 70);
  assert.equal(listMoves(g.tiles, 8, 9).length > 0, true);
});

test('full certificate clears the game with capped combo and time bonus', () => {
  const board = boardFor('full');
  const { state, event } = playCertificate(createGame({ seed: 'full', now: 0 }), board.certificate, 0);
  assert.equal(state.status, 'won');
  assert.equal(state.tiles.length, 0);
  assert.equal(state.pairsMatched, 36);
  assert.equal(state.maxCombo, LIMITS.comboMax);
  assert.equal(state.score, 20100 + 2400);
  assert.equal(event.type, 'win');
  assert.equal(event.bonusSeconds, 300);
  assert.equal(event.bonus, 2400);
});

test('combo expires after the window and resets to zero', () => {
  const board = boardFor('combo');
  let g = createGame({ seed: 'combo', now: 0 });
  const [a1, b1] = board.certificate[0];
  ({ state: g } = selectTile(g, a1, 0));
  ({ state: g } = selectTile(g, b1, 0));
  assert.equal(g.combo, 1);
  ({ state: g } = tick(g, LIMITS.comboWindowMs + 1));
  assert.equal(g.combo, 0);
});

test('hint reveals a legal pair, costs 15, and stops at zero', () => {
  const board = boardFor('hint');
  let g = createGame({ seed: 'hint', now: 0 });
  const [a1, b1] = board.certificate[0];
  ({ state: g } = selectTile(g, a1, 0));
  ({ state: g } = selectTile(g, b1, 0));
  const beforeScore = g.score;
  let event;
  ({ state: g, event } = useHint(g, 0));
  assert.equal(event.type, 'hint');
  assert.equal(g.hintsLeft, 2);
  assert.equal(g.score, beforeScore - 15);
  assert.ok(g.hint && g.hint.a !== undefined && g.hint.path.length >= 2);
  // The hinted pair is actually removable.
  const hintedA = g.hint.a;
  const hintedB = g.hint.b;
  ({ state: g } = selectTile(g, hintedA, 0));
  ({ state: g } = selectTile(g, hintedB, 0));
  assert.equal(g.selectedId, null);
  assert.equal(g.tiles.length, 68);
  // At zero score the penalty never goes negative.
  const empty = createGame({ seed: 'hint-penalty', now: 0 });
  ({ state: g } = useHint(empty, 0));
  assert.equal(g.score, 0);
  assert.equal(g.hintsLeft, 2);
});

test('shuffle preserves faces, costs 20, resets combo and stays solvable', () => {
  const board = boardFor('shuffle');
  let g = createGame({ seed: 'shuffle', now: 0 });
  for (let i = 0; i < 3; i++) {
    const [a, b] = board.certificate[i];
    ({ state: g } = selectTile(g, a, 0));
    ({ state: g } = selectTile(g, b, 0));
  }
  const before = new Map();
  for (const t of g.tiles) before.set(t.face, (before.get(t.face) || 0) + 1);
  const beforeJson = JSON.stringify(g.tiles);
  let event;
  ({ state: g, event } = useShuffle(g, 0));
  assert.equal(event.type, 'shuffle');
  assert.equal(g.shufflesLeft, 1);
  assert.equal(g.score, 600 - 20);
  assert.equal(g.combo, 0);
  assert.equal(g.tiles.length, 66);
  assert.notEqual(JSON.stringify(g.tiles), beforeJson);
  const after = new Map();
  for (const t of g.tiles) after.set(t.face, (after.get(t.face) || 0) + 1);
  assert.deepEqual([...after.entries()].sort(), [...before.entries()].sort());
  assert.ok(listMoves(g.tiles, 8, 9).length > 0);
});

test('save/restore round-trips and restores paused', () => {
  const board = boardFor('save');
  let g = createGame({ seed: 'save', now: 0 });
  const [a, b] = board.certificate[0];
  ({ state: g } = selectTile(g, a, 0));
  ({ state: g } = selectTile(g, b, 0));
  const saved = serializeSave(g, 1234);
  const restored = restoreSave(saved, 9999);
  assert.ok(restored);
  assert.equal(restored.status, 'paused');
  assert.equal(restored.score, g.score);
  assert.equal(restored.seed, g.seed);
  assert.equal(restored.tiles.length, g.tiles.length);
  assert.equal(JSON.stringify(restored.tiles), JSON.stringify(g.tiles));
  assert.equal(restoreSave({ ...saved, version: 99 }, 0), null);
  assert.equal(restoreSave({ ...saved, tiles: saved.tiles.slice(1) }, 0), null);
  // A gravity-illegal gap is rejected.
  const bad = JSON.parse(JSON.stringify(saved));
  bad.tiles.find((t) => t.row === 8).row = 4;
  assert.equal(restoreSave(bad, 0), null);
});

test('deadlock after a legal match triggers an automatic solvable relayout', () => {
  // 2 columns x 3 rows, faces A/B/C twice. Try all face assignments until a
  // legal move leaves no legal move; then drive the same move through the game.
  const faces = ['anchor', 'bell', 'crab'];
  const cells = [
    { col: 0, row: 1 }, { col: 0, row: 2 }, { col: 1, row: 1 }, { col: 1, row: 2 },
  ];
  // Deadlock shape: four remaining tiles in two columns, two faces, neither
  // pair connectable. We search a six-tile board and take the last move.
  const allLayouts = [];
  const seq = [0, 0, 1, 1, 2, 2];
  const positions = [
    { col: 0, row: 0 }, { col: 0, row: 1 }, { col: 0, row: 2 },
    { col: 1, row: 0 }, { col: 1, row: 1 }, { col: 1, row: 2 },
  ];
  function permutations(arr) {
    const out = [];
    const used = new Array(arr.length).fill(false);
    const cur = [];
    (function rec() {
      if (cur.length === arr.length) {
        out.push(cur.slice());
        return;
      }
      for (let i = 0; i < arr.length; i++) {
        if (used[i]) continue;
        if (i > 0 && arr[i] === arr[i - 1] && !used[i - 1]) continue;
        used[i] = true;
        cur.push(arr[i]);
        rec();
        cur.pop();
        used[i] = false;
      }
    })();
    return out;
  }
  let found = null;
  for (const perm of permutations(seq)) {
    const tiles = positions.map((p, id) => ({
      id, col: p.col, row: p.row, face: faces[perm[id]],
    }));
    const moves = listMoves(tiles, 2, 3);
    for (const m of moves) {
      const rest = tiles
        .filter((t) => t.id !== m.a.id && t.id !== m.b.id)
        .map((t) => ({ ...t }));
      // Compact remaining tiles.
      for (const col of [0, 1]) {
        const list = rest.filter((t) => t.col === col).sort((x, y) => x.row - y.row);
        list.forEach((t, i) => { t.row = 3 - list.length + i; });
      }
      if (listMoves(rest, 2, 3).length === 0) {
        found = { tiles, move: m };
        break;
      }
    }
    if (found) break;
  }
  assert.ok(found, 'a 2x3 deadlock sequence must exist');

  let g = createGame({ seed: 'deadlock', now: 0 });
  const tileCount = found.tiles.length;
  g = {
    ...g,
    width: 2,
    height: 3,
    tiles: found.tiles.map((t) => ({ ...t })),
    initialCount: tileCount,
  };
  let event;
  ({ state: g, event } = selectTile(g, found.move.a.id, 0));
  ({ state: g, event } = selectTile(g, found.move.b.id, 0));
  assert.equal(event.type, 'match');
  assert.equal(event.relayout, true);
  assert.equal(g.autoRelayouts, 1);
  assert.ok(g.tiles.length > 0);
  assert.ok(listMoves(g.tiles, g.width, g.height).length > 0);
});
