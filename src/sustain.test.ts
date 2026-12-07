import { describe, expect, it } from "vitest";
import { Sustain } from "./sustain";

describe("Sustain", () => {
  const frames = (s: Sustain, from: number, to: number, levels: number[]) => {
    let out: Float32Array = new Float32Array();
    for (let t = from; t <= to; t += 16) out = s.push(t, levels);
    return out;
  };

  it("keeps a level that lasts the hold", () => {
    const s = new Sustain(2, 200, 1);
    expect([...frames(s, 0, 400, [20, 0])]).toEqual([20, 0]);
    expect(s.settled).toBe(true);
  });

  it("drops a burst shorter than the hold", () => {
    const s = new Sustain(2, 200, 1);
    frames(s, 0, 400, [0, 0]);
    const burst = frames(s, 416, 500, [30, 30]);
    expect([...burst]).toEqual([0, 0]);
  });

  it("lets a note through once it has lasted the hold, and a gap breaks it", () => {
    const s = new Sustain(1, 200, 1);
    frames(s, 0, 200, [0]);
    expect(frames(s, 216, 300, [15])[0]).toBe(0);
    expect(frames(s, 316, 500, [15])[0]).toBe(15);
    expect(s.push(516, [0])[0]).toBe(0);
  });
});

describe("Sustain with a share below 1", () => {
  it("keeps a note that flickers out for a quarter of the time, drops a burst over half of it", () => {
    const s = new Sustain(2, 200, 0.75);
    let out: Float32Array = new Float32Array();
    for (let i = 0, t = 0; t <= 600; t += 16, i++) {
      const flicker = i % 5 === 0 ? 0 : 20; // gone one frame in five
      const burst = t > 450 && t < 560 ? 30 : 0; // 110 ms
      out = s.push(t, [flicker, burst]);
      if (t > 300) expect(out[0]).toBe(20);
      expect(out[1]).toBe(0);
    }
  });
});
