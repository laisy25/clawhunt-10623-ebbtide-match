// Pure rules for 「落潮连线 · 困难」 (EBBTIDE MATCH).
//
// Every action takes an explicit `now` (milliseconds) so timer, combo and pause
// behaviour are deterministic. The UI owns rendering and localStorage; this
// module owns the board, score, timer, hint/shuffle resources and win/lose
// state.

import {
  DEFAULT_HEIGHT,
  DEFAULT_WIDTH,
  MAX_PATH_TURNS,
  applyGravity,
  facePairsFromTiles,
  findMoveBetween,
  generateSolvableBoard,
  listMoves,
  relayoutBoard,
} from './board.js';
import { FACE_IDS, FACE_PAIRS } from './faces.js';

export const RULES_VERSION = '0.1.0';
export const SAVE_VERSION = 1;

export const LIMITS = Object.freeze({
  timeLimitMs: 5 * 60 * 1000,
  hints: 3,
  shuffles: 2,
  baseScore: 100,
  comboWindowMs: 5000,
  comboMax: 6,
  hintPenalty: 15,
  shufflePenalty: 20,
  timeBonusPerSecond: 8,
});

export const BOARD_SEED_PREFIX = 'ebbtide-v1';
export const PAIRS_TOTAL = FACE_PAIRS.length;

export function boardSeedFor(mode, seed) {
  return `${BOARD_SEED_PREFIX}/${mode}/${seed}`;
}

export function makeDailySeed(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `daily-${y}-${m}-${d}`;
}

export function validateSeed(seed) {
  const s = String(seed ?? '').trim();
  if (s.length < 1) return { ok: false, reason: '种子不能为空' };
  if (s.length > 64) return { ok: false, reason: '种子最长 64 个字符' };
  if (!/^[\w.:\-@+ ]+$/u.test(s)) {
    return { ok: false, reason: '种子只能包含字母、数字、空格和 _ . : - @ +' };
  }
  return { ok: true, value: s };
}

export function createGame({
  seed,
  mode = 'hard',
  width = DEFAULT_WIDTH,
  height = DEFAULT_HEIGHT,
  facePairs = FACE_PAIRS,
  now = 0,
  timeLimitMs = LIMITS.timeLimitMs,
  hints = LIMITS.hints,
  shuffles = LIMITS.shuffles,
} = {}) {
  if (!seed) throw new Error('seed is required');
  const board = generateSolvableBoard({
    seed: boardSeedFor(mode, seed),
    facePairs,
    width,
    height,
    heights: Array.from({ length: width }, () => height),
  });
  return {
    rulesVersion: RULES_VERSION,
    mode,
    seed: String(seed),
    width,
    height,
    tiles: board.tiles,
    initialCount: board.tiles.length,
    score: 0,
    combo: 0,
    maxCombo: 0,
    comboDeadlineMs: 0,
    comboGraceMs: 0,
    timeLeftMs: timeLimitMs,
    timeLimitMs,
    hintsLeft: hints,
    shufflesLeft: shuffles,
    moves: 0,
    pairsMatched: 0,
    relayouts: 0,
    autoRelayouts: 0,
    shuffleCount: 0,
    selectedId: null,
    hint: null,
    status: 'playing',
    lastTickAt: now,
    startedAt: now,
  };
}

function withState(state, patch) {
  return { ...state, ...patch };
}

export function tick(state, now) {
  if (state.status !== 'playing') return { state, event: null };
  const patch = {};
  const delta = Math.max(0, now - state.lastTickAt);
  if (delta > 0) {
    patch.timeLeftMs = Math.max(0, state.timeLeftMs - delta);
    patch.lastTickAt = now;
  }
  let event = null;
  if (state.combo > 0 && now > state.comboDeadlineMs) {
    patch.combo = 0;
    patch.comboDeadlineMs = 0;
    patch.comboGraceMs = 0;
    event = { type: 'combo-reset' };
  }
  if ((patch.timeLeftMs ?? state.timeLeftMs) <= 0) {
    patch.timeLeftMs = 0;
    patch.status = 'lost';
    patch.selectedId = null;
    patch.hint = null;
    event = { type: 'lose', reason: 'timeout' };
  }
  if (Object.keys(patch).length === 0) return { state, event: null };
  return { state: withState(state, patch), event };
}

export function pause(state, now) {
  if (state.status !== 'playing') return { state, event: { type: 'ignored' } };
  const { state: s } = tick(state, now);
  const grace = s.combo > 0 ? Math.max(0, s.comboDeadlineMs - now) : 0;
  const next = withState(s, {
    status: 'paused',
    comboGraceMs: grace,
    comboDeadlineMs: 0,
    lastTickAt: now,
  });
  return { state: next, event: { type: 'pause' } };
}

export function resume(state, now) {
  if (state.status !== 'paused') return { state, event: { type: 'ignored' } };
  const next = withState(state, {
    status: 'playing',
    lastTickAt: now,
    comboDeadlineMs: state.combo > 0 ? now + (state.comboGraceMs || 0) : 0,
    comboGraceMs: 0,
  });
  return { state: next, event: { type: 'resume' } };
}

function doRelayout(state, label, auto = false) {
  const nextSeed = `${boardSeedFor(state.mode, state.seed)}/${label}/${state.relayouts}`;
  const board = relayoutBoard(state.tiles, nextSeed, state.width, state.height);
  if (!board) return null;
  return withState(state, {
    tiles: board.tiles,
    selectedId: null,
    hint: null,
    relayouts: state.relayouts + 1,
    autoRelayouts: auto ? state.autoRelayouts + 1 : state.autoRelayouts,
  });
}

function findTile(state, id) {
  return state.tiles.find((t) => t.id === id);
}

/**
 * Select a tile. Clicking the selected tile deselects it; clicking another
 * tile either matches (same face + <=2-turn path) or moves the selection.
 */
export function selectTile(state, tileId, now) {
  if (state.status !== 'playing') return { state, event: { type: 'ignored' } };
  const { state: s0, event: tickEvent } = tick(state, now);
  if (s0.status !== 'playing') return { state: s0, event: tickEvent };
  const s = s0;

  const tile = findTile(s, tileId);
  if (!tile) return { state: s, event: { type: 'invalid', reason: 'missing' } };

  if (s.selectedId === tileId) {
    return { state: withState(s, { selectedId: null, hint: null }), event: { type: 'deselect' } };
  }

  if (s.selectedId === null) {
    return { state: withState(s, { selectedId: tileId, hint: null }), event: { type: 'select', tileId } };
  }

  const first = findTile(s, s.selectedId);
  if (first && first.face === tile.face) {
    const move = findMoveBetween(first, tile, s.tiles, s.width, s.height);
    if (move) {
      const combo = Math.min(LIMITS.comboMax, s.combo + 1);
      const points = LIMITS.baseScore * combo;
      let next = withState(s, {
        tiles: applyGravity(
          s.tiles.filter((t) => t.id !== first.id && t.id !== tileId),
          s.width,
          s.height,
        ),
        selectedId: null,
        hint: null,
        combo,
        maxCombo: Math.max(s.maxCombo || 0, combo),
        comboDeadlineMs: now + LIMITS.comboWindowMs,
        comboGraceMs: 0,
        score: s.score + points,
        moves: s.moves + 1,
        pairsMatched: s.pairsMatched + 1,
      });
      const event = {
        type: 'match',
        pair: [first.id, tileId],
        path: move.path,
        turns: move.turns,
        points,
        combo,
        relayout: false,
      };
      if (next.tiles.length === 0) {
        const bonusSeconds = Math.max(0, Math.floor(next.timeLeftMs / 1000));
        const bonus = bonusSeconds * LIMITS.timeBonusPerSecond;
        next = withState(next, {
          status: 'won',
          score: next.score + bonus,
          comboDeadlineMs: 0,
          comboGraceMs: 0,
          bonus,
          bonusSeconds,
        });
        event.type = 'win';
        event.bonus = bonus;
        event.bonusSeconds = bonusSeconds;
        return { state: next, event };
      }
      // A player can still create a deadlock. Rebuild a solvable board from the
      // remaining faces (balanced column heights) so the run can always finish.
      if (listMoves(next.tiles, next.width, next.height, 1).length === 0) {
        const rebuilt = doRelayout(next, 'auto', true);
        if (rebuilt) {
          next = rebuilt;
          event.relayout = true;
        }
      }
      return { state: next, event };
    }
  }

  return {
    state: withState(s, { selectedId: tileId, hint: null }),
    event: { type: 'select', tileId, replaced: s.selectedId },
  };
}

export function useHint(state, now) {
  if (state.status !== 'playing') return { state, event: { type: 'ignored' } };
  const { state: s0, event: tickEvent } = tick(state, now);
  if (s0.status !== 'playing') return { state: s0, event: tickEvent };
  if (s0.hintsLeft <= 0) return { state: s0, event: { type: 'no-hints' } };
  let s = s0;
  let relayout = false;
  let moves = listMoves(s.tiles, s.width, s.height);
  if (moves.length === 0) {
    const rebuilt = doRelayout(s, 'hint', true);
    if (!rebuilt) return { state: s0, event: { type: 'invalid', reason: 'no-move' } };
    s = rebuilt;
    relayout = true;
    moves = listMoves(s.tiles, s.width, s.height);
    if (moves.length === 0) return { state: s0, event: { type: 'invalid', reason: 'no-move' } };
  }
  const move = moves[0];
  const next = withState(s, {
    hintsLeft: s.hintsLeft - 1,
    score: Math.max(0, s.score - LIMITS.hintPenalty),
    hint: { a: move.a.id, b: move.b.id, path: move.path, turns: move.turns },
    selectedId: null,
  });
  return { state: next, event: { type: 'hint', move, relayout } };
}

export function useShuffle(state, now) {
  if (state.status !== 'playing') return { state, event: { type: 'ignored' } };
  const { state: s0, event: tickEvent } = tick(state, now);
  if (s0.status !== 'playing') return { state: s0, event: tickEvent };
  if (s0.shufflesLeft <= 0) return { state: s0, event: { type: 'no-shuffles' } };
  const rebuilt = doRelayout(s0, 'manual', false);
  if (!rebuilt) return { state: s0, event: { type: 'invalid', reason: 'shuffle-failed' } };
  const next = withState(rebuilt, {
    shufflesLeft: s0.shufflesLeft - 1,
    shuffleCount: s0.shuffleCount + 1,
    score: Math.max(0, s0.score - LIMITS.shufflePenalty),
    combo: 0,
    comboDeadlineMs: 0,
    comboGraceMs: 0,
  });
  return { state: next, event: { type: 'shuffle' } };
}

export function clearHint(state) {
  if (!state.hint) return state;
  return withState(state, { hint: null });
}

export function serializeSave(state, now) {
  const grace =
    state.combo > 0
      ? state.comboDeadlineMs > 0
        ? Math.max(0, state.comboDeadlineMs - now)
        : state.comboGraceMs || 0
      : 0;
  return {
    version: SAVE_VERSION,
    rulesVersion: state.rulesVersion,
    mode: state.mode,
    seed: state.seed,
    width: state.width,
    height: state.height,
    tiles: state.tiles.map((t) => ({ ...t })),
    initialCount: state.initialCount,
    score: state.score,
    combo: state.combo,
    maxCombo: state.maxCombo || 0,
    comboGraceMs: grace,
    timeLeftMs: state.timeLeftMs,
    timeLimitMs: state.timeLimitMs,
    hintsLeft: state.hintsLeft,
    shufflesLeft: state.shufflesLeft,
    moves: state.moves,
    pairsMatched: state.pairsMatched,
    relayouts: state.relayouts,
    autoRelayouts: state.autoRelayouts || 0,
    shuffleCount: state.shuffleCount,
    status: 'paused',
    savedAt: now,
  };
}

function isInt(v) {
  return Number.isInteger(v);
}

export function restoreSave(data, now) {
  if (!data || typeof data !== 'object') return null;
  if (data.version !== SAVE_VERSION) return null;
  if (!Array.isArray(data.tiles)) return null;
  if (typeof data.seed !== 'string' || typeof data.mode !== 'string') return null;
  if (!isInt(data.width) || !isInt(data.height)) return null;
  if (!isInt(data.timeLeftMs) || data.timeLeftMs <= 0) return null;
  if (!isInt(data.timeLimitMs) || data.timeLimitMs <= 0) return null;
  if (!isInt(data.score) || data.score < 0) return null;
  if (!isInt(data.hintsLeft) || data.hintsLeft < 0) return null;
  if (!isInt(data.shufflesLeft) || data.shufflesLeft < 0) return null;
  const tiles = data.tiles;
  if (tiles.length === 0 || tiles.length % 2 !== 0) return null;
  const seenIds = new Set();
  const seenCells = new Set();
  for (const t of tiles) {
    if (!isInt(t.id) || !isInt(t.col) || !isInt(t.row) || typeof t.face !== 'string') return null;
    if (!FACE_IDS.includes(t.face)) return null;
    if (seenIds.has(t.id)) return null;
    seenIds.add(t.id);
    if (t.col < 0 || t.col >= data.width || t.row < 0 || t.row >= data.height) return null;
    const key = `${t.col},${t.row}`;
    if (seenCells.has(key)) return null;
    seenCells.add(key);
  }
  // Gravity shape: every column's tiles must be a contiguous stack at the bottom.
  const byCol = Array.from({ length: data.width }, () => []);
  for (const t of tiles) byCol[t.col].push(t.row);
  for (const rows of byCol) {
    rows.sort((a, b) => a - b);
    for (let i = 0; i < rows.length; i++) {
      if (rows[i] !== data.height - rows.length + i) return null;
    }
  }
  return {
    rulesVersion: RULES_VERSION,
    mode: data.mode,
    seed: data.seed,
    width: data.width,
    height: data.height,
    tiles: tiles.map((t) => ({ ...t })),
    initialCount: isInt(data.initialCount) ? data.initialCount : tiles.length,
    score: data.score,
    combo: isInt(data.combo) ? data.combo : 0,
    maxCombo: isInt(data.maxCombo) ? data.maxCombo : 0,
    comboDeadlineMs: 0,
    comboGraceMs: isInt(data.comboGraceMs) ? data.comboGraceMs : 0,
    timeLeftMs: data.timeLeftMs,
    timeLimitMs: data.timeLimitMs,
    hintsLeft: data.hintsLeft,
    shufflesLeft: data.shufflesLeft,
    moves: isInt(data.moves) ? data.moves : 0,
    pairsMatched: isInt(data.pairsMatched)
      ? data.pairsMatched
      : (Math.max(0, data.initialCount || tiles.length) - tiles.length) / 2,
    relayouts: isInt(data.relayouts) ? data.relayouts : 0,
    autoRelayouts: isInt(data.autoRelayouts) ? data.autoRelayouts : 0,
    shuffleCount: isInt(data.shuffleCount) ? data.shuffleCount : 0,
    selectedId: null,
    hint: null,
    status: 'paused',
    lastTickAt: now,
    startedAt: now,
  };
}

export { MAX_PATH_TURNS, facePairsFromTiles };
