import { describe, expect, it } from "vitest";
import { allChecks, Edges } from "./edges.js";
import { grade, makePuzzle, randomizer } from "./simulator.js";
import { solve } from "./solver.js";

/** A stand-in photo: soft random blobs of colour. */
function fakePhoto(width, height, seed = 1) {
  const random = randomizer(seed);
  const blobs = Array.from({ length: 60 }, () => ({
    x: random() * width,
    y: random() * height,
    r: 8 + random() * 40,
    c: [0, 1, 2].map(() => random() * 160 - 80),
  }));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const rgb = [128, 128, 128];
      for (const b of blobs) {
        const w = Math.exp(-((x - b.x) ** 2 + (y - b.y) ** 2) / b.r ** 2);
        for (let c = 0; c < 3; c++) rgb[c] += w * b.c[c];
      }
      data.set([...rgb, 255], i);
    }
  }
  return { width, height, data };
}

const photo = fakePhoto(240, 160);

describe("simulator", () => {
  it("grades the true placement 100 %, also when turned as a whole", () => {
    const puzzle = makePuzzle(photo, 4, 6, { seed: 3 });
    expect(grade(puzzle, puzzle.truth)).toEqual({ neighbours: 1, position: 1 });
    const turned = puzzle.truth.map(([r, c, k]) => [c, -r, (k + 1) % 4]);
    expect(grade(puzzle, turned)).toEqual({ neighbours: 1, position: 1 });
  });

  it("grades a wrong placement low", () => {
    const puzzle = makePuzzle(photo, 4, 6, { seed: 3 });
    const wrong = puzzle.truth.map((_, i) => [Math.floor(i / 6), i % 6, 0]);
    expect(grade(puzzle, wrong).neighbours).toBeLessThan(0.3);
  });

  it("repeats with the same seed and shuffles differently with another", () => {
    const truth = (seed) => makePuzzle(photo, 4, 6, { seed }).truth;
    expect(truth(5)).toEqual(truth(5));
    expect(truth(5)).not.toEqual(truth(6));
  });
});

describe("edges", () => {
  it.each([true, false])("finds the same best two as checking everything (rotate %s)", (rotate) => {
    const puzzle = makePuzzle(photo, 5, 7, { rotate, seed: 2 });
    const smart = new Edges(puzzle);
    const full = new Edges(puzzle);
    for (let a = 0; a < smart.count; a++) {
      const other = (b) => b >> 2 !== a >> 2;
      const all = [];
      for (let b = 0; b < full.count; b++) {
        if (other(b) && (rotate || b % 4 === (a + 2) % 4)) all.push(full.fit(a, b));
      }
      all.sort((x, y) => x - y);
      expect(smart.bestTwo(a, other).map((x) => x.fit)).toEqual(all.slice(0, 2));
    }
    expect(full.checks).toBe(allChecks(puzzle));
    expect(smart.checks).toBeLessThan(full.checks / 2);
  });
});

describe("solver", () => {
  it.each([true, false])("solves a puzzle with few checks (rotate %s)", (rotate) => {
    const puzzle = makePuzzle(photo, 6, 9, { rotate, seed: 4 });
    const { placement, checks } = solve(puzzle);
    expect(grade(puzzle, placement)).toEqual({ neighbours: 1, position: 1 });
    expect(checks).toBeLessThan(allChecks(puzzle) / 2);
  });

  it.each([[1, 1], [1, 5], [2, 2]])("handles %i × %i", (rows, cols) => {
    const puzzle = makePuzzle(photo, rows, cols, { seed: 1 });
    expect(grade(puzzle, solve(puzzle).placement).neighbours).toBe(1);
  });

  it("still fills the frame when every piece looks the same", () => {
    const blank = { width: 60, height: 40, data: new Uint8ClampedArray(60 * 40 * 4) };
    const { placement } = solve(makePuzzle(blank, 4, 6, { seed: 1 }));
    expect(new Set(placement.map(([r, c]) => `${r},${c}`)).size).toBe(24);
  });
});
