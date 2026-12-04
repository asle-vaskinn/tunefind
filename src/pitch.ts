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

/**
 * Evidence for each of the 12 pitch classes, in dB. Each semitone from
 * `midiLo` to `midiHi` (whole octaves) contributes its loudest peak's level
 * in dB above the quietest peak considered; the median of the 12 is then
 * subtracted so the background that overtones spread over every class drops
 * out and the notes actually played stand out. Never negative.
 *
 * One value per semitone, not one per peak: higher semitones span more FFT
 * bins and so catch more noise peaks, which would otherwise bias noisy sound
 * towards A, B♭ and B.
 */
export function pitchClassEvidence(peaks: Peak[], a4 = 440, midiLo = PC_MIDI_LO, midiHi = PC_MIDI_HI): Float32Array {
  const pcs = new Float32Array(12);
  const top = new Float32Array(midiHi - midiLo + 1).fill(-Infinity);
  let floorDb = Infinity;
  for (const p of peaks) {
    const k = Math.round(hzToMidi(p.hz, a4)) - midiLo;
    if (k < 0 || k >= top.length) continue;
    const d = db(p.mag);
    if (d > top[k]) top[k] = d;
    if (d < floorDb) floorDb = d;
  }
  if (!Number.isFinite(floorDb)) return pcs;
  floorDb -= 6;
  for (let k = 0; k < top.length; k++) {
    if (top[k] > floorDb) pcs[(midiLo + k) % 12] += top[k] - floorDb;
  }
  const median = [...pcs].sort((a, b) => a - b).slice(5, 7).reduce((a, b) => a + b) / 2;
  for (let i = 0; i < 12; i++) pcs[i] = Math.max(0, pcs[i] - median);
  return pcs;
}

/** Strength of each of the 12 pitch classes, 0..1, scaled so the strongest is 1. */
export function pitchClassProfile(peaks: Peak[], a4 = 440): Float32Array {
  const pcs = pitchClassEvidence(peaks, a4);
  const max = Math.max(...pcs);
  if (max > 0) for (let i = 0; i < 12; i++) pcs[i] /= max;
  return pcs;
}

/**
 * How tonal a frame is, in dB: how far the loudest pitch class stands above
 * the quieter classes (lower quartile), taking the single loudest peak in each class. Broadband
 * noise puts similar peaks in every class and scores near 0; a played note
 * stands tens of dB above the rest.
 */
export function tonalContrast(peaks: Peak[], fmin = 100, fmax = 4000): number {
  const used = peaks.filter((p) => p.hz >= fmin && p.hz <= fmax);
  if (used.length === 0) return 0;
  const levels = used.map((p) => db(p.mag));
  const top = new Array<number>(12).fill(Math.min(...levels) - 6);
  used.forEach((p, i) => {
    const pc = ((Math.round(hzToMidi(p.hz)) % 12) + 12) % 12;
    top[pc] = Math.max(top[pc], levels[i]);
  });
  const sorted = [...top].sort((a, b) => a - b);
  // A chord with overtones fills half the classes, so compare with the lower quartile.
  return sorted[11] - sorted[3];
}

/** Tonal contrast (dB) that gives a confidence of 1 − 1/e ≈ 0.63. */
export const CONTRAST_SCALE_DB = 10;

/**
 * Probability, 0..1, that each pitch class is part of the sound in this frame:
 * the relative strength from `pitchClassProfile`, scaled by a confidence that
 * the frame holds notes at all, 1 − exp(−tonalContrast / scale). So noise
 * reads low everywhere instead of being stretched to 1. A heuristic, not a
 * calibrated probability. A lowest note from YIN (`low`) raises its pitch
 * class to at least its clarity.
 */
export function pitchClassProbability(
  peaks: Peak[],
  a4 = 440,
  low: { midi: number; clarity: number } | null = null,
  scaleDb = CONTRAST_SCALE_DB,
): Float32Array {
  const p = pitchClassProfile(peaks, a4);
  const confidence = 1 - Math.exp(-tonalContrast(peaks) / scaleDb);
  for (let i = 0; i < 12; i++) p[i] *= confidence;
  if (low) {
    const pc = ((Math.round(low.midi) % 12) + 12) % 12;
    p[pc] = Math.max(p[pc], low.clarity);
  }
  return p;
}

/**
 * Loudness per semitone from midiLo to midiHi (inclusive), 0..1, where
 * −70 dBFS maps to 0 and −10 dBFS to 1. For the scrolling note view.
 */
export function semitoneLevels(peaks: Peak[], a4: number, midiLo: number, midiHi: number): Float32Array {
  const rows = new Float32Array(midiHi - midiLo + 1);
  for (const p of peaks) {
    const row = Math.round(hzToMidi(p.hz, a4)) - midiLo;
    if (row < 0 || row >= rows.length) continue;
    const v = Math.min(1, Math.max(0, (db(p.mag) + 70) / 60));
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
