/** Default hold: a level must be present this long to count. */
export const SUSTAIN_MS = 200;

/** Default share of the hold a level must be present for: 0.75 → the 25th percentile. */
export const SUSTAIN_SHARE = 0.75;

/**
 * Keeps only what lasts. For each band (e.g. semitone), the output is a low
 * percentile of its level over the last `holdMs`: the level it kept for at
 * least `share` of that time. A held note stays, even if it flickers in
 * noise; a noise burst or a random noise peak, there for only part of the
 * hold, drops to whatever the band had around it. `share` 1 is a running minimum.
 */
export class Sustain {
  private frames: { t: number; v: Float32Array }[] = [];

  constructor(
    readonly bands: number,
    readonly holdMs = SUSTAIN_MS,
    readonly share = SUSTAIN_SHARE,
  ) {}

  /** Add this frame's levels (−Infinity for none); returns the sustained levels. */
  push(now: number, levels: ArrayLike<number>): Float32Array {
    this.frames.push({ t: now, v: Float32Array.from(levels) });
    // Keep the frames inside the hold, plus the one just before it, so the
    // minimum always spans at least `holdMs`.
    while (this.frames.length > 2 && now - this.frames[1].t >= this.holdMs) this.frames.shift();
    const n = this.frames.length;
    const out = new Float32Array(this.bands);
    if (this.share >= 1) {
      out.set(this.frames[0].v);
      for (let f = 1; f < n; f++) {
        const v = this.frames[f].v;
        for (let b = 0; b < this.bands; b++) if (v[b] < out[b]) out[b] = v[b];
      }
      return out;
    }
    const rank = Math.min(n - 1, Math.floor((1 - this.share) * n));
    const col = new Float32Array(n);
    for (let b = 0; b < this.bands; b++) {
      for (let f = 0; f < n; f++) col[f] = this.frames[f].v[b];
      col.sort();
      out[b] = col[rank];
    }
    return out;
  }

  /** True once frames have covered the hold, so the minimum means something. */
  get settled(): boolean {
    return this.frames.length > 1 && this.frames.at(-1)!.t - this.frames[0].t >= this.holdMs;
  }

  clear() {
    this.frames = [];
  }
}
