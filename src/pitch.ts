import type { Peak } from "./spectrum";

export const NOTE_NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];

export function hzToMidi(hz: number, a4 = 440): number {
  return 69 + 12 * Math.log2(hz / a4);
}

export function midiToName(midi: number): string {
  const m = Math.round(midi);
  return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}

export interface PitchReading {
  hz: number;
  /** 0..1, how periodic the signal is (1 − YIN dip). */
  clarity: number;
}

/**
 * YIN fundamental-frequency estimate (de Cheveigné & Kawahara, 2002).
 * Returns null when no period between fmin and fmax is clear enough.
 */
export function yin(
  x: ArrayLike<number>,
  sampleRate: number,
  fmin = 38,
  fmax = 330,
  threshold = 0.15,
): PitchReading | null {
  const tauMax = Math.min(Math.floor(sampleRate / fmin), Math.floor(x.length / 2) - 1);
  const tauMin = Math.max(2, Math.floor(sampleRate / fmax));
  const w = x.length - tauMax - 1;
  if (tauMin >= tauMax || w <= 0) return null;

  // Cumulative-mean-normalized difference function.
  const d = new Float32Array(tauMax + 2);
  d[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= tauMax + 1; tau++) {
    let s = 0;
    for (let i = 0; i < w; i++) {
      const diff = x[i] - x[i + tau];
      s += diff * diff;
    }
    running += s;
    d[tau] = running > 0 ? (s * tau) / running : 1;
  }

  let tau = -1;
  for (let t = tauMin; t <= tauMax; t++) {
    if (d[t] < threshold) {
      while (t + 1 <= tauMax && d[t + 1] < d[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) return null;

  const a = d[tau - 1];
  const b = d[tau];
  const c = d[tau + 1];
  const denom = a - 2 * b + c;
  const shift = denom > 0 ? (0.5 * (a - c)) / denom : 0;
  return { hz: sampleRate / (tau + shift), clarity: 1 - b };
}

function db(mag: number): number {
  return 20 * Math.log10(mag);
}

/** Semitone range for pitch-class evidence: whole octaves, C3 to B7 (≈ 127–4070 Hz). */
export const PC_MIDI_LO = 48;
export const PC_MIDI_HI = 107;

/** A peak must stand this far above the local noise floor to count as a note. */
export const MIN_PROMINENCE_DB = 8;

/**
 * Per semitone from `midiLo` to `midiHi`: how far its most prominent peak
 * stands above the spectrum's local noise floor, in dB beyond
 * `MIN_PROMINENCE_DB`; 0 where nothing does. Measuring against the local
 * floor, not the frame's quietest peak, keeps uneven noise such as car
 * rumble or hiss from reading as notes.
 */
export function semitoneTops(
  peaks: Peak[],
  a4 = 440,
  midiLo = PC_MIDI_LO,
  midiHi = PC_MIDI_HI,
  minProminence = MIN_PROMINENCE_DB,
): Float32Array {
  const top = new Float32Array(midiHi - midiLo + 1);
  for (const p of peaks) {
    const k = Math.round(hzToMidi(p.hz, a4)) - midiLo;
    if (k < 0 || k >= top.length) continue;
    const v = p.prom - minProminence;
    if (v > top[k]) top[k] = v;
  }
  return top;
}

/** Peaks more than this far below the frame's loudest are left out of `levelTops`. */
const LEVEL_RANGE = 0.05; // −26 dB

/**
 * Per semitone from `midiLo` to `midiHi`: its loudest peak in dB above the
 * frame's quietest peak (within 26 dB of the loudest) minus 6 dB; 0 where
 * none. A graded measure that keeps weak notes, which the key finding needs
 * when it sums over seconds, but on its own it also turns noise into notes:
 * `probabilityFromTops` uses it only for the shape across pitch classes.
 */
export function levelTops(peaks: Peak[], a4 = 440, midiLo = PC_MIDI_LO, midiHi = PC_MIDI_HI): Float32Array {
  const top = new Float32Array(midiHi - midiLo + 1);
  let max = 0;
  for (const p of peaks) if (p.mag > max) max = p.mag;
  const used: { k: number; d: number }[] = [];
  let floor = Infinity;
  for (const p of peaks) {
    if (p.mag < max * LEVEL_RANGE) continue;
    const k = Math.round(hzToMidi(p.hz, a4)) - midiLo;
    if (k < 0 || k >= top.length) continue;
    const d = db(p.mag);
    used.push({ k, d });
    if (d < floor) floor = d;
  }
  for (const { k, d } of used) top[k] = Math.max(top[k], d - floor + 6);
  return top;
}

/**
 * Evidence for each of the 12 pitch classes, in dB, from per-semitone levels
 * (`levelTops` or `semitoneTops`, possibly sustained). Each semitone
 * contributes its value; the median of the 12 is then subtracted so the
 * background that overtones spread over every class drops out and the notes
 * actually played stand out. Never negative.
 *
 * One value per semitone over whole octaves, not one per peak: higher
 * semitones span more FFT bins and so catch more noise peaks, which would
 * otherwise bias noisy sound towards A, B♭ and B.
 */
export function evidenceFromTops(top: ArrayLike<number>, midiLo = PC_MIDI_LO): Float32Array {
  const pcs = new Float32Array(12);
  for (let k = 0; k < top.length; k++) pcs[(midiLo + k) % 12] += top[k];
  const median = [...pcs].sort((a, b) => a - b).slice(5, 7).reduce((a, b) => a + b) / 2;
  for (let i = 0; i < 12; i++) pcs[i] = Math.max(0, pcs[i] - median);
  return pcs;
}

/**
 * How tonal the sound is, in dB, from per-semitone levels: how far the
 * loudest pitch class stands above the quieter classes (lower quartile),
 * taking each class's loudest semitone. Broadband noise puts similar levels
 * in every class and scores near 0; a played note stands tens of dB above.
 */
export function contrastFromTops(top: ArrayLike<number>, midiLo = PC_MIDI_LO): number {
  const best = new Array<number>(12).fill(0);
  for (let k = 0; k < top.length; k++) {
    const pc = (midiLo + k) % 12;
    if (top[k] > best[pc]) best[pc] = top[k];
  }
  const sorted = best.sort((a, b) => a - b);
  // A chord with overtones fills half the classes, so compare with the lower quartile.
  return sorted[11] - sorted[3];
}

export function pitchClassEvidence(peaks: Peak[], a4 = 440): Float32Array {
  return evidenceFromTops(levelTops(peaks, a4));
}

/** Strength of each of the 12 pitch classes, 0..1, scaled so the strongest is 1. */
export function pitchClassProfile(peaks: Peak[], a4 = 440): Float32Array {
  return normalise(pitchClassEvidence(peaks, a4));
}

function normalise(pcs: Float32Array): Float32Array {
  const max = Math.max(...pcs);
  if (max > 0) for (let i = 0; i < 12; i++) pcs[i] /= max;
  return pcs;
}

export function tonalContrast(peaks: Peak[], a4 = 440): number {
  return contrastFromTops(semitoneTops(peaks, a4));
}

/** Contrast of sustained prominence (dB) that gives a confidence of 1 − 1/e ≈ 0.63. */
export const CONTRAST_SCALE_DB = 5;

/**
 * Probability, 0..1, that each pitch class is part of the sound.
 *
 * - The shape across pitch classes comes from `levels` (`levelTops`): graded,
 *   so weak notes in heavy noise still count towards the key.
 * - The confidence that there are notes at all comes from `prominent`
 *   (`semitoneTops`, best after `Sustain`): 1 − exp(−contrast / scale), so
 *   noise, bursts and anything that doesn't last read near 0 everywhere.
 *
 * A heuristic, not a calibrated probability. A lowest note from YIN (`low`)
 * raises its pitch class to at least its clarity.
 */
export function probabilityFromTops(
  levels: ArrayLike<number>,
  prominent: ArrayLike<number>,
  low: { midi: number; clarity: number } | null = null,
  scaleDb = CONTRAST_SCALE_DB,
): Float32Array {
  const p = normalise(evidenceFromTops(levels));
  const confidence = 1 - Math.exp(-contrastFromTops(prominent) / scaleDb);
  for (let i = 0; i < 12; i++) p[i] *= confidence;
  if (low) {
    const pc = ((Math.round(low.midi) % 12) + 12) % 12;
    p[pc] = Math.max(p[pc], low.clarity);
  }
  return p;
}

/** `probabilityFromTops` for one frame's peaks, with nothing sustained. */
export function pitchClassProbability(
  peaks: Peak[],
  a4 = 440,
  low: { midi: number; clarity: number } | null = null,
  scaleDb = CONTRAST_SCALE_DB,
): Float32Array {
  return probabilityFromTops(levelTops(peaks, a4), semitoneTops(peaks, a4), low, scaleDb);
}

/**
 * Strength per semitone from midiLo to midiHi (inclusive), 0..1, for the
 * scrolling note view: how far a peak stands above the local noise floor,
 * from MIN_PROMINENCE_DB (0) to 40 dB more (1). Noise reads as empty.
 */
export function semitoneLevels(peaks: Peak[], a4: number, midiLo: number, midiHi: number): Float32Array {
  const rows = new Float32Array(midiHi - midiLo + 1);
  for (const p of peaks) {
    const row = Math.round(hzToMidi(p.hz, a4)) - midiLo;
    if (row < 0 || row >= rows.length) continue;
    const v = Math.min(1, Math.max(0, (p.prom - MIN_PROMINENCE_DB) / 40));
    if (v > rows[row]) rows[row] = v;
  }
  return rows;
}

/**
 * Weighted vector sum of each peak's offset from the A=440 semitone grid,
 * as a point on a circle (one turn = 100 cents). Sum these over time and
 * pass to `centsFromVector` to get the band's tuning.
 */
export function tuningVector(peaks: Peak[], fmin = 80, fmax = 2000): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const p of peaks) {
    if (p.hz < fmin || p.hz > fmax) continue;
    const m = hzToMidi(p.hz);
    const angle = 2 * Math.PI * (m - Math.round(m));
    const w = Math.max(0, db(p.mag) + 80);
    x += w * Math.cos(angle);
    y += w * Math.sin(angle);
  }
  return { x, y };
}

export function centsFromVector(v: { x: number; y: number }): number {
  return (Math.atan2(v.y, v.x) / (2 * Math.PI)) * 100;
}

export function a4FromCents(cents: number): number {
  return 440 * Math.pow(2, cents / 1200);
}
