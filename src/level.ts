/** Lowest level shown on the meter; anything quieter reads as empty. */
export const MIN_DB = -60;

/** Root mean square of a block of samples in [-1, 1]. */
export function rms(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

/** Amplitude (0..1) to dBFS. Silence is -Infinity. */
export function toDb(amplitude: number): number {
  return amplitude > 0 ? 20 * Math.log10(amplitude) : -Infinity;
}

/** dBFS to a 0..1 meter position, linear in dB between MIN_DB and 0. */
export function meterFraction(db: number): number {
  if (!(db > MIN_DB)) return 0;
  return Math.min(1, (db - MIN_DB) / -MIN_DB);
}
