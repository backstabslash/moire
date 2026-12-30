// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { NO_ANSWERS, parseReview } from "../../../shared/review";
import type { Review, ShownReview } from "../../../shared/types";
import {
  accept,
  answersNow,
  answerTo,
  editedSince,
  excerpt,
  giveAnswer,
  inTheme,
  lostMarks,
  markSent,
  MAX_TICKS,
  needsAgent,
  notDone,
  putBack,
  seenNow,
  sentBack,
  setMark,
  sinceLooked,
  stageOf,
  stageText,
  staleAnswer,
  textForAgent,
  tickCounts,
  withdraw,
  withDrafts,
} from "./review";

const H = "a".repeat(40);
const END = "b".repeat(40);
const make = (points: object[], extra: object = {}): Review => {
  const parsed = parseReview(JSON.stringify({ format: 1, head: H, start: H, end: END, brief: { delivered: "Done" }, points, ...extra }), "one");
  if ("error" in parsed) throw new Error(parsed.error);
  return parsed.review;
};
const point = (id: string, extra: object = {}) => ({ id, ask: `${id}?`, situation: "So.", options: [{ do: "Change it" }], pick: 1, ...extra });
const shown = (review: Review, extra: Partial<ShownReview> = {}): ShownReview => ({
  review,
  answers: NO_ANSWERS,
  problems: [],
  files: [],
  unmentioned: [],
  drifted: [],
  versions: {},
  sinceLooked: [],
  badRefs: {},
  pictures: {},
  gone: false,
  ...extra,
});

describe("who has to act", () => {
  it("asks the agent when an answer, an open pick or a mark changes something", () => {
    const keeps = make([point("a", { pick: 0 })]);
    expect(needsAgent(keeps, NO_ANSWERS)).toBe(false);
    expect(needsAgent(keeps, setMark("x", "")(NO_ANSWERS))).toBe(true);
    expect(needsAgent(keeps, giveAnswer(keeps.points[0], "mine")(NO_ANSWERS))).toBe(true);
    const changes = make([point("a")]);
    expect(needsAgent(changes, NO_ANSWERS)).toBe(true);
    expect(needsAgent(changes, giveAnswer(changes.points[0], 0)(NO_ANSWERS))).toBe(false);
  });

  it("keeps an answer only while the question stays the same", () => {
    const before = make([point("a")]);
    const answers = giveAnswer(before.points[0], 1)(NO_ANSWERS);
    const [reworded] = make([point("a", { situation: "Otherwise." })]).points;
    expect(answerTo(reworded, answers)).toBeNull();
    expect(staleAnswer(reworded, answers)).toBe("Change it");
    const [done] = make([point("a", { situation: "Otherwise.", done: { now: "Changed" } })]).points;
    expect(answerTo(done, answers)?.text).toBe("Change it");
  });

  it("undoes one answer without touching the others", () => {
    const r = make([point("a"), point("b")]);
    const one = giveAnswer(r.points[0], 1)(NO_ANSWERS);
    const two = giveAnswer(r.points[1], 0)(one);
    expect(putBack(r.points[0], NO_ANSWERS)(two).points).toEqual({ b: two.points.b });
  });
});

describe("rounds", () => {
  it("forgets marks once the agent has come back, and shows only new fixes", () => {
    const first = make([point("a"), point("b")]);
    const sent = markSent(first)(setMark("x", "why")(NO_ANSWERS));
    expect(answersNow(first, sent).marks).toEqual({ x: "why" });
    const second = make([point("a", { done: { now: "Changed" } }), point("b")], { updates: ["Fixed a"] });
    const now = answersNow(second, sent);
    expect(now.marks).toEqual({});
    expect(sinceLooked(shown(second), now)).toMatchObject({ fixes: [{ id: "a" }], updates: ["Fixed a"] });

    const back = markSent(second)(giveAnswer(second.points[0], "Again")(now));
    expect(sinceLooked(shown(second), back)).toBeNull();
    const third = make([point("a", { done: { now: "Changed" } }), point("b", { done: { now: "Also" } })], { updates: ["Fixed a", "Fixed b"] });
    expect(sinceLooked(shown(third), answersNow(third, back))).toMatchObject({ fixes: [{ id: "b" }], updates: ["Fixed b"] });
  });

  it("waits for the agent once copied, even if you had accepted it before", () => {
    const before = accept(shown(make([])))(NO_ANSWERS);
    const r = make([point("a")], { updates: ["Asked a"] });
    expect(stageOf(shown(r), before)).toBe("changed");
    expect(stageOf(shown(r), markSent(r)(before))).toBe("sent");
  });

  it("drops a sent-back fix once the agent redoes it", () => {
    const [first] = make([point("a", { done: { now: "Once" } })]).points;
    const answers = giveAnswer(first, "Not this")(NO_ANSWERS);
    expect(sentBack(first, answers)).toBe("Not this");
    expect(sentBack(make([point("a", { done: { now: "Twice" } })]).points[0], answers)).toBeNull();
  });

  it("tells the agent when you change your mind after copying", () => {
    const r = make([point("a"), point("b", { pick: 0 })]);
    const sent = markSent(r)(giveAnswer(r.points[0], 1)(NO_ANSWERS));
    const kept = giveAnswer(r.points[0], 0)(sent);
    expect(needsAgent(r, kept)).toBe(true);
    expect(textForAgent(r, kept)).toContain("a?\nKeep it as it is\n");
    expect(needsAgent(r, markSent(r)(kept))).toBe(false);

    const done = make([point("a", { done: { now: "Changed" } }), point("b", { pick: 0 })], { updates: ["Fixed a"] });
    expect(needsAgent(done, sent)).toBe(false);
    const back = markSent(done)(giveAnswer(done.points[0], "Not this")(sent));
    const fine = withdraw(done.points[0])(back);
    expect(needsAgent(done, fine)).toBe(true);
    expect(textForAgent(done, fine)).toContain("a?\nIt's fine after all");
    expect(needsAgent(done, markSent(done)(fine))).toBe(false);
  });

  it("never calls a review with a known bug nothing to decide", () => {
    expect(stageText(shown(make([])), NO_ANSWERS)).toBe("Nothing to decide");
    expect(stageText(shown(make([], { fix: ["It refuses everyone"] })), NO_ANSWERS)).toBe("1 known bug not fixed");
  });

  it("stops calling a review accepted when it or its files change", () => {
    const r = make([]);
    const answers = accept(shown(r))(NO_ANSWERS);
    expect(answers.accepted).toEqual({ ...seenNow(r), edited: {} });
    expect(stageOf(shown(r), answers)).toBe("accepted");
    expect(stageOf(shown(r, { drifted: ["a.ts"], versions: { "a.ts": "1" } }), answers)).toBe("changed");
    expect(stageOf(shown(make([], { end: "c".repeat(40) })), answers)).toBe("changed");
  });
});

it("accepts a review with the edits you'd already made, until there are new ones", () => {
  const edited = shown(make([]), { drifted: ["a.ts"], versions: { "a.ts": "1" } });
  const answers = accept(edited)(NO_ANSWERS);
  expect(stageOf(edited, answers)).toBe("accepted");
  const again = { ...edited, versions: { "a.ts": "2" } };
  expect(stageOf(again, answers)).toBe("changed");
  expect(editedSince({ ...again, drifted: ["a.ts", "b.ts"], versions: { "a.ts": "1", "b.ts": "" } }, answers)).toEqual(["b.ts"]);
});

it("counts text still in an open box, but not an empty or unchanged one", () => {
  const r = make([point("a"), point("b", { pick: 0 })]);
  const answers = giveAnswer(r.points[0], 0)(NO_ANSWERS);
  expect(withDrafts(r, { a: " ", gone: "x" })(answers)).toBe(answers);
  const typed = withDrafts(r, { b: " Make it 50 " })(answers);
  expect(needsAgent(r, typed)).toBe(true);
  expect(textForAgent(r, typed)).toContain("b?\nMake it 50");
  expect(withDrafts(r, { b: "Make it 50" })(typed)).toBe(typed);
});

it("can take back a mark on a rewritten line, and a fix sent back by mistake", () => {
  const r = make([point("a", { done: { now: "Changed" } })], { brief: { delivered: "Done", missing: ["still here"] } });
  const marked = setMark("rewritten", "why")(setMark("still here", "")(NO_ANSWERS));
  expect(lostMarks(r, marked)).toEqual(["rewritten"]);
  expect(lostMarks(r, setMark("So.", "")(NO_ANSWERS))).toEqual(["So."]);
  const back = giveAnswer(r.points[0], "Not this")(NO_ANSWERS);
  expect(needsAgent(r, back)).toBe(true);
  expect(needsAgent(r, withdraw(r.points[0])(back))).toBe(false);
});

it("counts answers the agent came back without acting on", () => {
  const points = [point("a", { done: { now: "Changed" } }), point("b"), point("c")];
  const r = make(points, { updates: ["Fixed a"] });
  const answers = giveAnswer(r.points[2], 0)(giveAnswer(r.points[1], 1)(NO_ANSWERS));
  expect(notDone(r, answers)).toBe(1);
  expect(notDone(make(points), answers)).toBe(0);
});

it("tells the agent to leave a question alone when it picked nothing", () => {
  const r = make([point("a", { pick: null })]);
  expect(textForAgent(r, NO_ANSWERS)).toContain("a?\nKeep it as it is (not answered, so leave it)");
});

it("draws big, small and broken amounts with a sensible number of ticks", () => {
  expect(tickCounts(11, 5, 11)).toEqual([11, 5, 11]);
  expect(tickCounts(5000, 1, 5000)).toEqual([MAX_TICKS, 1, MAX_TICKS]);
  expect(tickCounts(0.5, 0.25, 0.5)).toEqual([24, 12, 24]);
  expect(tickCounts(0, 0, 0)).toEqual([1, 0, 0]);
});

it("shows some code around the lines, at either end of a file", () => {
  expect(excerpt(100, [50, 50])).toEqual([46, 55]);
  expect(excerpt(3, [1, 1])).toEqual([1, 3]);
  expect(excerpt(100, [100, 100])).toEqual([91, 100]);
  expect(excerpt(500, [10, 400])).toEqual([6, 34]);
});

it("fills a drawing's colours in, and refuses one that isn't valid", () => {
  const colour = (name: string) => (name === "--a" ? "#f00" : "");
  expect(inTheme('<svg width="10" height="5"><path stroke="var(--a)"/></svg>', colour)).toContain('stroke="#f00"');
  expect(inTheme('<svg width="10" height="5"/>', colour)).toContain('viewBox="0 0 10 5"');
  expect(inTheme("<svg><path></svg>", colour)).toBeNull();
  expect(inTheme("<svg/>", colour)).toBeNull();
});
