import { askedOf } from "../../../shared/review";
import type { Answers, Point, Review, Seen, ShownReview } from "../../../shared/types";

export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

const doneMark = (p: Point) => JSON.stringify([p.id, p.done?.now, p.done?.ref?.code]);
export const seenNow = (r: Review): Seen => ({ end: r.end, updates: r.updates.length, done: r.points.filter((p) => p.done).map(doneMark) });
const isNow = (r: Review, at: Seen | undefined) => !!at && at.end === r.end && at.updates === r.updates.length;

export type Given = { option: number | null; text: string; own: boolean };

export function answerTo(p: Point, answers: Answers): Given | null {
  const a = answers.points[p.id];
  if (!a || (!p.done && a.asked !== askedOf(p))) return null;
  return "own" in a ? { option: null, text: a.own, own: true } : { option: a.option, text: a.text, own: false };
}

// An answer to a question the agent has since changed is shown, but no longer counts.
export function staleAnswer(p: Point, answers: Answers): string | null {
  const a = answers.points[p.id];
  return a && !answerTo(p, answers) ? ("own" in a ? a.own : a.text) : null;
}

export const sentBack = (p: Point, answers: Answers): string | null => {
  const back = answers.back[p.id];
  return back && p.done && back.done === doneMark(p) ? back.text : null;
};

export const isOpen = (p: Point, answers: Answers) => !p.done && !answerTo(p, answers);
export const openCount = (r: Review, answers: Answers) => r.points.filter((p) => isOpen(p, answers)).length;
export const firstOpen = (r: Review, answers: Answers) =>
  Math.max(
    0,
    r.points.findIndex((p) => isOpen(p, answers)),
  );

// Marks belong to the round they were copied in. Once the agent has come back, they've been answered.
export function answersNow(r: Review, answers: Answers): Answers {
  return answers.sent && !isNow(r, answers.sent) ? { ...answers, marks: {}, sent: undefined } : answers;
}

const FINE_NOW = "It's fine after all, so leave the fix as it is";
const stateOf = (p: Point) => (p.done ? doneMark(p) : askedOf(p));
const decided = (p: Point, answers: Answers) => (p.done ? (sentBack(p, answers) ?? FINE_NOW) : (answerTo(p, answers)?.text ?? p.options[p.pick ?? 0].do));
const toldOtherwise = (p: Point, answers: Answers) => {
  const told = answers.told[p.id];
  return told?.about === stateOf(p) && told.text !== decided(p, answers);
};

export function needsAgent(r: Review, answers: Answers): boolean {
  if (Object.keys(answers.marks).length) return true;
  return r.points.some((p) => {
    if (toldOtherwise(p, answers)) return true;
    if (p.done) return sentBack(p, answers) !== null;
    const a = answerTo(p, answers);
    return a ? a.own || a.option !== 0 : !!p.pick;
  });
}

export type Stage = "accepted" | "changed" | "sent" | "open" | "answered" | "none";

// Edits that were already there when you accepted are part of what you accepted.
export const editedSince = ({ drifted, versions }: ShownReview, answers: Answers) =>
  answers.accepted ? drifted.filter((path) => answers.accepted!.edited?.[path] !== versions[path]) : drifted;

export function stageOf(shown: ShownReview, answers: Answers): Stage {
  const { review: r } = shown;
  if (answers.accepted) return isNow(r, answers.accepted) && !editedSince(shown, answers).length ? "accepted" : "changed";
  if (isNow(r, answers.sent)) return "sent";
  return openCount(r, answers) ? "open" : r.points.length ? "answered" : "none";
}

export const knownBugs = (r: Review) => `${plural(r.fix.length, "known bug")} not fixed`;

export function stageText(shown: ShownReview, answers: Answers): string {
  const stage = stageOf(shown, answers);
  if (stage === "open") return `${openCount(shown.review, answers)} open`;
  const nothing = shown.review.fix.length ? knownBugs(shown.review) : "Nothing to decide";
  return { accepted: "Accepted", changed: "Changed since you accepted", sent: "Waiting for the agent", answered: "All answered", none: nothing }[stage];
}

export interface Since {
  fixes: Point[];
  updates: string[];
  files: string[];
}

export function sinceLooked({ review: r, sinceLooked: files }: ShownReview, answers: Answers): Since | null {
  const { looked } = answers;
  if (!looked || isNow(r, looked)) return null;
  const fixes = r.points.filter((p) => p.done && !looked.done.includes(doneMark(p)));
  const updates = r.updates.slice(looked.updates);
  return fixes.length || updates.length || files.length ? { fixes, updates, files } : null;
}

// Answers the agent was sent and came back without acting on.
export const notDone = (r: Review, answers: Answers) =>
  !r.updates.length ? 0 : r.points.filter((p) => !p.done && needsAgent({ ...r, points: [p] }, { ...answers, marks: {} }) && !!answerTo(p, answers)).length;

type Edit = (answers: Answers) => Answers;
const reopened = (answers: Answers): Answers => ({ ...answers, sent: undefined, accepted: undefined });

export const giveAnswer =
  (p: Point, to: number | string): Edit =>
  (answers) => {
    if (p.done) return typeof to === "string" ? { ...reopened(answers), back: { ...answers.back, [p.id]: { text: to, done: doneMark(p) } } } : answers;
    const asked = askedOf(p);
    const answer = typeof to === "string" ? { own: to, asked } : { option: to, text: p.options[to].do, asked };
    return { ...reopened(answers), points: { ...answers.points, [p.id]: answer } };
  };

export const putBack =
  (p: Point, was: Answers): Edit =>
  (answers) => {
    const { [p.id]: _a, ...points } = answers.points;
    const { [p.id]: _b, ...back } = answers.back;
    const [answer, sent] = [was.points[p.id], was.back[p.id]];
    return { ...reopened(answers), points: answer ? { ...points, [p.id]: answer } : points, back: sent ? { ...back, [p.id]: sent } : back };
  };

// For when the agent was right after all.
export const withdraw =
  (p: Point): Edit =>
  (answers) => {
    const { [p.id]: _, ...back } = answers.back;
    return { ...reopened(answers), back };
  };

// Text still in an open box counts as typed, or Copy and Accept would silently leave it out.
export const withDrafts =
  (r: Review, drafts: Readonly<Record<string, string>>): Edit =>
  (answers) =>
    r.points.reduce((all, p) => {
      const text = drafts[p.id]?.trim();
      const have = p.done ? sentBack(p, all) : answerTo(p, all)?.text;
      return text && text !== have ? giveAnswer(p, text)(all) : all;
    }, answers);

export function lostMarks(r: Review, answers: Answers): string[] {
  const { brief } = r;
  const lines = [...brief.how, ...brief.related, ...r.fix, ...r.rest].map((l) => l.say).concat(brief.missing, brief.extra);
  const here = new Set([...lines, ...r.points.filter((p) => !p.done).map((p) => p.situation)]);
  return Object.keys(answers.marks).filter((line) => !here.has(line));
}

export const setMark =
  (line: string, note: string | null): Edit =>
  (answers) => {
    const { [line]: _, ...marks } = answers.marks;
    return { ...reopened(answers), marks: note === null ? marks : { ...answers.marks, [line]: note } };
  };

export const toggleTodo =
  (text: string): Edit =>
  (answers) => ({ ...answers, todo: answers.todo.includes(text) ? answers.todo.filter((t) => t !== text) : [...answers.todo, text] });

export const markSent =
  (r: Review): Edit =>
  (answers) => {
    const told = r.points.filter((p) => !p.done || sentBack(p, answers) !== null || toldOtherwise(p, answers));
    return {
      ...answers,
      told: { ...answers.told, ...Object.fromEntries(told.map((p) => [p.id, { text: decided(p, answers), about: stateOf(p) }])) },
      accepted: undefined,
      sent: seenNow(r),
      looked: seenNow(r),
    };
  };
export const accept =
  ({ review: r, versions }: ShownReview): Edit =>
  (answers) => ({ ...answers, accepted: { ...seenNow(r), edited: versions }, looked: seenNow(r) });
export const reopen: Edit = reopened;

export function textForAgent(r: Review, answers: Answers): string {
  const points = r.points.flatMap((p) => {
    if (p.done) {
      const back = sentBack(p, answers);
      if (back !== null) return [`${p.ask}\n${back} (this fix still isn't right)`];
      return toldOtherwise(p, answers) ? [`${p.ask}\n${FINE_NOW}`] : [];
    }
    const a = answerTo(p, answers);
    if (a) return [`${p.ask}\n${a.text}`];
    return [`${p.ask}\n${p.options[p.pick ?? 0].do} (not answered, so ${p.pick === null ? "leave it" : "go with your pick"})`];
  });
  const marks = Object.entries(answers.marks).map(([line, note]) => `- ${line}${note.trim() ? `\n  ${note.trim()}` : ""}`);
  return [`Review: ${r.title} (${r.id})`, ...points, ...(marks.length ? [`Please explain:\n${marks.join("\n")}`] : [])].join("\n\n") + "\n";
}

export function excerpt(total: number, [a, b]: [number, number]): [from: number, to: number] {
  const from = Math.max(1, Math.min(a - 4, total - 9));
  return [from, Math.min(total, Math.max(from + 9, Math.min(b + 2, a + 24)))];
}

export const MAX_TICKS = 120;

// One tick per thing while they fit, and one per share of them after that.
export function tickCounts(max: number, ...amounts: number[]): number[] {
  const ticks =
    max > MAX_TICKS || !Number.isInteger(max) || amounts.some((n) => !Number.isInteger(n)) ? Math.min(MAX_TICKS, Math.max(24, Math.ceil(max))) : max;
  const scale = max ? ticks / max : 0;
  return [Math.max(1, ticks), ...amounts.map((n) => (n > 0 ? Math.max(1, Math.round(n * scale)) : 0))];
}

export const amount = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

export function inTheme(svg: string, colour: (name: string) => string): string | null {
  const filled = svg.replace(/var\((--[a-z0-9-]+)\)/gi, (whole, name: string) => colour(name) || whole);
  const doc = new DOMParser().parseFromString(
    /<svg[^>]*\sxmlns=/.test(filled) ? filled : filled.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"'),
    "image/svg+xml",
  );
  const root = doc.documentElement;
  if (root.localName !== "svg" || doc.querySelector("parsererror")) return null;
  if (!root.hasAttribute("viewBox") && root.hasAttribute("width") && root.hasAttribute("height"))
    root.setAttribute("viewBox", `0 0 ${parseFloat(root.getAttribute("width")!)} ${parseFloat(root.getAttribute("height")!)}`);
  if (!root.hasAttribute("viewBox")) return null;
  root.removeAttribute("width");
  root.removeAttribute("height");
  return new XMLSerializer().serializeToString(root);
}
