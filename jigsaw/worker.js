// Cuts and solves one puzzle off the main thread, reporting every step as it is made.
import { allChecks } from "./edges.js";
import { grade, makePuzzle } from "./simulator.js";
import { solve } from "./solver.js";

onmessage = ({ data: { photo, rows, cols, rotate, seed } }) => {
  try {
    const puzzle = makePuzzle(photo, rows, cols, { rotate, seed });
    const { size, truth } = puzzle;
    postMessage({ kind: "cut", size, truth });
    const { placement, checks } = solve(puzzle, (step) => {
      if (step.kind !== "done") postMessage(step);
    });
    const { neighbours, upright, wrong } = grade(puzzle, placement);
    postMessage({
      kind: "done",
      groups: [upright.map((place, q) => [q, ...place])],
      neighbours,
      wrong,
      checks: checks / Math.max(1, allChecks(puzzle)),
    });
  } catch (error) {
    postMessage({ kind: "error", message: error.message });
  }
};
