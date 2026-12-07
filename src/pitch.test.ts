import { describe, expect, it } from "vitest";
import {
  a4FromCents,
  centsFromVector,
  hzToMidi,
  midiToName,
  levelTops,
  PC_MIDI_HI,
  PC_MIDI_LO,
  pitchClassProbability,
  pitchClassProfile,
  probabilityFromTops,
  semitoneTops,
  tuningVector,
  yin,
} from "./pitch";
import { findPeaks, magnitudeSpectrum } from "./spectrum";
import { Sustain } from "./sustain";

/** A tone with decaying harmonics (amplitude 1/h), like a plucked string. */
function tone(hz: number[], sr: number, n: number, harmonics = 6, amp = 0.2): Float32Array {
  const out = new Float32Array(n);
  for (const f of hz)
    for (let h = 1; h <= harmonics; h++)
      for (let i = 0; i < n; i++) out[i] += (amp / h) * Math.sin((2 * Math.PI * f * h * i) / sr);
  return out;
}

const cents = (a: number, b: number) => 1200 * Math.log2(a / b);
const midiHz = (m: number, a4 = 440) => a4 * Math.pow(2, (m - 69) / 12);

describe("note names", () => {
  it("maps Hz and MIDI to names", () => {
    expect(hzToMidi(440)).toBe(69);
    expect(midiToName(28)).toBe("E1");
    expect(midiToName(60)).toBe("C4");
    expect(midiToName(hzToMidi(41.2034))).toBe("E1");
  });
});

describe("yin", () => {
  const sr = 12000;
  it.each([
    ["bass low E", 41.2034],
    ["bass A", 55],
    ["A2", 110],
    ["G3", 196],
  ])("finds %s within 5 cents", (_, hz) => {
    const r = yin(tone([hz], sr, 2048), sr);
    expect(r).not.toBeNull();
    expect(Math.abs(cents(r!.hz, hz))).toBeLessThan(5);
  });

  it("returns null for silence", () => {
    expect(yin(new Float32Array(2048), sr)).toBeNull();
  });

  it("returns null for noise", () => {
    let seed = 1;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    const noise = Float32Array.from({ length: 2048 }, rand);
    expect(yin(noise, sr)).toBeNull();
  });
});

describe("spectrum", () => {
  it("finds a sine's frequency and amplitude", () => {
    const sr = 48000;
    const x = Float32Array.from({ length: 8192 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 1000 * i) / sr));
    const peaks = findPeaks(magnitudeSpectrum(x), sr, 50, 5000);
    expect(peaks).toHaveLength(1);
    expect(peaks[0].hz).toBeCloseTo(1000, 0);
    expect(peaks[0].mag).toBeCloseTo(0.5, 1);
  });
});

describe("pitchClassProfile", () => {
  const sr = 48000;
  const strongest = (pcs: Float32Array, n: number) =>
    [...pcs.keys()].sort((a, b) => pcs[b] - pcs[a]).slice(0, n).sort((a, b) => a - b);

  it("peaks on C, E and G for a C major chord with overtones", () => {
    const x = tone([midiHz(60), midiHz(64), midiHz(67)], sr, 8192);
    const pcs = pitchClassProfile(findPeaks(magnitudeSpectrum(x), sr, 38, 4000));
    expect(strongest(pcs, 3)).toEqual([0, 4, 7]);
  });

  it("peaks on A, C and E for an A minor chord with overtones", () => {
    const x = tone([midiHz(57), midiHz(60), midiHz(64)], sr, 8192);
    const pcs = pitchClassProfile(findPeaks(magnitudeSpectrum(x), sr, 38, 4000));
    expect(strongest(pcs, 3)).toEqual([0, 4, 9]);
  });
});

describe("pitchClassProbability", () => {
  const sr = 48000;
  let seed = 1;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const peaksOf = (x: Float32Array) => findPeaks(magnitudeSpectrum(x), sr, 38, 4000);

  it("is high for the notes of a chord and low for the others", () => {
    const p = pitchClassProbability(peaksOf(tone([midiHz(60), midiHz(64), midiHz(67)], sr, 8192)));
    for (const pc of [0, 4, 7]) expect(p[pc]).toBeGreaterThan(0.75);
    for (const pc of [1, 3, 5, 6, 10]) expect(p[pc]).toBeLessThan(0.1);
  });

  /** As in the app: 0.4 s of frames, 16 ms apart, through Sustain; the last frame's probabilities. */
  const sustained = (signal: (i: number) => number) => {
    const x = Float32Array.from({ length: 8192 + 24 * 768 }, (_, i) => signal(i));
    const prom = new Sustain(PC_MIDI_HI - PC_MIDI_LO + 1);
    const lvl = new Sustain(PC_MIDI_HI - PC_MIDI_LO + 1);
    let p: Float32Array = new Float32Array(12);
    for (let f = 0; f <= 24; f++) {
      const peaks = peaksOf(x.subarray(f * 768, f * 768 + 8192));
      p = probabilityFromTops(lvl.push(f * 16, levelTops(peaks)), prom.push(f * 16, semitoneTops(peaks)));
    }
    return p;
  };

  it("stays low everywhere for broadband noise", () => {
    expect(Math.max(...sustained(() => 0.05 * rand()))).toBeLessThan(0.15);
  });

  it("stays low for low-frequency rumble, like a car", () => {
    let b = 0;
    expect(Math.max(...sustained(() => (b = 0.995 * b + 0.05 * rand()) * 0.3))).toBeLessThan(0.15);
  });

  it("keeps a held chord through the sustain", () => {
    const f = [midiHz(60), midiHz(64), midiHz(67)];
    const p = sustained((i) => f.reduce((a, hz) => a + 0.1 * Math.sin((2 * Math.PI * hz * i) / sr), 0) + 0.01 * rand());
    for (const pc of [0, 4, 7]) expect(p[pc]).toBeGreaterThan(0.75);
  });

  it("still finds a note through noise", () => {
    const x = tone([midiHz(57)], sr, 8192).map((v) => v + 0.05 * rand());
    expect(pitchClassProbability(peaksOf(x))[9]).toBeGreaterThan(0.75);
  });

  it("raises the lowest note's pitch class to its clarity", () => {
    const p = pitchClassProbability([], 440, { midi: 28, clarity: 0.9 });
    expect(p[4]).toBeCloseTo(0.9);
    expect(p.reduce((a, b) => a + b)).toBeCloseTo(0.9);
  });
});

describe("tuning", () => {
  it("estimates a band tuned to A4 = 432 Hz", () => {
    const sr = 48000;
    const x = tone([midiHz(57, 432), midiHz(60, 432), midiHz(64, 432)], sr, 8192, 2);
    const v = tuningVector(findPeaks(magnitudeSpectrum(x), sr, 38, 4000));
    expect(a4FromCents(centsFromVector(v))).toBeCloseTo(432, 0);
  });
});
