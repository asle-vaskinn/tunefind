import { NOTE_NAMES } from "./pitch";

/** Scale types as semitone steps from the tonic, with a short name for narrow headers. */
export const SCALE_TYPES: { name: string; short: string; steps: number[] }[] = [
  { name: "major", short: "major", steps: [0, 2, 4, 5, 7, 9, 11] },
  { name: "minor", short: "minor", steps: [0, 2, 3, 5, 7, 8, 10] },
  { name: "harmonic minor", short: "harm. min", steps: [0, 2, 3, 5, 7, 8, 11] },
  { name: "melodic minor", short: "mel. min", steps: [0, 2, 3, 5, 7, 9, 11] },
  { name: "dorian", short: "dorian", steps: [0, 2, 3, 5, 7, 9, 10] },
  { name: "phrygian", short: "phryg.", steps: [0, 1, 3, 5, 7, 8, 10] },
  { name: "lydian", short: "lydian", steps: [0, 2, 4, 6, 7, 9, 11] },
  { name: "mixolydian", short: "mixolyd.", steps: [0, 2, 4, 5, 7, 9, 10] },
  { name: "major pentatonic", short: "pent.", steps: [0, 2, 4, 7, 9] },
  { name: "minor pentatonic", short: "min. pent", steps: [0, 3, 5, 7, 10] },
  { name: "blues", short: "blues", steps: [0, 3, 5, 6, 7, 10] },
];

export interface ScaleFit {
  tonic: number;
  type: string;
  /** In-scale pitch classes, 0 = C. */
  pcs: Set<number>;
  /** Up to MAX_SCORE, higher fits better. */
  score: number;
  /** e.g. "D dorian". */
  name: string;
}

/** A scale note counts as missing below this share of the loudest pitch class. */
const MISSING_SHARE = 0.15;
const MISSING_PENALTY = 0.5;
/**
 * Modes of the same notes (C minor, E♭ major, F dorian …) cover the same pitch
 * classes; a loud tonic and fifth decide between them.
 */
const TONIC_BONUS = 0.15;
const FIFTH_BONUS = 0.05;
/** The best possible score, for showing it as a percentage. */
export const MAX_SCORE = 1 + TONIC_BONUS + FIFTH_BONUS;

/**
 * Every scale type on every tonic, scored against 12 pitch-class totals and
 * ranked best first: the share of what was heard that is inside the scale,
 * less a penalty for scale notes that were barely heard, plus a small bonus
 * for a strong tonic and fifth. Empty when nothing was heard.
 */
export function rankScales(chroma: ArrayLike<number>): ScaleFit[] {
  let total = 0;
  let max = 0;
  for (let i = 0; i < 12; i++) {
    total += chroma[i];
    max = Math.max(max, chroma[i]);
  }
  if (total <= 0) return [];
  const fits: ScaleFit[] = [];
  for (const { name, steps } of SCALE_TYPES) {
    for (let tonic = 0; tonic < 12; tonic++) {
      const pcs = new Set(steps.map((s) => (tonic + s) % 12));
      let inside = 0;
      let missing = 0;
      for (const pc of pcs) {
        inside += chroma[pc];
        if (chroma[pc] < MISSING_SHARE * max) missing++;
      }
      const fifth = (tonic + 7) % 12;
      const score =
        inside / total -
        (MISSING_PENALTY * missing) / pcs.size +
        (TONIC_BONUS * chroma[tonic]) / max +
        (pcs.has(fifth) ? (FIFTH_BONUS * chroma[fifth]) / max : 0);
      fits.push({ tonic, type: name, pcs, score, name: `${NOTE_NAMES[tonic]} ${name}` });
    }
  }
  return fits.sort((a, b) => b.score - a.score);
}
