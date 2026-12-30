import { expect, it } from "vitest";
import { foldFor } from "./silk";

const lines = (id: string, at = 0) => {
  const fold = foldFor(id, at, 220, 60);
  return Array.from({ length: 220 }, (_, x) => fold.shift(at * 220 + x, 20));
};

it("folds the same way every time for one question, and differently for another", () => {
  expect(lines("burst-size")).toEqual(lines("burst-size"));
  expect(lines("burst-size")).not.toEqual(lines("sign-in"));
});

it("never lets lines run into each other, however a question is named", () => {
  for (let i = 0; i < 200; i++) {
    const shifts = lines(`question-${i}`);
    expect(Math.min(...shifts.slice(1).map((s, x) => 1 + s - shifts[x]))).toBeGreaterThan(0.4);
    expect(Math.max(...shifts.map(Math.abs))).toBeGreaterThan(1);
  }
});
