// Jigsaw simulator: cut a photo into square pieces, shuffle and turn them, grade a solution.
//
// Sides are numbered clockwise: 0 top, 1 right, 2 bottom, 3 left.
// A placement is [row, col, turns], turns being clockwise quarter turns.

export const STEP = [[-1, 0], [0, 1], [1, 0], [0, -1]]; // [row, col] step out of each side

/**
 * photo: { width, height, data } with RGBA bytes, as canvas ImageData.
 * Returns { pieces, size, rows, cols, rotated, truth }. pieces[i] holds size * size RGB
 * triples. truth[i] is the correct placement of piece i, for grading only.
 */
export function makePuzzle(photo, rows, cols, { rotate = true, seed = 0 } = {}) {
  const size = Math.floor(Math.min(photo.height / rows, photo.width / cols));
  if (size < 4) throw new Error(`The photo is too small for ${rows} × ${cols} pieces.`);
  const top = Math.floor((photo.height - size * rows) / 2); // crop to whole pieces, centred
  const left = Math.floor((photo.width - size * cols) / 2);
  const random = randomizer(seed);
  const cells = shuffle([...Array(rows * cols).keys()], random);
  const pieces = [];
  const truth = [];
  for (const cell of cells) {
    const row = Math.floor(cell / cols);
    const col = cell % cols;
    const turns = rotate ? Math.floor(random() * 4) : 0;
    let piece = cut(photo, left + col * size, top + row * size, size);
    // Turned counter-clockwise here, so `turns` clockwise turns put it right.
    for (let i = 0; i < turns; i++) piece = turnLeft(piece, size);
    pieces.push(piece);
    truth.push([row, col, turns]);
  }
  return { pieces, size, rows, cols, rotated: rotate, truth };
}

/** Rows and columns giving about `count` square pieces for a photo of this shape. */
export function gridFor(photo, count) {
  const rows = Math.max(1, Math.round(Math.sqrt((count * photo.height) / photo.width)));
  return { rows, cols: Math.max(1, Math.round(count / rows)) };
}

/**
 * Shares 0..1: `neighbours` = true seams found, `position` = pieces in the right place.
 * A solver can't know which way up a turned puzzle goes, so the best of four turns counts.
 * `upright` is the placement turned that way, and `wrong` lists its false seams as [a, b].
 */
export function grade(puzzle, placement) {
  const seams = seamsOf(puzzle.truth);
  const found = seamsOf(placement);
  let hits = 0;
  for (const s of seams) if (found.has(s)) hits++;

  let position = -1;
  let upright;
  let p = placement;
  for (let turn = 0; turn < 4; turn++) {
    const r0 = Math.min(...p.map((x) => x[0]));
    const c0 = Math.min(...p.map((x) => x[1]));
    p = p.map(([r, c, k]) => [r - r0, c - c0, k]);
    const right = p.filter((place, i) => place.every((v, j) => v === puzzle.truth[i][j]));
    if (right.length / p.length > position) {
      position = right.length / p.length;
      upright = p;
    }
    p = p.map(([r, c, k]) => [c, -r, (k + 1) % 4]);
  }
  const wrong = [...found].filter((s) => !seams.has(s)).map((s) => s.split("-").map(Number));
  return { neighbours: seams.size ? hits / seams.size : 1, position, upright, wrong };
}

/** Every pair of touching edges as "a-b" (edge = piece * 4 + side, a < b). */
function seamsOf(placement) {
  const at = new Map(placement.map(([r, c, k], i) => [`${r},${c}`, [i, k]]));
  const seams = new Set();
  placement.forEach(([r, c, k], i) => {
    for (const d of [1, 2]) {
      const other = at.get(`${r + STEP[d][0]},${c + STEP[d][1]}`);
      if (!other) continue;
      const a = i * 4 + ((d - k + 4) % 4);
      const b = other[0] * 4 + ((d + 2 - other[1] + 4) % 4);
      seams.add(a < b ? `${a}-${b}` : `${b}-${a}`);
    }
  });
  return seams;
}

function cut(photo, x0, y0, size) {
  const piece = new Uint8Array(size * size * 3);
  for (let y = 0, o = 0; y < size; y++) {
    for (let x = 0; x < size; x++, o += 3) {
      const i = ((y0 + y) * photo.width + x0 + x) * 4;
      piece.set(photo.data.subarray(i, i + 3), o);
    }
  }
  return piece;
}

function turnLeft(piece, size) {
  const out = new Uint8Array(piece.length);
  for (let y = 0, o = 0; y < size; y++) {
    for (let x = 0; x < size; x++, o += 3) {
      const i = (x * size + size - 1 - y) * 3;
      out.set(piece.subarray(i, i + 3), o);
    }
  }
  return out;
}

function shuffle(list, random) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/** Repeatable random numbers 0..1 (mulberry32). */
export function randomizer(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
