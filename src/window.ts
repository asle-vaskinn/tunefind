/** Length of one time slot. */
export const SLOT_MS = 250;
/** Number of slots kept: 120 × 0.25 s = 30 s. */
export const SLOTS = 120;
/** Pitch classes per slot (C..B). */
export const PCS = 12;

/**
 * Gliding 30 s window of pitch-class probabilities, 0.25 s per slot:
 * SLOTS × 12 numbers in 0..1, the probability that each pitch class is part
 * of the sound during that slot.
 *
 * Feed it one probability vector per analysis frame with `add`. A slot's value
 * is the mean over every frame that fell in it; silent frames (null) count as 0.
 * Time is driven by the caller's timestamps, so it is independent of frame rate,
 * and gaps (a hidden tab) are filled with empty slots.
 */
export class NoteWindow {
  /** Ring buffer, SLOTS × PCS, slot-major. */
  private ring: Float32Array;
  /** Ring index of the next slot to be committed. */
  private head = 0;
  /** Committed slots so far, capped at `slots`. */
  private filled = 0;
  private sum = new Float32Array(PCS);
  private frames = 0;
  private slotStart: number | null = null;

  constructor(
    readonly slots = SLOTS,
    readonly slotMs = SLOT_MS,
  ) {
    this.ring = new Float32Array(slots * PCS);
  }

  /** Window length in milliseconds. */
  get spanMs() {
    return this.slots * this.slotMs;
  }

  /** Number of completed slots in the window (0..slots). */
  get length() {
    return this.filled;
  }

  /** Add one frame taken at `now` (ms). `probs` has 12 values in 0..1, or null for silence. */
  add(now: number, probs: ArrayLike<number> | null) {
    this.advance(now);
    this.frames++;
    if (probs) for (let i = 0; i < PCS; i++) this.sum[i] += probs[i];
  }

  /** Commit every slot that has ended by `now`. */
  advance(now: number) {
    if (this.slotStart === null) {
      this.slotStart = now;
      return;
    }
    let n = Math.floor((now - this.slotStart) / this.slotMs);
    if (n <= 0) return;
    this.slotStart += n * this.slotMs;
    // After a long gap only the last `slots` empty slots matter.
    if (n > this.slots + 1) n = this.slots + 1;
    this.commit();
    for (let i = 1; i < n; i++) this.commit();
  }

  private commit() {
    const o = this.head * PCS;
    for (let i = 0; i < PCS; i++) {
      this.ring[o + i] = this.frames > 0 ? this.sum[i] / this.frames : 0;
      this.sum[i] = 0;
    }
    this.frames = 0;
    this.head = (this.head + 1) % this.slots;
    this.filled = Math.min(this.slots, this.filled + 1);
  }

  /** How far into the current slot `now` is, 0..1. */
  progress(now: number): number {
    if (this.slotStart === null) return 0;
    return Math.min(1, Math.max(0, (now - this.slotStart) / this.slotMs));
  }

  /** Mean of the frames so far in the slot still being filled. */
  current(): Float32Array {
    const out = new Float32Array(PCS);
    if (this.frames > 0) for (let i = 0; i < PCS; i++) out[i] = this.sum[i] / this.frames;
    return out;
  }

  /**
   * Completed slot `age` back from the newest (0 = newest), as 12 values,
   * or null if the window is not that long yet.
   */
  slot(age: number): Float32Array | null {
    if (age < 0 || age >= this.filled) return null;
    const idx = (this.head - 1 - age + this.slots * 2) % this.slots;
    return this.ring.subarray(idx * PCS, idx * PCS + PCS);
  }

  /**
   * The whole window as a flat SLOTS × 12 array, oldest slot first, newest last.
   * Slots before the window filled up are 0.
   */
  matrix(): Float32Array {
    const out = new Float32Array(this.slots * PCS);
    for (let age = 0; age < this.filled; age++) {
      out.set(this.slot(age)!, (this.slots - 1 - age) * PCS);
    }
    return out;
  }

  clear() {
    this.ring.fill(0);
    this.sum.fill(0);
    this.head = 0;
    this.filled = 0;
    this.frames = 0;
    this.slotStart = null;
  }
}
