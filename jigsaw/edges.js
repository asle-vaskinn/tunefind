// Do two edges fit, and which edges are worth checking?
// Edge number = piece * 4 + side.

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
    this.known = new Map();
    this.limits = new Map();
  }

  /** The fit test: mean squared colour difference along the seam. 0 = identical colours. */
  fit(a, b) {
    if (a > b) [a, b] = [b, a];
    const key = a * this.count + b;
    let value = this.known.get(key);
    if (value === undefined) {
      this.checks++;
      value = distance(this.strips[a], this.mates[b]) / this.size;
      this.known.set(key, value);
    }
    return value;
  }

  /**
   * A cheap lower limit on fit(a, b), for every edge b.
   *
   * A sketch is the average colour of a few stretches of an edge. Averaging can only shrink
   * a difference, so sketches that differ rule a pair out without a full check.
   */
  lowerLimits(a) {
    let limits = this.limits.get(a);
    if (!limits) {
      limits = Float64Array.from(this.mateSketches, (m) => distance(this.sketches[a], m));
      this.limits.set(a, limits);
    }
    return limits;
  }

  /**
   * The two best fits for edge a, as [{ fit, edge }], among edges where allowed(b).
   *
   * Checks the most promising edges first and stops once no edge left can beat the second
   * best, so the answer is the same as when checking them all.
   */
  bestTwo(a, allowed) {
    const limits = this.lowerLimits(a);
    const candidates = [];
    // Pieces that are not turned: a top only meets a bottom, a left only a right.
    const start = this.rotated ? 0 : (a + 2) % 4;
    for (let b = start; b < this.count; b += this.rotated ? 1 : 4) {
      if (allowed(b)) candidates.push(b);
    }
    candidates.sort((x, y) => limits[x] - limits[y]);
    return cheapestTwo(candidates, (b) => limits[b], (b) => ({ fit: this.fit(a, b), edge: b }));
  }
}

/** The two lowest results of check(), skipping what limitOf() proves can't be among them. */
export function cheapestTwo(sorted, limitOf, check) {
  let best = [];
  for (const candidate of sorted) {
    if (best.length === 2 && limitOf(candidate) >= best[1].fit) break;
    best = [...best, check(candidate)].sort((x, y) => x.fit - y.fit).slice(0, 2);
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
  const strip = new Float64Array(size * 3);
  for (let i = 0; i < size; i++) {
    const [y, x] = [[0, i], [i, last], [last, last - i], [last - i, 0]][side];
    for (let c = 0; c < 3; c++) strip[i * 3 + c] = piece[(y * size + x) * 3 + c];
  }
  return strip;
}

function reversed(strip) {
  const out = new Float64Array(strip.length);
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
