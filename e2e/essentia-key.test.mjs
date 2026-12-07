import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { essentiaKey, readWav } from "./essentia-key.mjs";
import { SR, renderTune, toWav } from "./tune.mjs";

describe("essentiaKey", () => {
  it("finds C minor in the mock C minor tune", () => {
    const { samples } = renderTune("c-minor");
    expect(essentiaKey(samples.subarray(0, 8 * SR), SR).name).toBe("C minor");
  });

  it("names the key with our spelling", () => {
    const { samples, sections } = renderTune("c-minor-to-d-major");
    const d = sections.find((s) => s.key === "D major");
    const from = Math.round((d.at + 1) * SR);
    expect(essentiaKey(samples.subarray(from, from + 8 * SR), SR).name).toBe("D major");
  });
});

describe("readWav", () => {
  it("reads back what toWav wrote", () => {
    const samples = Float32Array.from({ length: 100 }, (_, i) => Math.sin(i / 5) * 0.5);
    const path = join(mkdtempSync(join(tmpdir(), "tunefind-wav-")), "t.wav");
    writeFileSync(path, toWav(samples));
    const r = readWav(path);
    expect(r.sampleRate).toBe(SR);
    expect(r.samples).toHaveLength(100);
    expect(r.samples[10]).toBeCloseTo(samples[10], 3);
  });
});
