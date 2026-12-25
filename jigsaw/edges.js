// Do two edges fit, and which edges are worth checking?
// Edge number = piece * 4 + side.
//
// Phones close a page that takes too much memory, so what is remembered here goes in compact
// arrays of a fixed size (about 46 MB for 600 pieces), however hard the photo is.

const SEGMENTS = 4;

export class Edges {
  constructor({ pieces, size, rotated }) {
    this.count = pieces.length * 4;
    this.rotated = rotated;
    this.checks = 0; // full edge comparisons made
    this.size = size;
    this.strips = []; // outermost pixels of each side, read clockwise around the piece
    this.mates = []; // the same reversed: facing edges run in opposite directions
    for (const piece of pieces) {
      for (let side = 0; side < 4; side++) {
        const strip = readStrip(piece, size, side);
        this.strips.push(strip);
        this.mates.push(reversed(strip));
      }
    }
    this.sketches = this.strips.map((s) => sketch(s, size));
    this.mateSketches = this.mates.map((s) => sketch(s, size));
    // Fits found so far, one per pair a < b. -1 = not checked yet.
    this.known = new Float32Array((this.count * (this.count - 1)) / 2).fill(-1);
    this.limits = [];
    this.order = [];
    this.bests = new Map();
  }

  /** The fit test: mean squared colour difference along the seam. 0 = identical colours. */
  fit(a, b) {
    if (a > b) [a, b] = [b, a];
    const key = (b * (b - 1)) / 2 + a;
    if (this.known[key] < 0) {
      this.checks++;
      this.known[key] = distance(this.strips[a], this.mates[b]) / this.size;
    }
    return this.known[key];
  }

  /**
   * A cheap lower limit on fit(a, b), for every edge b.
   *
   * A sketch is the average colour of a few stretches of an edge. Averaging can only shrink
   * a difference, so sketches that differ rule a pair out without a full check.
   */
  lowerLimits(a) {
    if (!this.limits[a]) {
      const limits = new Float32Array(this.count);
      for (let b = 0; b < this.count; b++) {
        // A hair lower, so rounding can't lift it above the fit.
        limits[b] = distance(this.sketches[a], this.mateSketches[b]) * 0.999999;
      }
      this.limits[a] = limits;
    }
    return this.limits[a];
  }

  /** Every edge that could face edge a, most promising first. */
  ranked(a) {
    if (!this.order[a]) {
      const limits = this.lowerLimits(a);
      // Pieces that are not turned: a top only meets a bottom, a left only a right.
      const [start, step] = this.rotated ? [0, 1] : [(a + 2) % 4, 4];
      const all = new Uint16Array(this.count / step).map((_, i) => start + i * step);
      this.order[a] = all
        .filter((b) => b >> 2 !== a >> 2)
        .sort((x, y) => limits[x] - limits[y]);
    }
    return this.order[a];
  }

  /** The best fit edge a has with any edge at all. */
  best(a) {
    let best = this.bests.get(a);
    if (best === undefined) {
      const limits = this.lowerLimits(a);
      const found = cheapestTwo(this.ranked(a), (b) => limits[b], (b) => ({ fit: this.fit(a, b) }));
      best = found.length ? found[0].fit : Infinity;
      this.bests.set(a, best);
    }
    return best;
  }

  /** How well a seam compares to the best its two edges could have: 1 = none better, 0 = bad. */
  quality(a, b) {
    return (Math.min(this.best(a), this.best(b)) + 1) / (this.fit(a, b) + 1);
  }
}

/**
 * The two lowest results of check(), which returns { fit, ... } or null for "not possible".
 *
 * Takes candidates by rising lower limit and stops once none left can beat the second best,
 * so the answer is the same as when checking them all.
 */
export function cheapestTwo(sorted, limitOf, check) {
  let best = [];
  for (const candidate of sorted) {
    if (best.length === 2 && limitOf(candidate) >= best[1].fit) break;
    const result = check(candidate);
    if (result) best = [...best, result].sort((x, y) => x.fit - y.fit).slice(0, 2);
  }
  return best;
}

/** How many checks trying every edge against every other would take. */
export function allChecks({ pieces, rotated }) {
  return ((pieces.length * (pieces.length - 1)) / 2) * (rotated ? 16 : 4);
}

/** 0 = one obvious answer, 1 = the runner-up is just as good. */
export function clarity(best) {
  if (best.length < 2) return 0;
  return (best[0].fit + 1) / (best[1].fit + 1); // +1: differences this small mean nothing
}

function readStrip(piece, size, side) {
  const last = size - 1;
  const strip = new Uint8Array(size * 3);
  for (let i = 0; i < size; i++) {
    const [y, x] = [[0, i], [i, last], [last, last - i], [last - i, 0]][side];
    for (let c = 0; c < 3; c++) strip[i * 3 + c] = piece[(y * size + x) * 3 + c];
  }
  return strip;
}

function reversed(strip) {
  const out = new Uint8Array(strip.length);
  for (let i = 0; i < strip.length; i += 3) {
    out.set(strip.subarray(i, i + 3), strip.length - 3 - i);
  }
  return out;
}

function sketch(strip, size) {
  const n = Math.min(SEGMENTS, size);
  const out = new Float64Array(n * 3);
  for (let s = 0; s < n; s++) {
    const from = Math.floor((size * s) / n);
    const to = Math.floor((size * (s + 1)) / n);
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let i = from; i < to; i++) sum += strip[i * 3 + c];
      // Weighted by the stretch's share of the edge, so distances are lower limits on fit.
      out[s * 3 + c] = (sum / (to - from)) * Math.sqrt((to - from) / size);
    }
  }
  return out;
}

function distance(p, q) {
  let sum = 0;
  for (let i = 0; i < p.length; i++) sum += (p[i] - q[i]) ** 2;
  return sum;
}
