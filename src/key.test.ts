import { describe, expect, it } from "vitest";
import { chroma, rankKeys } from "./key";

const scale = (tonic: number, steps: number[]) => {
  const pcs = new Float32Array(12);
  for (const s of steps) pcs[(tonic + s) % 12] = 1;
  pcs[tonic] = 2;
  return pcs;
};

describe("rankKeys", () => {
  it("finds C minor from its scale", () => {
    expect(rankKeys(scale(0, [0, 2, 3, 5, 7, 8, 11]))[0].name).toBe("C minor");
  });

  it("finds G major from its scale", () => {
    expect(rankKeys(scale(7, [0, 2, 4, 5, 7, 9, 11]))[0].name).toBe("G major");
  });

  it("ranks all 24 keys", () => {
    expect(rankKeys(new Float32Array(12).fill(1))).toHaveLength(24);
  });
});

describe("chroma", () => {
  it("sums each pitch class over the slots", () => {
    const m = new Float32Array(3 * 12);
    m[0] = 1;
    m[12] = 0.5;
    m[24 + 7] = 0.25;
    const c = chroma(m);
    expect(c[0]).toBe(1.5);
    expect(c[7]).toBe(0.25);
  });
});
