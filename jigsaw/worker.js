// Runs one puzzle off the main thread, so the page stays responsive.
import { allChecks } from "./edges.js";
import { grade, makePuzzle } from "./simulator.js";
import { solve } from "./solver.js";

onmessage = ({ data: { photo, rows, cols, rotate, seed } }) => {
  try {
    const puzzle = makePuzzle(photo, rows, cols, { rotate, seed });
    const start = performance.now();
    const { placement, checks } = solve(puzzle);
    const seconds = (performance.now() - start) / 1000;
    const score = grade(puzzle, placement);
    postMessage({ ...score, checks, all: allChecks(puzzle), seconds, size: puzzle.size });
  } catch (error) {
    postMessage({ error: error.message });
  }
};
