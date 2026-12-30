import test from 'node:test';
import assert from 'node:assert/strict';
import { countTurns, findConnection } from '../src/engine/pathfinder.js';

const W = 5;
const H = 5;

function occupiedFrom(list) {
  const set = new Set(list.map(([c, r]) => `${c},${r}`));
  return (c, r) => set.has(`${c},${r}`);
}

function shape(points) {
  return points.map((p) => [p.col, p.row]);
}

test('straight connection with no turns', () => {
  const conn = findConnection({ col: 1, row: 1 }, { col: 3, row: 1 }, occupiedFrom([]), W, H);
  assert.ok(conn);
  assert.equal(conn.turns, 0);
  assert.deepEqual(shape(conn.points), [[1, 1], [3, 1]]);
});

test('one-turn connection between diagonal cells', () => {
  const conn = findConnection({ col: 1, row: 1 }, { col: 3, row: 3 }, occupiedFrom([]), W, H);
  assert.ok(conn);
  assert.equal(conn.turns, 1);
  assert.equal(conn.points.length, 3);
});

test('two-turn connection around a blocked cell', () => {
  const blocked = occupiedFrom([[2, 1]]);
  const conn = findConnection({ col: 1, row: 1 }, { col: 3, row: 1 }, blocked, W, H);
  assert.ok(conn);
  assert.equal(conn.turns, 2);
  const pts = shape(conn.points);
  assert.deepEqual(pts[0], [1, 1]);
  assert.deepEqual(pts[pts.length - 1], [3, 1]);
  assert.ok(pts[1][1] === 0 || pts[1][1] === -1);
});

test('two-turn path exists when one channel is open', () => {
  const blocked = occupiedFrom([[2, 1], [2, 2], [2, 3], [2, 4]]);
  const conn = findConnection({ col: 1, row: 1 }, { col: 3, row: 1 }, blocked, W, H);
  assert.ok(conn);
  assert.equal(conn.turns, 2);
});

test('paths may use the outer margin with exactly two turns', () => {
  const blocked = occupiedFrom([[1, 0], [2, 0], [3, 0]]);
  const conn = findConnection({ col: 1, row: 0 }, { col: 3, row: 0 }, blocked, W, H);
  assert.ok(conn);
  assert.equal(conn.turns, 2);
  assert.deepEqual(shape(conn.points), [[1, 0], [1, -1], [3, -1], [3, 0]]);
});

test('more than two turns is rejected', () => {
  // 7x7 maze. A=(1,1), B=(5,1). The columns above A and B are blocked, so the
  // open margin is not a 2-turn shortcut; the remaining corridor zig-zags.
  const blocked = occupiedFrom([
    // A column: block the top margin, allow the long downward leg.
    [1, 0], [1, 6],
    // row 1: block the direct horizontal line, keep the left exit.
    [2, 1], [3, 1], [4, 1],
    // row 5: right-hand limit of the first leg.
    [4, 5], [5, 5], [6, 5],
    // column 3: force the turn at row 3.
    [3, 2],
    // row 3: force the turn at column 5.
    [2, 3], [6, 3],
    // B column: block the top and the lower escape.
    [5, 0], [5, 4], [5, 5], [5, 6],
  ]);
  // A known legal route: A(1,1) down, right, up, right, up to B(5,1).
  const route = [
    [1, 1], [1, 5], [3, 5], [3, 3], [5, 3], [5, 1],
  ];
  assert.equal(countTurns(route.map(([col, row]) => ({ col, row }))), 4);
  for (const [c, r] of route.slice(1, -1)) {
    assert.equal(blocked(c, r), false, `route cell ${c},${r} must be free`);
  }
  const conn2 = findConnection({ col: 1, row: 1 }, { col: 5, row: 1 }, blocked, 7, 7, 2);
  assert.equal(conn2, null);
});

test('occupied endpoints do not block their own path', () => {
  const occ = occupiedFrom([[1, 1], [3, 1]]);
  const conn = findConnection({ col: 1, row: 1 }, { col: 3, row: 1 }, occ, W, H);
  // Row 1 cell 2 is free, so the straight path is legal.
  assert.ok(conn);
  assert.equal(conn.turns, 0);
});

test('a fully blocked middle cell rejects a straight path', () => {
  const occ = occupiedFrom([[2, 1]]);
  const straight = findConnection({ col: 1, row: 1 }, { col: 3, row: 1 }, occ, W, H, 0);
  assert.equal(straight, null);
});

test('countTurns counts direction changes', () => {
  assert.equal(countTurns([{ col: 0, row: 0 }, { col: 0, row: 2 }]), 0);
  assert.equal(
    countTurns([{ col: 0, row: 0 }, { col: 0, row: 2 }, { col: 2, row: 2 }]),
    1,
  );
  assert.equal(
    countTurns([
      { col: 0, row: 0 },
      { col: 0, row: 2 },
      { col: 2, row: 2 },
      { col: 2, row: 4 },
    ]),
    2,
  );
});
