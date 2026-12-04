import { describe, expect, it } from "vitest";
import { MIN_DB, meterFraction, rms, toDb } from "./level";

describe("rms", () => {
  it("is 0 for silence and empty input", () => {
    expect(rms(new Float32Array(128))).toBe(0);
    expect(rms([])).toBe(0);
  });
  it("is 1 for a full-scale square wave", () => {
    expect(rms([1, -1, 1, -1])).toBe(1);
  });
  it("is 1/sqrt(2) for a full-scale sine", () => {
    const n = 4800;
    const sine = Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * 10 * i) / n));
    expect(rms(sine)).toBeCloseTo(Math.SQRT1_2, 5);
  });
});

describe("toDb", () => {
  it("maps full scale to 0 dB and half to about -6 dB", () => {
    expect(toDb(1)).toBe(0);
    expect(toDb(0.5)).toBeCloseTo(-6.0206, 4);
  });
  it("maps silence to -Infinity", () => {
    expect(toDb(0)).toBe(-Infinity);
  });
});

describe("meterFraction", () => {
  it("clamps to 0..1", () => {
    expect(meterFraction(-Infinity)).toBe(0);
    expect(meterFraction(MIN_DB - 10)).toBe(0);
    expect(meterFraction(0)).toBe(1);
    expect(meterFraction(3)).toBe(1);
  });
  it("is linear in dB", () => {
    expect(meterFraction(MIN_DB / 2)).toBeCloseTo(0.5);
  });
});
