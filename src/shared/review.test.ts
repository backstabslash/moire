import { describe, expect, it } from "vitest";
import { askedOf, parseAnswers, parseReview, toBlock, unmentioned } from "./review";

const H = "a".repeat(40);
const END = "b".repeat(40);
const base = { format: 1, head: H, start: H, end: END, brief: { delivered: "Done" } };
const read = (extra: object) => {
  const parsed = parseReview(JSON.stringify({ ...base, ...extra }), "one");
  if ("error" in parsed) throw new Error(parsed.error);
  return parsed;
};
const point = { id: "p", ask: "Which?", situation: "It is so.", now: "It stays", options: [{ do: "Change it" }], pick: 1 };

describe("reading a review", () => {
  it.each([
    ["[]", "one object"],
    [JSON.stringify({ ...base, format: 2 }), "format is 2"],
    [JSON.stringify({ ...base, start: "HEAD", end: "x" }), "start and end should be a full git hash"],
    [JSON.stringify({ ...base, brief: {} }), "no delivered line"],
    [JSON.stringify({ ...base, end: H }), "covers no changes"],
    [JSON.stringify({ ...base, head: "4e62e6b" }), "full hash of the commit"],
    [JSON.stringify({ ...base, head: undefined }), "full hash of the commit"],
  ])("refuses %s", (text, why) => {
    expect(parseReview(text, "one")).toEqual({ error: expect.stringContaining(why) as string });
  });

  it("needs no head in a repo that had no commits", () => {
    expect(read({ head: undefined, start: "4b825dc642cb6eb9a060e54bf8d69288fbee4904" }).review.head).toBeUndefined();
  });

  it("always offers keeping things as they are, as option 0", () => {
    const [p] = read({ points: [point] }).review.points;
    expect(p.options).toEqual([
      { do: "Keep it as it is", cost: "It stays" },
      { do: "Change it", cost: undefined },
    ]);
    expect(p.pick).toBe(1);
  });

  it("drops a second question with the same id, and a pick that isn't there", () => {
    const { review, problems } = read({ points: [{ ...point, pick: 7 }, point] });
    expect(review.points).toHaveLength(1);
    expect(review.points[0].pick).toBeNull();
    expect(problems).toHaveLength(2);
  });

  it("says so when a list has the wrong shape, instead of losing it", () => {
    const { review, problems } = read({ points: { p: point }, fix: [{ bug: "deletes rows" }], updates: "Fixed it", brief: { delivered: "x", rest: [] } });
    expect(problems).toEqual(["rest should be beside brief, not in it", "points should be a list, so its questions are missing", "fix 1 has no text"]);
    expect(review.updates).toEqual(["Fixed it"]);
  });

  it("shows no pick once an option is lost, since the number would mean another one", () => {
    const { review, problems } = read({ points: [{ ...point, options: [{ title: "Limit to 5" }, { do: "Remove the limit" }] }] });
    expect(review.points[0]).toMatchObject({ pick: null, options: [{ do: "Keep it as it is" }, { do: "Remove the limit" }] });
    expect(problems).toEqual(['"Which?" option 1 has no text', '"Which?" lost an option, so it shows no pick']);
  });

  it("reads plain text where it can, and names what it can't", () => {
    const steps = ["It starts", { text: "lost" }, { say: "Here", path: "a.ts", lines: "4-6", code: "x" }, { say: "There", path: "a.ts", lines: "four" }];
    const { review, problems } = read({
      points: [{ ...point, steps, done: { was: "x" }, show: [{ type: "count", before: 1, after: 2 }] }],
      brief: { delivered: "x", related: ["The API goes first", { repo: "api" }] },
    });
    expect(review.points[0].steps).toMatchObject([{ say: "It starts" }, { say: "Here", ref: { lines: [4, 6] } }, { say: "There" }]);
    expect(review.points[0].show).toMatchObject({ type: "count" });
    expect(review.brief.related).toMatchObject([{ say: "The API goes first" }]);
    expect(problems).toHaveLength(4);
  });

  it("counts a folder as mentioning its files, and code elsewhere as mentioning nothing here", () => {
    const { review } = read({
      rest: [{ say: "docs", paths: ["docs/"] }],
      brief: { delivered: "x", how: [{ say: "x", path: "a.ts", lines: [1], code: "x", repo: "other" }] },
    });
    expect(unmentioned(review, ["docs/a.md", "docs2/a.md"])).toEqual(["docs2/a.md"]);
  });
});

describe("blocks", () => {
  it.each([
    [{ type: "slider", stops: [1, 2], before: [1], after: [1, 2] }, "same length"],
    [{ type: "slider", stops: [2, 1], before: [1, 1], after: [1, 1] }, "go up"],
    [{ type: "count", before: "5", after: 6 }, "numbers"],
    [{ type: "count", before: -5, after: 6 }, "numbers"],
    [{ type: "time", before: [], after: [1] }, "lists of numbers"],
    [{ type: "table", rows: [] }, "no rows"],
    [{ type: "drawing", svg: '<!DOCTYPE x><svg viewBox="0 0 1 1"/>' }, "plain shapes"],
    [{ type: "drawing", svg: '<svg><svg:use href="#a"/></svg>' }, "plain shapes"],
    [{ type: "drawing", svg: '<svg xmlns:a.b="http://www.w3.org/2000/svg"><a.b:use href="#a"/></svg>' }, "plain shapes"],
    ["text", "an object"],
  ])("says what's wrong with %j", (raw, why) => {
    expect(toBlock(raw)).toMatchObject({ type: "problem", why: expect.stringContaining(why) as string });
  });

  it("starts a slider where before and after part, and squares off a ragged table", () => {
    expect(toBlock({ type: "slider", stops: [1, 2, 3], before: [1, 2, 3], after: [1, 2, 2] })).toMatchObject({ start: 2 });
    expect(toBlock({ type: "table", head: ["a"], rows: [["1", 2], ["3"]] })).toMatchObject({ head: ["a", ""], rows: [["1", "2"], ["3", ""]] }); // prettier-ignore
  });
});

it("answers with the wrong shape are dropped", () => {
  const [p] = read({ points: [point] }).review.points;
  const good = { option: 1, text: "Change it", asked: askedOf(p) };
  const answers = parseAnswers(JSON.stringify({ points: { p: good, q: { option: "1" } }, marks: { line: "", other: 3 } }));
  expect(answers.points).toEqual({ p: good });
  expect(answers.marks).toEqual({ line: "" });
});
