import type { Answers, Block, CodeRef, DoneFix, Point, PointAnswer, Related, Review, ReviewLine, ReviewOption, ReviewStep } from "./types";

export const FORMAT = 1;
const HASH = /^[0-9a-f]{40,64}$/;
export const REVIEW_ID = /^\w[\w.-]{0,99}$/;
export const NO_ANSWERS: Answers = { points: {}, back: {}, marks: {}, todo: [], told: {} };

type Raw = Record<string, unknown>;
type Problem = (text: string) => void;
const asObject = (v: unknown): Raw | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const label = (v: unknown) => (typeof v === "number" ? String(v) : str(v));
const strings = (v: unknown) => list(v).flatMap((s) => str(s) ?? []);
const hash = (v: unknown) => (HASH.test(str(v) ?? "") ? str(v) : undefined);
const cleanPath = (v: unknown) => str(v)?.replace(/^\.\//, "");

function toLines(raw: unknown): [number, number] | undefined {
  const range = typeof raw === "string" ? raw.match(/^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/) : null;
  const [first, last = first] = range ? range.slice(1).flatMap((n) => (n ? [Number(n)] : [])) : typeof raw === "number" ? [raw] : list(raw);
  if (!Number.isInteger(first) || !Number.isInteger(last) || (first as number) < 1 || (last as number) < 1) return undefined;
  return [Math.min(first as number, last as number), Math.max(first as number, last as number)];
}

function toRef(raw: Raw, problem: Problem): CodeRef | undefined {
  const path = cleanPath(raw.path);
  const lines = toLines(raw.lines);
  if (!lines && raw.lines !== undefined && raw.lines !== null)
    problem(`${path ?? "some code"} has lines ${JSON.stringify(raw.lines)}, which isn't a first and last line`);
  if (!path || !lines) return undefined;
  return { path, lines, code: typeof raw.code === "string" ? raw.code : "", repo: str(raw.repo), commit: hash(raw.commit) };
}

function toLine(raw: unknown, problem: Problem): ReviewLine[] {
  const o = typeof raw === "string" ? { say: raw } : asObject(raw);
  const say = str(o?.say) ?? str((o as Raw | null)?.what);
  return o && say ? [{ say, ref: toRef(o, problem), paths: strings((o as Raw).paths).concat(cleanPath((o as Raw).path) ?? []) }] : [];
}

const MAX_NUMBERS = 1000;
const numbers = (raw: unknown): number[] | null =>
  Array.isArray(raw) && raw.length > 0 && raw.length <= MAX_NUMBERS && raw.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0)
    ? (raw as number[])
    : null;
const amount = (raw: unknown) => (typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? raw : null);

const MAX_SVG = 100_000;
// These can nest into millions of shapes, and the image is drawn in the page's own process.
const HEAVY_SVG = /<!(DOCTYPE|ENTITY)|<([^\s<>/:]+:)?(use|marker|pattern|filter|mask|foreignObject|script|style|image|animate\w*)\b/i;

// A block the agent filled in badly says what's wrong instead of drawing something untrue.
export function toBlock(raw: unknown): Block | undefined {
  if (raw === undefined || raw === null) return undefined;
  const b = asObject(raw);
  const type = str(b?.type) ?? "no type";
  const caption = str(b?.caption);
  const bad = (why: string): Block => ({ type: "problem", why: `Moire can't show this ${type} block: ${why}.`, caption });
  if (!b) return bad("it should be an object");
  switch (type) {
    case "slider": {
      const [stops, before, after] = [numbers(b.stops), numbers(b.before), numbers(b.after)];
      if (!stops || stops.length < 2 || !before || !after) return bad("it needs numbers in stops, before and after");
      if (before.length !== stops.length || after.length !== stops.length) return bad("stops, before and after should be the same length");
      if (stops.some((n, i) => i > 0 && n <= stops[i - 1])) return bad("stops should go up");
      if (stops.some((n, i) => before[i] > n || after[i] > n)) return bad("before and after can't be more than their stop");
      const start = stops.indexOf(b.start as number);
      const differs = stops.findIndex((_, i) => before[i] !== after[i]);
      return {
        type,
        label: str(b.label) ?? "How many",
        stops,
        before,
        after,
        start: Math.max(0, start >= 0 ? start : differs),
        ok: str(b.ok) ?? "pass",
        bad: str(b.bad) ?? "don't",
        caption,
      };
    }
    case "count": {
      const [before, after] = [amount(b.before), amount(b.after)];
      return before === null || after === null ? bad("before and after should be numbers") : { type, unit: str(b.unit) ?? "", before, after, caption };
    }
    case "time": {
      const [before, after] = [numbers(b.before), numbers(b.after)];
      if (!before || !after) return bad("before and after should be lists of numbers");
      return {
        type,
        unit: str(b.unit) ?? "",
        from: label(b.from) ?? "Start",
        to: label(b.to) ?? "End",
        before,
        after,
        beforeSay: label(b.beforeSay) ?? `ends at ${before.at(-1)}`,
        afterSay: label(b.afterSay) ?? `ends at ${after.at(-1)}`,
        caption,
      };
    }
    case "table": {
      const cell = (c: unknown) => (typeof c === "string" ? c : typeof c === "number" || typeof c === "boolean" ? String(c) : "");
      const head = list(b.head).map(cell);
      const rows = list(b.rows).flatMap((r) => (Array.isArray(r) ? [r.map(cell)] : []));
      const width = Math.max(head.length, ...rows.map((r) => r.length));
      if (!rows.length || !width) return bad("it has no rows");
      const pad = (r: string[]) => [...r, ...Array<string>(width - r.length).fill("")];
      return { type, head: pad(head), rows: rows.map(pad), caption };
    }
    case "text": {
      const [before, after] = [str(b.before) && (b.before as string), str(b.after) && (b.after as string)];
      return before || after ? { type, before: before || undefined, after: after || undefined, caption } : bad("it needs a before or an after");
    }
    case "pictures": {
      const [before, after] = [str(b.before), str(b.after)];
      return before || after ? { type, before, after, caption } : bad("it needs a before or an after picture");
    }
    case "drawing": {
      const svg = str(b.svg);
      if (!svg?.includes("<svg")) return bad("svg should hold an <svg>");
      if (svg.length > MAX_SVG || HEAVY_SVG.test(svg)) return bad("it should be under 100 KB of plain shapes, paths and text");
      return { type, svg, alt: str(b.alt) ?? caption ?? "A drawing by the agent", caption };
    }
    default:
      return bad("there's no such kind");
  }
}

function toOption(raw: unknown): ReviewOption[] {
  const o = typeof raw === "string" ? { do: raw } : asObject(raw);
  const text = str(o?.do);
  return o && text ? [{ do: text, cost: str((o as Raw).cost) }] : [];
}

function toStep(raw: unknown, problem: Problem): ReviewStep[] {
  const o = typeof raw === "string" ? { say: raw } : asObject(raw);
  const say = str(o?.say);
  return o && say ? [{ say, value: label((o as Raw).value), ref: toRef(o, problem) }] : [];
}

function toDone(raw: unknown, problem: Problem): DoneFix | undefined {
  const o = typeof raw === "string" ? { now: raw } : asObject(raw);
  const now = str(o?.now);
  return o && now ? { was: str((o as Raw).was), now, ref: toRef(o, problem) } : undefined;
}

function toRelated(raw: unknown): Related[] {
  const o = typeof raw === "string" ? { say: raw } : (asObject(raw) as Raw | null);
  const say = str(o?.say);
  return o && say ? [{ say, repo: str((o as Raw).repo), path: str((o as Raw).path), review: str((o as Raw).review) }] : [];
}

function toPoint(raw: unknown, at: number, problem: Problem): Point[] {
  const p = asObject(raw);
  const ask = str(p?.ask) ?? str(p?.title);
  const id = str(p?.id);
  if (!p || !ask || !id) {
    problem(`question ${at + 1} has no ${id ? "ask" : "id"}`);
    return [];
  }
  const kept = asObject(p.now);
  const keep: ReviewOption = { do: str(kept?.do) ?? "Keep it as it is", cost: kept ? str(kept.cost) : str(p.now) };
  const { read } = reader(problem);
  const given = read(p.options, `"${ask}" option`, toOption);
  const options = [keep, ...given];
  // With one missing, the number would point at an option the agent didn't mean.
  const whole = given.length === (Array.isArray(p.options) ? p.options.length : given.length);
  const inRange = whole && typeof p.pick === "number" && Number.isInteger(p.pick) && p.pick >= 0 && p.pick < options.length;
  if (!inRange) problem(whole ? `"${ask}" has no option ${JSON.stringify(p.pick)} to pick, so it shows none` : `"${ask}" lost an option, so it shows no pick`);
  const steps = read(p.steps, `"${ask}" step`, (raw) => toStep(raw, problem));
  const done = toDone(p.done, problem);
  if (!done && p.done !== undefined && p.done !== null) problem(`"${ask}" is marked done without saying what it does now`);
  return [
    {
      id,
      ask,
      tab: str(p.tab) ?? str(p.title) ?? ask,
      situation: str(p.situation) ?? "",
      example: str(p.example),
      show: toBlock(Array.isArray(p.show) && p.show.length === 1 ? p.show[0] : p.show),
      options,
      pick: inRange ? (p.pick as number) : null,
      because: str(p.because),
      steps,
      done,
    },
  ];
}

const EMPTY_TREES = ["4b825dc642cb6eb9a060e54bf8d69288fbee4904", "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321"];

export type Parsed = { review: Review; problems: string[] } | { error: string };

// An agent's wrong shape has to say so, or a review that lost its questions looks like one with none.
function reader(problem: Problem) {
  const read = <T>(v: unknown, name: string, item: (raw: unknown) => T[]): T[] => {
    if (v === undefined || v === null || v === "") return [];
    if (!Array.isArray(v) && typeof v !== "string") {
      problem(`${name} should be a list`);
      return [];
    }
    return (Array.isArray(v) ? v : [v]).flatMap((raw, i) => {
      const made = item(raw);
      if (!made.length) problem(`${name} ${i + 1} has no text`);
      return made;
    });
  };
  return {
    read,
    lines: (v: unknown, name: string) => read(v, name, (raw) => toLine(raw, problem)),
    texts: (v: unknown, name: string) => read(v, name, (raw) => toLine(raw, problem).map((l) => l.say)),
  };
}

export function parseReview(text: string, id: string): Parsed {
  let raw: Raw | null;
  try {
    raw = asObject(JSON.parse(text));
  } catch (e) {
    return { error: `It isn't valid JSON (${(e as Error).message}).` };
  }
  if (!raw) return { error: "It should hold one object." };
  if (raw.format !== FORMAT) return { error: `Its format is ${JSON.stringify(raw.format) ?? "missing"}, and this version of Moire reads format ${FORMAT}.` };
  const [start, end] = [hash(raw.start), hash(raw.end)];
  const missing = Object.entries({ start, end }).flatMap(([name, v]) => (v ? [] : [name]));
  if (!start || !end) return { error: `${missing.join(" and ")} should be a full git hash.` };
  if (start === end) return { error: "Its start and end are the same, so it covers no changes." };
  const head = hash(raw.head);
  if (!head && (raw.head || !EMPTY_TREES.includes(start))) return { error: "head should be the full hash of the commit the work started from." };
  const brief = asObject(raw.brief) ?? {};
  const delivered = str(brief.delivered);
  if (!delivered) return { error: "The brief has no delivered line." };

  const problems: string[] = [];
  const { read, lines, texts } = reader((text) => problems.push(text));
  for (const name of ["points", "fix", "rest", "updates"]) if (brief[name] !== undefined) problems.push(`${name} should be beside brief, not in it`);
  if (raw.points !== undefined && raw.points !== null && !Array.isArray(raw.points)) problems.push("points should be a list, so its questions are missing");
  const seen = new Set<string>();
  const points = list(raw.points)
    .flatMap((p, i) => toPoint(p, i, (text) => problems.push(text)))
    .filter((p) => {
      if (!seen.has(p.id)) return seen.add(p.id);
      problems.push(`two questions share the id "${p.id}", so only the first shows`);
      return false;
    });
  return {
    problems,
    review: {
      id,
      title: str(raw.title) ?? delivered,
      worktree: str(raw.worktree),
      head,
      start,
      end,
      after: str(raw.after),
      updates: texts(raw.updates, "updates"),
      byAuthor: raw.by === "author",
      briefOnly: raw.briefOnly === true,
      brief: {
        asked: str(brief.asked),
        delivered,
        how: lines(brief.how, "how"),
        state: str(brief.state),
        todo: texts(brief.todo, "todo"),
        related: read(brief.related, "related", toRelated),
        show: list(brief.show ?? [])
          .concat(asObject(brief.show) ?? [])
          .flatMap((b) => toBlock(b) ?? []),
        missing: texts(brief.missing, "missing"),
        extra: texts(brief.extra, "extra"),
      },
      points,
      fix: lines(raw.fix, "fix"),
      rest: lines(raw.rest, "rest"),
    },
  };
}

export function refsOf(review: Review): CodeRef[] {
  const lines = [...review.brief.how, ...review.fix, ...review.rest].map((l) => l.ref);
  const points = review.points.flatMap((p) => [...p.steps.map((s) => s.ref), p.done?.ref]);
  return [...lines, ...points].filter((r) => r !== undefined);
}

export const refKey = (r: CodeRef) => JSON.stringify([r.repo, r.commit, r.path, r.lines, r.code]);

const mentions = (said: string, path: string) => said === path || path.startsWith(said.endsWith("/") ? said : `${said}/`);

export function unmentioned(review: Review, changed: string[]): string[] {
  if (review.briefOnly) return [];
  const here = refsOf(review).filter((r) => !r.repo && !r.commit);
  const said = [...here.map((r) => r.path), ...[...review.fix, ...review.rest].flatMap((l) => l.paths)];
  return changed.filter((path) => !said.some((s) => mentions(s, path)));
}

// What an answer was given to. If it changes, the answer may no longer mean what the owner meant.
export const askedOf = (p: Point) => JSON.stringify([p.situation, p.options.map((o) => [o.do, o.cost])]);

export function parseAnswers(text: string | null): Answers {
  let raw: Raw | null = null;
  try {
    raw = text === null ? null : asObject(JSON.parse(text));
  } catch {}
  if (!raw) return NO_ANSWERS;
  const entries = (v: unknown) => Object.entries(asObject(v) ?? {});
  const points = entries(raw.points).flatMap(([id, v]): [string, PointAnswer][] => {
    const a = asObject(v);
    if (!a || typeof a.asked !== "string") return [];
    if (typeof a.own === "string") return [[id, { own: a.own, asked: a.asked }]];
    return typeof a.option === "number" && typeof a.text === "string" ? [[id, { option: a.option, text: a.text, asked: a.asked }]] : [];
  });
  const back = entries(raw.back).flatMap(([id, v]) => {
    const b = asObject(v);
    return typeof b?.text === "string" && typeof b.done === "string" ? [[id, { text: b.text, done: b.done }] as const] : [];
  });
  const told = entries(raw.told).flatMap(([id, v]) => {
    const t = asObject(v);
    return typeof t?.text === "string" && typeof t.about === "string" ? [[id, { text: t.text, about: t.about }] as const] : [];
  });
  const marks = entries(raw.marks).flatMap(([line, note]) => (typeof note === "string" ? [[line, note] as const] : []));
  const at = (v: unknown) => {
    const o = asObject(v);
    return typeof o?.end === "string" && typeof o.updates === "number" ? { end: o.end, updates: o.updates, done: strings(o.done) } : undefined;
  };
  const accepted = at(raw.accepted);
  const edited = entries(asObject(raw.accepted)?.edited).flatMap(([path, v]) => (typeof v === "string" ? [[path, v] as const] : []));
  return {
    points: Object.fromEntries(points),
    back: Object.fromEntries(back),
    marks: Object.fromEntries(marks),
    todo: strings(raw.todo),
    told: Object.fromEntries(told),
    looked: at(raw.looked),
    sent: at(raw.sent),
    accepted: accepted && { ...accepted, edited: Object.fromEntries(edited) },
  };
}
