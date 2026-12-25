// Assemble a puzzle from its pieces alone.
//
// 1. Join: every open edge looks up its two best fits. A pair is trusted when each is the
//    other's best and the runner-up is clearly worse. Trusted pairs join groups of pieces,
//    clearest first. Repeat with the edges still open, then with a looser demand.
// 2. Fill: the largest group takes in the remaining pieces one at a time, always at a spot
//    with the most neighbours, since several seams together tell more than one.

import { cheapestTwo, clarity, Edges } from "./edges.js";
import { STEP } from "./simulator.js";

// Best fit / runner-up may be at most this. Loosened step by step.
const CLARITY = [0.3, 0.5, 0.7, 0.85, 1];

/** Returns { placement, checks }: placement[i] = [row, col, turns]. */
export function solve(puzzle) {
  const edges = new Edges(puzzle);
  const board = new Board(puzzle);
  for (const limit of CLARITY) while (joinRound(board, edges, limit) > 0);
  return { placement: fill(board, edges), checks: edges.checks };
}

const id = (r, c) => `${r},${c}`;

/** Groups of joined pieces. A group maps "row,col" to a piece, in its own coordinates. */
class Board {
  constructor({ pieces, rows, cols, rotated }) {
    this.group = pieces.map((_, i) => new Map([[id(0, 0), i]])); // piece -> its group
    this.place = pieces.map(() => [0, 0, 0]);
    this.shapes = rotated ? [[rows, cols], [cols, rows]] : [[rows, cols]];
  }

  fitsFrame(cells) {
    let [top, left, bottom, right] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [r, c] of cells) {
      top = Math.min(top, r);
      bottom = Math.max(bottom, r);
      left = Math.min(left, c);
      right = Math.max(right, c);
    }
    return this.shapes.some(([h, w]) => bottom - top < h && right - left < w);
  }

  /** Which way an edge points on the board, and the cell it looks into. */
  facing(edge) {
    const [r, c, k] = this.place[edge >> 2];
    const direction = (edge + k) % 4;
    return { direction, cell: [r + STEP[direction][0], c + STEP[direction][1]] };
  }

  isOpen(edge) {
    return !this.group[edge >> 2].has(id(...this.facing(edge).cell));
  }

  /** The edges that look into a cell, with the direction each lies in. */
  around(group, [r, c]) {
    return STEP.flatMap(([dr, dc], direction) => {
      const q = group.get(id(r + dr, c + dc));
      if (q === undefined) return [];
      return [{ direction, edge: q * 4 + ((direction + 6 - this.place[q][2]) % 4) }];
    });
  }

  /** Join the groups of edges a and b along that seam. False if they would collide. */
  join(a, b) {
    if (this.group[a >> 2].size < this.group[b >> 2].size) [a, b] = [b, a];
    const keep = this.group[a >> 2];
    const move = this.group[b >> 2];
    if (keep === move) return false;

    const { direction, cell } = this.facing(a);
    const spin = (direction + 2 - this.facing(b).direction + 4) % 4;
    const [r0, c0] = turn(this.place[b >> 2], spin);
    const moved = [...move.values()].map((q) => {
      const [r, c, k] = turn(this.place[q], spin);
      return [q, [r - r0 + cell[0], c - c0 + cell[1], k]];
    });
    if (moved.some(([, [r, c]]) => keep.has(id(r, c)))) return false;
    const kept = [...keep.values()].map((q) => this.place[q]);
    if (!this.fitsFrame([...kept, ...moved.map(([, p]) => p)])) return false;

    for (const [q, place] of moved) this.put(q, keep, place);
    return true;
  }

  put(piece, group, place) {
    this.place[piece] = place;
    this.group[piece] = group;
    group.set(id(place[0], place[1]), piece);
  }
}

function turn([r, c, k], times) {
  for (let i = 0; i < times; i++) [r, c, k] = [c, -r, (k + 1) % 4];
  return [r, c, k];
}

function joinRound(board, edges, limit) {
  const open = Array.from({ length: edges.count }, (_, e) => board.isOpen(e));
  const best = open.map((isOpen, a) => {
    if (!isOpen) return [];
    const own = board.group[a >> 2];
    return edges.bestTwo(a, (b) => open[b] && board.group[b >> 2] !== own);
  });

  const pairs = [];
  best.forEach((found, a) => {
    const b = found[0]?.edge;
    if (b === undefined || a > b || best[b][0]?.edge !== a) return;
    const doubt = Math.max(clarity(found), clarity(best[b]));
    if (doubt <= limit) pairs.push({ doubt, a, b });
  });
  pairs.sort((x, y) => x.doubt - y.doubt);

  let joined = 0;
  for (const { a, b } of pairs) {
    if (board.isOpen(a) && board.isOpen(b) && board.join(a, b)) joined++;
  }
  return joined;
}

function fill(board, edges) {
  const main = board.group.reduce((x, y) => (y.size > x.size ? y : x));
  const loose = new Set(board.place.keys());
  for (const q of main.values()) loose.delete(q);

  while (loose.size) {
    let most = 0;
    let spots = new Map();
    const placed = [...main.values()].map((q) => board.place[q]);
    for (const [r, c] of placed) {
      for (const [dr, dc] of STEP) {
        const cell = [r + dr, c + dc];
        if (main.has(id(...cell)) || spots.has(id(...cell))) continue;
        const around = board.around(main, cell);
        if (around.length < most || !board.fitsFrame([...placed, cell])) continue;
        if (around.length > most) spots = new Map();
        most = around.length;
        spots.set(id(...cell), { cell, around });
      }
    }
    let choice;
    for (const { cell, around } of spots.values()) {
      const best = bestPieces(edges, around, loose);
      const doubt = clarity(best);
      if (!choice || doubt < choice.doubt) choice = { doubt, cell, ...best[0] };
    }
    board.put(choice.piece, main, [...choice.cell, choice.turns]);
    loose.delete(choice.piece);
  }

  const r0 = Math.min(...board.place.map((p) => p[0]));
  const c0 = Math.min(...board.place.map((p) => p[1]));
  return board.place.map(([r, c, k]) => [r - r0, c - c0, k]);
}

/** The two best { fit, piece, turns } for a cell, given the edges around it. */
function bestPieces(edges, around, loose) {
  const options = [];
  for (const piece of loose) {
    for (let turns = 0; turns < (edges.rotated ? 4 : 1); turns++) {
      const seams = around.map(({ direction, edge }) => [
        edge,
        piece * 4 + ((direction - turns + 4) % 4),
      ]);
      const limit = mean(seams, ([a, b]) => edges.lowerLimits(a)[b]);
      options.push({ limit, piece, turns, seams });
    }
  }
  options.sort((x, y) => x.limit - y.limit);
  return cheapestTwo(options, (o) => o.limit, ({ piece, turns, seams }) => ({
    fit: mean(seams, ([a, b]) => edges.fit(a, b)),
    piece,
    turns,
  }));
}

function mean(list, value) {
  return list.reduce((sum, x) => sum + value(x), 0) / list.length;
}
