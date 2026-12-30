// Grid connection search for the Lianliankan rule set.
//
// Board cells are col 0..width-1, row 0..height-1. A path may travel through a
// one-cell open margin (col -1..width, row -1..height). Every cell strictly
// between the two tile cells must be free of tiles; the two endpoint cells are
// always traversable. A path may turn at most maxTurns times (default 2).
//
// The search walks every straight ray out of A and checks whether the reached
// point can finish to B with zero or one additional turn. This covers every
// axis-aligned path with at most two turns, including routes through the margin.

const DIRS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

function samePoint(p, q) {
  return p.col === q.col && p.row === q.row;
}

export function countTurns(points) {
  let turns = 0;
  let lastDir = null;
  for (let i = 1; i < points.length; i++) {
    const dc = Math.sign(points[i].col - points[i - 1].col);
    const dr = Math.sign(points[i].row - points[i - 1].row);
    if (dc === 0 && dr === 0) continue;
    const dir = `${dc},${dr}`;
    if (lastDir !== null && dir !== lastDir) turns += 1;
    lastDir = dir;
  }
  return turns;
}

/**
 * @param {{col:number,row:number}} a
 * @param {{col:number,row:number}} b
 * @param {(col:number,row:number)=>boolean} isOccupied
 * @param {number} width
 * @param {number} height
 * @param {number} maxTurns
 * @returns {{points:{col:number,row:number}[], turns:number}|null}
 */
export function findConnection(a, b, isOccupied, width, height, maxTurns = 2) {
  if (!a || !b || samePoint(a, b)) return null;
  const minC = -1;
  const maxC = width;
  const minR = -1;
  const maxR = height;

  const inside = (c, r) => c >= minC && c <= maxC && r >= minR && r <= maxR;
  const isEndpoint = (c, r) => (c === a.col && r === a.row) || (c === b.col && r === b.row);
  const blocked = (c, r) => {
    if (!inside(c, r)) return true;
    if (isEndpoint(c, r)) return false;
    if (c < 0 || c >= width || r < 0 || r >= height) return false; // open margin
    return isOccupied(c, r);
  };

  const clearBetween = (p, q) => {
    if (p.col === q.col) {
      const step = Math.sign(q.row - p.row);
      for (let r = p.row + step; r !== q.row; r += step) {
        if (blocked(p.col, r)) return false;
      }
      return true;
    }
    if (p.row === q.row) {
      const step = Math.sign(q.col - p.col);
      for (let c = p.col + step; c !== q.col; c += step) {
        if (blocked(c, p.row)) return false;
      }
      return true;
    }
    return false;
  };

  const cleanPoints = (pts) => {
    const out = [];
    for (const p of pts) {
      if (out.length === 0 || !samePoint(out[out.length - 1], p)) out.push(p);
    }
    return out;
  };

  const consider = (pts, best) => {
    const points = cleanPoints(pts);
    if (points.length < 2) return best;
    const turns = countTurns(points);
    if (turns > maxTurns) return best;
    if (
      !best ||
      turns < best.turns ||
      (turns === best.turns && points.length < best.points.length)
    ) {
      return { points, turns };
    }
    return best;
  };

  let best = null;

  // Straight shot.
  if ((a.col === b.col || a.row === b.row) && clearBetween(a, b)) {
    best = consider([a, b], best);
  }

  // Rays out of A, then finish with zero or one extra turn.
  for (const [dc, dr] of DIRS) {
    let c = a.col + dc;
    let r = a.row + dr;
    while (inside(c, r)) {
      if (blocked(c, r)) break;
      const p = { col: c, row: r };
      if (!samePoint(p, b)) {
        if ((p.col === b.col || p.row === b.row) && clearBetween(p, b)) {
          best = consider([a, p, b], best);
        }
        const corners = [
          { col: p.col, row: b.row },
          { col: b.col, row: p.row },
        ];
        for (const corner of corners) {
          if (samePoint(corner, p) || samePoint(corner, b)) continue;
          if (blocked(corner.col, corner.row)) continue;
          if (clearBetween(p, corner) && clearBetween(corner, b)) {
            best = consider([a, p, corner, b], best);
          }
        }
      }
      if (samePoint(p, b)) break;
      c += dc;
      r += dr;
    }
  }

  return best;
}

export function canConnect(a, b, isOccupied, width, height, maxTurns = 2) {
  return findConnection(a, b, isOccupied, width, height, maxTurns) !== null;
}
