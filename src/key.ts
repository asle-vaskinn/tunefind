import { NOTE_NAMES } from "./pitch";

/** Krumhansl–Kessler key profiles (probe-tone ratings), tonic first. */
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export interface KeyGuess {
  /** Pitch class of the tonic, 0 = C. */
  tonic: number;
  mode: "major" | "minor";
  /** Pearson correlation with the key's profile, −1..1. */
  score: number;
  /** e.g. "C minor". */
  name: string;
}

function pearson(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i] / n;
    mb += b[i] / n;
  }
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    sab += (a[i] - ma) * (b[i] - mb);
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
}

/** Total of each pitch class over a flat slots × 12 window. */
export function chroma(matrix: ArrayLike<number>): Float32Array {
  const out = new Float32Array(12);
  for (let i = 0; i < matrix.length; i++) out[i % 12] += matrix[i];
  return out;
}

/**
 * All 24 keys ranked by how well a 12-value pitch-class distribution matches
 * their Krumhansl–Kessler profile (Krumhansl–Schmuckler key finding), best first.
 */
export function rankKeys(pcs: ArrayLike<number>): KeyGuess[] {
  const keys: KeyGuess[] = [];
  for (const [mode, profile] of [
    ["major", MAJOR],
    ["minor", MINOR],
  ] as const) {
    for (let tonic = 0; tonic < 12; tonic++) {
      const rotated = Array.from({ length: 12 }, (_, pc) => profile[(pc - tonic + 12) % 12]);
      keys.push({ tonic, mode, score: pearson(pcs, rotated), name: `${NOTE_NAMES[tonic]} ${mode}` });
    }
  }
  return keys.sort((a, b) => b.score - a.score);
}
