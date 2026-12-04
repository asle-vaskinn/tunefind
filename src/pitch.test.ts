import { describe, expect, it } from "vitest";
import {
  a4FromCents,
  centsFromVector,
  hzToMidi,
  midiToName,
  pitchClassProbability,
  pitchClassProfile,
  tonalContrast,
  tuningVector,
  yin,
} from "./pitch";
import { findPeaks, magnitudeSpectrum } from "./spectrum";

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

  it("stays low everywhere for broadband noise", () => {
    const noise = Float32Array.from({ length: 8192 }, () => 0.05 * rand());
    expect(tonalContrast(peaksOf(noise))).toBeLessThan(5);
    expect(Math.max(...pitchClassProbability(peaksOf(noise)))).toBeLessThan(0.3);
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
