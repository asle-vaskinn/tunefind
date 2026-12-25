// Assemble a puzzle from its pieces alone.
//
// Loop: fix the joins we are most certain about, then look again. Every fixed join
// restricts what can follow:
//   - a gap with several known neighbours must be matched by a piece that suits them all;
//   - joined pieces move as one, so a match is out if any of them would collide or stick
//     out of the frame;
//   - edges that end up on the border of the frame need no match, and are no candidates.
// With fewer candidates left, matches that were in doubt become clear.
//
// When nothing more can be joined, the largest group takes in what is left piece by piece.
// Then the whole is reviewed: parts confirmed from several sides stay fixed, the rest is
// released, and the loop starts over, for as long as the seams as a whole get better.
//
// Last, the worst fitting pieces of the best result try each other's places. Doing that
// inside the loop makes results worse: it hides what the review should release.

import { cheapestTwo, clarity, Edges } from "./edges.js";
import { STEP } from "./simulator.js";

// Doubt = best fit / runner-up. Joins below CERTAIN are fixed at once. If there are none,
// only those within MARGIN of the clearest one are, before looking again.
const CERTAIN = 0.3;
const MARGIN = 0.02;
// A seam is good if neither edge has a fit elsewhere below this share of the seam's.
const GOOD = 0.5;
const MAX_REVIEWS = 5;
// How many of the worst fitting pieces try to swap places.
const MAX_SWAPPERS = 60;

/**
 * Returns { placement, checks, reviews }: placement[i] = [row, col, turns].
 *
 * onStep, if given, is told every change as { kind, seam, groups }. kind is "join", "fill",
 * "swap", "release", "best" (back to the best result so far) or "done", and groups the
 * pieces that moved, as lists of [piece, row, col, turns]. seam is the pair of edges matched by a join, fill or swap: the
 * pieces go with the piece of seam[0]. In the other kinds each list is a group of its own.
 */
export function solve(puzzle, onStep = () => {}) {
  const edges = new Edges(puzzle);
  const board = new Board(puzzle, onStep);
  const matcher = new Matcher(board, edges);
  let best = { cost: Infinity };
  let reviews = 0;
  for (;;) {
    matcher.found.clear();
    while (fixClearest(board, matcher));
    fill(board, edges);
    const cost = board.seams().reduce((sum, [a, b]) => sum + edges.fit(a, b), 0);
    if (cost >= best.cost) break;
    const [top, left] = board.group[0].box;
    best = { cost, placement: board.place.map(([r, c, k]) => [r - top, c - left, k]) };
    if (cost === 0 || reviews === MAX_REVIEWS) break;
    if (!board.regroup(confirmed(board, edges))) break;
    reviews++;
  }
  board.arrange(best.placement);
  swap(board, edges);
  const placement = board.place;
  onStep({ kind: "done", groups: [placement.map((place, q) => [q, ...place])] });
  return { placement, checks: edges.checks, reviews };
}

/**
 * The parts confirmed from several sides, as lists of pieces: squares of 2 x 2 pieces with
 * four good seams, and whatever such squares share pieces with. The rest are single pieces.
 */
function confirmed(board, edges) {
  const part = board.place.map((_, i) => [i]); // piece -> the part it is in
  for (const corner of board.place.keys()) {
    const square = [corner];
    for (const direction of [1, 2, 3, 0]) {
      const a = board.edgeTowards(square.at(-1), direction);
      const b = board.edgeFacing(a);
      if (b === undefined || edges.quality(a, b) < GOOD) break;
      square.push(b >> 2);
    }
    if (square.length < 5) continue;
    for (const q of square) {
      if (part[q] === part[corner]) continue;
      const merged = [...part[corner], ...part[q]];
      for (const p of merged) part[p] = merged;
    }
  }
  return [...new Set(part)];
}

/** Fix the clearest joins. False if there are none left. */
function fixClearest(board, matcher) {
  const joins = matcher.joins().sort((x, y) => x.doubt - y.doubt);
  if (!joins.length) return false;
  const limit = Math.max(CERTAIN, joins[0].doubt + MARGIN);
  for (const { doubt, gap, edge } of joins) {
    if (doubt > limit) break;
    // An earlier join in this round may have changed the surroundings. Then wait a round.
    const [a] = gap.edges;
    if (!board.isOpen(a) || board.gapAt(a).key !== gap.key || !board.isOpen(edge)) continue;
    // The smaller group moves to the larger.
    const seam = board.sizeAt(edge) > board.sizeAt(a) ? [edge, a] : [a, edge];
    const moved = board.plan(...seam);
    if (moved) board.join("join", seam, moved);
  }
  return true;
}

/** Finds which piece goes in each gap, under the restrictions of what is fixed so far. */
class Matcher {
  constructor(board, edges) {
    this.board = board;
    this.edges = edges;
    this.scratch = new Float64Array(edges.count);
    this.found = new Map(); // gap key -> its two best matches
  }

  /** Every join worth considering, as { doubt, gap, edge }: edge faces gap.edges[0]. */
  joins() {
    const { board, edges } = this;
    this.open = Array.from({ length: edges.count }, (_, e) => board.isOpen(e));
    const gaps = this.open.map((open, e) => (open ? board.gapAt(e) : null));
    const joins = [];
    gaps.forEach((gap, a) => {
      if (!gap || gap.edges[0] !== a) return; // a gap is seen from each edge around it
      const best = this.match(gap);
      if (!best.length) return;
      const { edge } = best[0];
      const seams = gap.edges.length;
      let doubt = clarity(best) ** seams; // each further seam that agrees adds certainty
      if (seams === 1) {
        // One seam alone is weak evidence: the other side must agree.
        const other = gaps[edge];
        const back = this.match(other);
        if (!back.length) return;
        if (partner(back[0].edge, other, other.edges.indexOf(edge)) !== a) return;
        doubt = Math.max(doubt, clarity(back));
      }
      joins.push({ doubt, gap, edge });
    });
    return joins;
  }

  /**
   * The two best matches for a gap, as [{ fit, edge }].
   *
   * Fixing joins only ever removes candidates (a review empties `found`). So an earlier answer still holds for as long
   * as the gap has the same neighbours and both matches are still possible.
   */
  match(gap) {
    const known = this.found.get(gap.key);
    if (known?.every(({ edge }) => this.possible(gap, edge))) return known;
    const best = this.search(gap);
    this.found.set(gap.key, best);
    return best;
  }

  possible(gap, edge) {
    return this.open[edge] && this.board.plan(gap.edges[0], edge) !== null;
  }

  search(gap) {
    const { edges } = this;
    const [first] = gap.edges;
    const over = (value) => (b) => mean(gap.edges, (a, i) => value(a, partner(b, gap, i)));
    let candidates = edges.ranked(first);
    let limitOf = (b) => edges.lowerLimits(first)[b];
    if (gap.edges.length > 1) {
      const limits = this.scratch;
      const limit = over((a, b) => edges.lowerLimits(a)[b]);
      candidates = candidates.filter((b) => this.open[b]);
      for (const b of candidates) limits[b] = limit(b);
      limitOf = (b) => limits[b];
      candidates.sort((x, y) => limits[x] - limits[y]);
    }
    const fit = over((a, b) => edges.fit(a, b));
    return cheapestTwo(candidates, limitOf, (b) =>
      this.possible(gap, b) ? { fit: fit(b), edge: b } : null,
    );
  }
}

/** The edge facing gap.edges[i], when a piece is put in the gap with edge b facing the first. */
function partner(b, gap, i) {
  return (b & ~3) + ((b + gap.directions[i] - gap.directions[0] + 4) % 4);
}

const id = (r, c) => (r + 5000) * 10000 + c + 5000;

/** Groups of joined pieces, each with its own coordinates. */
class Board {
  constructor({ pieces, rows, cols, rotated }, onStep) {
    this.onStep = onStep;
    this.place = pieces.map(() => [0, 0, 0]);
    // piece -> its group: cells (id -> piece) and box (top, left, bottom, right)
    this.group = pieces.map((_, i) => ({ cells: new Map([[id(0, 0), i]]), box: [0, 0, 0, 0] }));
    this.shapes = rotated ? [[rows, cols], [cols, rows]] : [[rows, cols]];
  }

  fitsFrame([top, left, bottom, right]) {
    return this.shapes.some(([h, w]) => bottom - top < h && right - left < w);
  }

  sizeAt(edge) {
    return this.group[edge >> 2].cells.size;
  }

  /** Which way an edge points on the board, and the cell it looks into. */
  facing(edge) {
    const [r, c, k] = this.place[edge >> 2];
    const direction = (edge + k) % 4;
    return { direction, cell: [r + STEP[direction][0], c + STEP[direction][1]] };
  }

  /** Whether a piece can still come next to this edge. */
  isOpen(edge) {
    const { cells, box } = this.group[edge >> 2];
    const { cell } = this.facing(edge);
    return !cells.has(id(...cell)) && this.fitsFrame(grow(box, cell));
  }

  /** The empty cell an edge looks into: the edges around it, and the direction each lies in. */
  gapAt(edge) {
    return this.gap(this.group[edge >> 2], this.facing(edge).cell);
  }

  gap(group, cell) {
    const around = [];
    STEP.forEach(([dr, dc], direction) => {
      const q = group.cells.get(id(cell[0] + dr, cell[1] + dc));
      if (q === undefined) return;
      around.push({ direction, edge: this.edgeTowards(q, (direction + 2) % 4) });
    });
    around.sort((x, y) => x.edge - y.edge);
    const edges = around.map((x) => x.edge);
    return { cell, edges, directions: around.map((x) => x.direction), key: edges.join() };
  }

  /** Where the group of edge b goes if b is put against a, or null if that is impossible. */
  plan(a, b) {
    const keep = this.group[a >> 2];
    const move = this.group[b >> 2];
    if (keep === move) return null;
    const { direction, cell } = this.facing(a);
    const spin = (direction + 6 - this.facing(b).direction) % 4;
    const [r0, c0] = turn(this.place[b >> 2], spin);
    const moved = [];
    let { box } = keep;
    for (const q of move.cells.values()) {
      const [r, c, k] = turn(this.place[q], spin);
      const place = [r - r0 + cell[0], c - c0 + cell[1], k];
      if (keep.cells.has(id(place[0], place[1]))) return null;
      box = grow(box, place);
      moved.push([q, place]);
    }
    return this.fitsFrame(box) ? moved : null;
  }

  /** Lay all pieces as one group, as given. */
  arrange(placement) {
    const group = { cells: new Map(), box: [0, 0, 0, 0] };
    placement.forEach((place, q) => this.put(q, group, place));
    this.onStep({ kind: "best", groups: [placement.map((place, q) => [q, ...place])] });
  }

  /** The edge of a piece that points in a direction. */
  edgeTowards(piece, direction) {
    return piece * 4 + ((direction - this.place[piece][2] + 4) % 4);
  }

  /** The edge on the other side of a seam, if there is a piece. */
  edgeFacing(edge) {
    const { direction, cell } = this.facing(edge);
    const q = this.group[edge >> 2].cells.get(id(...cell));
    return q === undefined ? undefined : this.edgeTowards(q, (direction + 2) % 4);
  }

  /** The seams around one piece, as pairs of edges, its own first. */
  seamsOf(piece) {
    const seams = [];
    for (let a = piece * 4; a < piece * 4 + 4; a++) {
      const b = this.edgeFacing(a);
      if (b !== undefined) seams.push([a, b]);
    }
    return seams;
  }

  /** Every seam on the board, as pairs of edges. */
  seams() {
    const seams = [];
    for (let a = 0; a < this.place.length * 4; a++) {
      const b = this.edgeFacing(a);
      if (b > a) seams.push([a, b]);
    }
    return seams;
  }

  /** Carry out a plan: put pieces next to edge seam[0]. */
  join(kind, seam, moved) {
    const group = this.group[seam[0] >> 2];
    for (const [q, place] of moved) this.put(q, group, place);
    this.onStep({ kind, seam, groups: [moved.map(([q, place]) => [q, ...place])] });
  }

  /** Split everything into the given parts, where they are. False if that changes nothing. */
  regroup(parts) {
    if (parts.length === 1) return false;
    for (const part of parts) {
      const [r, c] = this.place[part[0]];
      const group = { cells: new Map(), box: [r, c, r, c] };
      for (const q of part) this.put(q, group, this.place[q]);
    }
    this.onStep({
      kind: "release",
      groups: parts.map((part) => part.map((q) => [q, ...this.place[q]])),
    });
    return true;
  }

  put(piece, group, place) {
    this.place[piece] = place;
    this.group[piece] = group;
    group.cells.set(id(place[0], place[1]), piece);
    group.box = grow(group.box, place);
  }
}

function grow([top, left, bottom, right], [r, c]) {
  return [Math.min(top, r), Math.min(left, c), Math.max(bottom, r), Math.max(right, c)];
}

function turn([r, c, k], times) {
  for (let i = 0; i < times; i++) [r, c, k] = [c, -r, (k + 1) % 4];
  return [r, c, k];
}

/** Break up all but the largest group, and put those pieces where most neighbours are. */
function fill(board, edges) {
  const main = board.group.reduce((x, y) => (y.cells.size > x.cells.size ? y : x));
  const parts = [[...main.cells.values()]];
  for (const [q, group] of board.group.entries()) if (group !== main) parts.push([q]);
  board.regroup(parts);
  const loose = new Set(parts.slice(1).flat());

  while (loose.size) {
    const main = board.group[parts[0][0]];
    let most = 0;
    let gaps = new Map();
    for (const q of main.cells.values()) {
      for (let side = 0; side < 4; side++) {
        if (!board.isOpen(q * 4 + side)) continue;
        const gap = board.gapAt(q * 4 + side);
        if (gap.edges.length < most) continue;
        if (gap.edges.length > most) gaps = new Map();
        most = gap.edges.length;
        gaps.set(gap.key, gap);
      }
    }
    let choice;
    for (const gap of gaps.values()) {
      const best = bestPieces(edges, gap, loose);
      const doubt = clarity(best);
      if (!choice || doubt < choice.doubt) choice = { doubt, gap, ...best[0] };
    }
    const { gap, piece, turns } = choice;
    const edge = piece * 4 + ((gap.directions[0] - turns + 4) % 4);
    board.join("fill", [gap.edges[0], edge], [[piece, [...gap.cell, turns]]]);
    loose.delete(piece);
  }
}

/**
 * Let the worst fitting pieces swap places or turn on the spot, best improvement first, for
 * as long as the seams as a whole get better. Expects all pieces in one group.
 */
function swap(board, edges) {
  const doubt = (q) => {
    const seams = board.seamsOf(q);
    return mean(seams, ([a, b]) => 1 - edges.quality(a, b));
  };
  const pieces = [...board.place.keys()].filter((q) => board.seamsOf(q).length);
  const worst = pieces
    .map((q) => ({ q, doubt: doubt(q) }))
    .filter((x) => x.doubt > 0)
    .sort((x, y) => y.doubt - x.doubt)
    .slice(0, MAX_SWAPPERS)
    .map((x) => x.q);
  const turns = edges.rotated ? [0, 1, 2, 3] : [0];

  // Fit of piece p if it lay in q's place, for its best turn.
  const tryIn = (p, q) => {
    const [r, c] = board.place[q];
    const { edges: around, directions } = board.gap(board.group[q], [r, c]);
    let best = { cost: Infinity };
    for (const k of turns) {
      let cost = 0;
      around.forEach((a, i) => {
        // Next to itself: p leaves that place, so q's own edge is what it would meet.
        if (a >> 2 !== p) cost += edges.fit(a, p * 4 + ((directions[i] - k + 4) % 4));
      });
      if (cost < best.cost) best = { cost, place: [r, c, k] };
    }
    return best;
  };
  const costNow = (...qs) => {
    const seams = new Map(qs.flatMap((q) => board.seamsOf(q)).map((s) => [Math.min(...s), s]));
    let cost = 0;
    for (const [a, b] of seams.values()) cost += edges.fit(a, b);
    return cost;
  };
  const move = (moves) => moves.forEach(([q, place]) => board.put(q, board.group[q], place));

  for (let i = 0; i < worst.length * 2; i++) {
    let best = { gain: 1e-3 }; // more than rounding
    for (const [i, p] of worst.entries()) {
      for (const q of worst.slice(i)) {
        const moves = [[p, tryIn(p, q).place]];
        if (q !== p) moves.push([q, tryIn(q, p).place]);
        // Measured in place, as the two may be neighbours.
        const before = moves.map(([x]) => [x, board.place[x]]);
        const cost = costNow(p, q);
        move(moves);
        const gain = cost - costNow(p, q);
        move(before);
        if (gain > best.gain) best = { gain, moves };
      }
    }
    if (!best.moves) return;
    move(best.moves);
    const [seam] = board.seamsOf(best.moves[0][0]);
    board.onStep({
      kind: "swap",
      seam,
      groups: [best.moves.map(([q, place]) => [q, ...place])],
    });
  }
}

/** The two best { fit, piece, turns } for a gap. */
function bestPieces(edges, gap, loose) {
  const options = [];
  for (const piece of loose) {
    for (let turns = 0; turns < (edges.rotated ? 4 : 1); turns++) {
      const facing = (i) => piece * 4 + ((gap.directions[i] - turns + 4) % 4);
      const limit = mean(gap.edges, (a, i) => edges.lowerLimits(a)[facing(i)]);
      options.push({ limit, piece, turns, facing });
    }
  }
  options.sort((x, y) => x.limit - y.limit);
  return cheapestTwo(options, (o) => o.limit, ({ piece, turns, facing }) => ({
    fit: mean(gap.edges, (a, i) => edges.fit(a, facing(i))),
    piece,
    turns,
  }));
}

function mean(list, value) {
  let sum = 0;
  for (let i = 0; i < list.length; i++) sum += value(list[i], i);
  return sum / list.length;
}
