import { describe, expect, it } from "vitest";
import { allChecks, cheapestTwo, Edges } from "./edges.js";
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
    expect(grade(puzzle, puzzle.truth)).toMatchObject({ neighbours: 1, position: 1, wrong: [] });
    const turned = puzzle.truth.map(([r, c, k]) => [c, -r, (k + 1) % 4]);
    expect(grade(puzzle, turned)).toMatchObject({ neighbours: 1, position: 1, wrong: [] });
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
      const all = [];
      for (let b = 0; b < full.count; b++) {
        if (b >> 2 !== a >> 2 && (rotate || b % 4 === (a + 2) % 4)) all.push(full.fit(a, b));
      }
      all.sort((x, y) => x - y);
      const limits = smart.lowerLimits(a);
      const best = cheapestTwo(smart.ranked(a), (b) => limits[b], (b) => ({ fit: smart.fit(a, b) }));
      expect(best.map((x) => x.fit)).toEqual(all.slice(0, 2));
    }
    expect(full.checks).toBe(allChecks(puzzle));
    expect(smart.checks).toBeLessThan(full.checks / 2);
  });
});

describe("solver", () => {
  it.each([true, false])("solves a puzzle with few checks (rotate %s)", (rotate) => {
    const puzzle = makePuzzle(photo, 6, 9, { rotate, seed: 4 });
    const { placement, checks } = solve(puzzle);
    expect(grade(puzzle, placement)).toMatchObject({ neighbours: 1, position: 1, wrong: [] });
    expect(checks).toBeLessThan(allChecks(puzzle) / 2);
  });

  it("ends with no better place for any two pieces to swap", () => {
    const flat = fakePhoto(480, 320, 7); // nearly plain, with a little noise
    const random = randomizer(9);
    flat.data.forEach((v, i) => {
      if (i % 4 < 3) flat.data[i] = 180 + (v - 128) * 0.12 + random() * 6;
    });
    const puzzle = makePuzzle(flat, 8, 12, { seed: 4 });
    const edges = new Edges(puzzle);
    const at = (place) => new Map(place.map(([r, c, k], q) => [r * 100 + c, [q, k]]));
    const cost = (place) => {
      const cells = at(place);
      let sum = 0;
      place.forEach(([r, c, k], q) => {
        for (const [d, cell] of [[1, r * 100 + c + 1], [2, r * 100 + 100 + c]]) {
          const other = cells.get(cell);
          if (!other) continue;
          sum += edges.fit(q * 4 + ((d - k + 4) % 4), other[0] * 4 + ((d + 6 - other[1]) % 4));
        }
      });
      return sum;
    };
    const kinds = new Set();
    const { placement } = solve(puzzle, (s) => kinds.add(s.kind));
    expect(kinds).toContain("swap");
    const now = cost(placement);
    for (let p = 0; p < placement.length; p++) {
      for (let q = p + 1; q < placement.length; q++) {
        const swapped = [...placement];
        [swapped[p], swapped[q]] = [placement[q], placement[p]];
        expect(cost(swapped)).toBeGreaterThan(now - 0.01);
      }
    }
  });

  it("reports steps that lead to the answer, and moves nothing it does not report", () => {
    const puzzle = makePuzzle(photo, 6, 9, { seed: 4 });
    const place = puzzle.pieces.map(() => [0, 0, 0]);
    const groupOf = puzzle.pieces.map((_, i) => i);
    let next = place.length;
    const kinds = [];
    const { placement } = solve(puzzle, ({ kind, seam, groups }) => {
      kinds.push(kind);
      for (const group of groups) {
        const target = seam ? groupOf[seam[0] >> 2] : next++;
        for (const [q, ...to] of group) {
          place[q] = to;
          groupOf[q] = target;
        }
      }
      const cells = place.map(([r, c], i) => `${groupOf[i]}:${r},${c}`);
      expect(new Set(cells).size).toBe(place.length); // never two pieces in one spot
    });
    expect(kinds[0]).toBe("join");
    expect(kinds.at(-1)).toBe("done");
    expect(place).toEqual(placement);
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
