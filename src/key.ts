import { NOTE_NAMES } from "./pitch";

/**
 * Temperley's key profiles (from the Kostka–Payne corpus), tonic first.
 * On the e2e C minor → D major tune under pink noise they found the key in
 * 13 of 15 eight-second windows, against 8 for Krumhansl–Kessler's
 * probe-tone profiles, which confused D major with B minor and A major.
 */
const MAJOR = [0.748, 0.06, 0.488, 0.082, 0.67, 0.46, 0.096, 0.715, 0.104, 0.366, 0.057, 0.4];
const MINOR = [0.712, 0.084, 0.474, 0.618, 0.049, 0.46, 0.105, 0.747, 0.404, 0.067, 0.133, 0.33];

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
 * their profile (Krumhansl–Schmuckler key finding, Temperley's profiles), best first.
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
