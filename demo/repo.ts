import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const before: Record<string, string> = {
  "CHANGELOG.md": `# Changelog

## 1.0.0

- Fixed window limiter
`,
  "README.md": `# ratelimit

Tiny rate limiter for HTTP handlers.

## Over the limit

\`\`\`mermaid
flowchart LR
  R[Request] --> T{Over the limit?}
  T -- no --> N[Handler]
  T -- yes --> W[429]
\`\`\`

> [!TIP]
> Clients get a **429** and retry at once.

## Usage

\`\`\`ts
app.use(limit({ max: 100, windowMs: 60_000 }));
\`\`\`

| Option | Default | Meaning |
| --- | --- | --- |
| \`max\` | 100 | Requests in a window |
| \`windowMs\` | 60000 | Length of a window |
`,
  "src/client.ts": `export function clientIp(forwarded: string, peer: string) {
  const first = forwarded.split(",")[1]?.trim();
  return first || peer;
}
`,
  "src/http.ts": `export interface Req {
  ip: string;
  path: string;
  headers: Record<string, string | undefined>;
}

export interface Res {
  status(code: number): Res;
  set(name: string, value: string): Res;
  send(body: string): void;
}

export type Next = () => void;
`,
  "src/limiter.ts": `import type { Next, Req, Res } from "./http";

export interface Options {
  max: number;
  windowMs: number;
  keyOf?: (req: Req) => string;
}

const byIp = (req: Req) => req.ip;

export function byHeader(name: string) {
  return (req: Req): string => {
    const value = req.headers[name.toLowerCase()];
    return value ?? req.ip;
  };
}

export function fixedWindow(opts: Options) {
  const hits = new Map<string, number>();
  let started = Date.now();

  return (key: string): boolean => {
    const now = Date.now();
    if (now - started > opts.windowMs) {
      hits.clear();
      started = now;
    }
    const count = (hits.get(key) ?? 0) + 1;
    hits.set(key, count);
    return count <= opts.max;
  };
}

export function exempt(paths: string[]) {
  const skipped = new Set(paths);
  return (req: Req): boolean => {
    if (skipped.has(req.path)) return true;
    return req.path.startsWith("/internal/");
  };
}

export function limit(opts: Options) {
  const allow = fixedWindow(opts);
  const keyOf = opts.keyOf ?? byIp;

  return (req: Req, res: Res, next: Next) => {
    if (allow(keyOf(req))) return next();
    res.status(429).send("Too many requests");
  };
}
`,
  "src/routes/auth.ts": `import { limit } from "../limiter";
import type { Router } from "../serve";

export function auth(router: Router) {
  router.use("/login", limit({ max: 5, windowMs: 60_000 }));
}
`,
  "src/routes/billing.ts": `import { limit } from "../limiter";
import type { Router } from "../serve";

export function billing(router: Router) {
  router.use("/invoices", limit({ max: 30, windowMs: 60_000 }));
}
`,
  "src/routes/search.ts": `import { limit } from "../limiter";
import type { Router } from "../serve";

export function search(router: Router) {
  router.use("/search", limit({ max: 60, windowMs: 60_000 }));
}
`,
  "src/routes/uploads.ts": `import { limit } from "../limiter";
import type { Router } from "../serve";

export function uploads(router: Router) {
  router.use("/uploads", limit({ max: 10, windowMs: 60_000 }));
}
`,
  "src/routes/webhooks.ts": `import { limit } from "../limiter";
import type { Router } from "../serve";

export function webhooks(router: Router) {
  router.use("/hooks", limit({ max: 500, windowMs: 60_000 }));
}
`,
  "src/server.ts": `import { createServer } from "./serve";
import { limit } from "./limiter";

const app = createServer();

app.use(limit({ max: 100, windowMs: 60_000 }));

app.get("/health", (_req, res) => res.send("ok"));

app.listen(3000);
`,
  "tests/limit.test.ts": `import { describe, expect, it } from "vitest";
import { fixedWindow } from "../src/limiter";

describe("fixedWindow", () => {
  it("allows up to max requests", () => {
    const allow = fixedWindow({ max: 2, windowMs: 1000 });
    expect(allow("a")).toBe(true);
    expect(allow("a")).toBe(true);
    expect(allow("a")).toBe(false);
  });
});
`,
};

const after: Record<string, string> = {
  "CHANGELOG.md": `# Changelog

## 2.0.0

- Token bucket replaces the fixed window
- \`limit\` takes \`capacity\` and \`refillPerSec\`
`,
  "README.md": `# ratelimit

Tiny token-bucket rate limiter for HTTP handlers.

## Over the limit

\`\`\`mermaid
flowchart LR
  R[Request] --> T{Over the limit?}
  T -- no --> N[Handler]
  T -- yes --> W[429]
\`\`\`

> [!TIP]
> Clients get a **429** and wait for \`Retry-After\`.

## Usage

\`\`\`ts
app.use(limit({ capacity: 20, refillPerSec: 5 }));
\`\`\`

| Option | Default | Meaning |
| --- | --- | --- |
| \`capacity\` | 20 | Requests in a burst |
| \`refillPerSec\` | 5 | Tokens back per second |
`,
  "src/client.ts": `export function clientIp(forwarded: string, peer: string) {
  const first = forwarded.split(",")[0]?.trim();
  return first || peer;
}
`,
  "src/limiter.ts": `import type { Next, Req, Res } from "./http";

export interface Options {
  capacity: number;
  refillPerSec: number;
  keyOf?: (req: Req) => string;
}

interface Bucket {
  tokens: number;
  at: number;
}

const byIp = (req: Req) => req.ip;

export function byHeader(name: string) {
  return (req: Req): string => {
    const value = req.headers[name.toLowerCase()];
    return value ?? req.ip;
  };
}

export function tokenBucket(opts: Options) {
  const { capacity, refillPerSec } = opts;
  const buckets = new Map<string, Bucket>();

  return (key: string): number => {
    const now = Date.now();
    const full = { tokens: capacity, at: now };
    const b = buckets.get(key) ?? full;
    const refill = ((now - b.at) / 1000) * refillPerSec;
    b.tokens = Math.min(capacity, b.tokens + refill);
    b.at = now;
    buckets.set(key, b);
    if (b.tokens < 1) return (1 - b.tokens) / refillPerSec;
    b.tokens -= 1;
    return 0;
  };
}

export function exempt(paths: string[]) {
  const skipped = new Set(paths);
  return (req: Req): boolean => {
    if (skipped.has(req.path)) return true;
    if (req.path === "/login") return true;
    return req.path.startsWith("/internal/");
  };
}

export function limit(opts: Options) {
  const wait = tokenBucket(opts);
  const keyOf = opts.keyOf ?? byIp;

  return (req: Req, res: Res, next: Next) => {
    const seconds = Math.ceil(wait(keyOf(req)));
    if (seconds === 0) return next();
    res.set("Retry-After", String(seconds));
    res.status(429).send("Too many requests");
  };
}
`,
  "src/routes/auth.ts": `import { limit } from "../limiter";
import type { Router } from "../serve";

export function auth(router: Router) {
  router.use("/login", limit({ capacity: 5, refillPerSec: 0.1 }));
}
`,
  "src/routes/billing.ts": `import { limit } from "../limiter";
import type { Router } from "../serve";

export function billing(router: Router) {
  router.use("/invoices", limit({ capacity: 30, refillPerSec: 0.5 }));
}
`,
  "src/routes/search.ts": `import { limit } from "../limiter";
import type { Router } from "../serve";

export function search(router: Router) {
  router.use("/search", limit({ capacity: 20, refillPerSec: 1 }));
}
`,
  "src/routes/uploads.ts": `import { limit } from "../limiter";
import type { Router } from "../serve";

export function uploads(router: Router) {
  router.use("/uploads", limit({ capacity: 4, refillPerSec: 0.2 }));
}
`,
  "src/routes/webhooks.ts": `import { limit } from "../limiter";
import type { Router } from "../serve";

export function webhooks(router: Router) {
  router.use("/hooks", limit({ capacity: 100, refillPerSec: 10 }));
}
`,
  "src/server.ts": `import { createServer } from "./serve";
import { limit } from "./limiter";

const app = createServer();

app.use(limit({ capacity: 20, refillPerSec: 5 }));

app.get("/health", (_req, res) => res.send("ok"));

app.listen(3000);
`,
  "tests/limit.test.ts": `import { describe, expect, it, vi } from "vitest";
import { tokenBucket } from "../src/limiter";

describe("tokenBucket", () => {
  it("lets a burst through, then asks to wait", () => {
    const wait = tokenBucket({ capacity: 2, refillPerSec: 1 });
    expect(wait("a")).toBe(0);
    expect(wait("a")).toBe(0);
    expect(wait("a")).toBeCloseTo(1);
  });

  it("refills over time", () => {
    vi.useFakeTimers();
    const wait = tokenBucket({ capacity: 1, refillPerSec: 2 });
    wait("a");
    vi.advanceTimersByTime(500);
    expect(wait("a")).toBe(0);
  });
});
`,
};

function write(root: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

// The change arrives as three tasks, each reviewed on top of the last.
const noHeader = (text: string) => text.replace('    res.set("Retry-After", String(seconds));\n', "");
const stages: Record<"proxy" | "burst" | "retry" | "fixed", Record<string, string>> = {
  proxy: { "src/client.ts": after["src/client.ts"] },
  burst: {
    ...after,
    "src/limiter.ts": noHeader(after["src/limiter.ts"]),
    "README.md": after["README.md"].replace("and wait for `Retry-After`", "and retry at once"),
  },
  retry: { "src/limiter.ts": after["src/limiter.ts"], "README.md": after["README.md"] },
  fixed: {
    "src/server.ts": after["src/server.ts"].replace("capacity: 20, refillPerSec: 5", "capacity: 100, refillPerSec: 1.7"),
    "src/routes/auth.ts": after["src/routes/auth.ts"].replace("capacity: 5, refillPerSec: 0.1", "capacity: 3, refillPerSec: 0.05"),
    "src/limiter.ts": noHeader(after["src/limiter.ts"]).replace(
      "} = opts;\n",
      '} = opts;\n  if (!(capacity > 0 && refillPerSec > 0)) throw new Error("limit needs capacity and refillPerSec");\n',
    ),
  },
};

const [LIMITER, SERVER, AUTH, CLIENT] = ["src/limiter.ts", "src/server.ts", "src/routes/auth.ts", "src/client.ts"];
const found = (text: string, code: string) => text.split("\n").findIndex((l) => l.includes(code)) + 1;
export const lineOf = (path: string, code: string) => found(after[path], code);
const quoting =
  (files: Record<string, string>) =>
  (path: string, code: string, more = 0) => {
    const at = found(files[path], code);
    return { path, lines: [at, at + more], code: files[path].split("\n")[at - 1] };
  };

const proxyAt = quoting(stages.proxy);
const proxy = {
  title: "See the real client address",
  brief: {
    asked: "Everyone behind the proxy seems to share one limit.",
    delivered: "Each person behind the proxy now has their own limit.",
    how: [{ say: "The first address in the proxy's list is used, because that's the client.", ...proxyAt(CLIENT, "const first") }],
    state: "Not committed",
  },
  points: [
    {
      id: "trust",
      tab: "Faked addresses",
      ask: "Which address can we trust?",
      situation: "If the proxy only adds to the list, anyone can put a made-up address in front and get a fresh limit each time.",
      show: {
        type: "drawing",
        alt: "A client sends a made-up address. A proxy that adds keeps it first; a proxy that replaces drops it.",
        svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 190" font-size="15" fill="var(--ink)"><g stroke="var(--rule)" stroke-width="2" fill="none"><path d="M118 95H176M330 95C360 95 350 45 384 45M330 95C360 95 350 145 384 145"/></g><path d="M8 78v34M14 78v34M20 78v34M26 78v34" stroke="var(--a)" stroke-width="2"/><text x="38" y="92">Client</text><text x="38" y="112" fill="var(--a-ink)">says 1.1.1.1</text><text x="186" y="92">Proxy sees the</text><text x="186" y="112">real 203.0.113.8</text><text x="394" y="34">If it adds to the list</text><text x="394" y="55" fill="var(--a-ink)">1.1.1.1 wins, faked</text><text x="394" y="134">If it replaces the list</text><text x="394" y="155" fill="var(--b-ink)">203.0.113.8 wins, real</text></svg>`,
      },
      now: { do: "Keep it", cost: "Safe only while the proxy replaces the header." },
      options: [{ do: "Use the last address instead", cost: "Breaks if you ever put a second proxy in front." }],
      pick: 0,
      because: "You said the proxy replaces this header.",
      steps: [{ say: "The first address in the list wins.", value: "whatever comes first", ...proxyAt(CLIENT, "const first") }],
    },
  ],
};

const burstAt = quoting(stages.burst);
const fixedAt = quoting({ ...stages.burst, ...stages.fixed });
const burstHow = (at: typeof burstAt, bucket: string, refill: string) => [
  { say: bucket, ...at(SERVER, "app.use(limit") },
  { say: refill, ...at(LIMITER, "const refill") },
  { say: "Sign-in, search, uploads, invoices and webhooks each have their own limit.", ...at(AUTH, "router.use") },
];
const minutes = Array.from({ length: 48 }, (_, i) => (i + 1) * 50);
const HALF_MINUTE = Array.from({ length: 30 }, (_, i) => i + 1);
const burst = {
  title: "Let short bursts through",
  brief: {
    asked: "Clients behind our proxy keep getting blocked after short bursts, can the limiter let those through?",
    delivered: "Clients now earn requests back all the time, instead of waiting for the next minute.",
    how: burstHow(
      burstAt,
      "Each client has a bucket of 20 requests, and every request takes one.",
      "It refills by 5 a second, so a quiet client is soon back to 20.",
    ),
    state: "2 tests pass, not committed",
    todo: ["Update any other project that passes the old settings."],
    show: {
      type: "time",
      unit: "requests a client can make",
      from: "After a burst",
      to: "30 seconds",
      before: HALF_MINUTE.map(() => 0),
      after: HALF_MINUTE.map((s) => Math.min(20, s * 5)),
      beforeSay: "blocked until the minute is over",
      afterSay: "all 20 back in 4 seconds",
    },
  },
  points: [
    {
      id: "burst-size",
      tab: "Smaller bursts",
      ask: "How big can a burst be?",
      situation: "You asked for bigger bursts, but they got smaller. A page that loads 30 things at once used to work, and now the last 10 are refused.",
      show: {
        type: "slider",
        label: "Requests at once",
        stops: [5, 10, 20, 30, 60, 100, 120],
        before: [5, 10, 20, 30, 60, 100, 100],
        after: [5, 10, 20, 20, 20, 20, 20],
        ok: "get through",
        bad: "refused",
        caption: "Worked out from the code, for a client that had been quiet.",
      },
      now: { do: "Keep 20 at once", cost: "Pages that load more than 20 things at once will break." },
      options: [
        { do: "Allow 100 at once, 1.7 back a second", cost: "A client that uses its whole burst then waits about a minute for a full one." },
        { do: "Allow 100 at once, 5 back a second", cost: "A busy client can send 300 a minute, three times the old limit." },
      ],
      pick: 1,
      because: "You get the old bursts back without raising what a client can send all day.",
      steps: [
        { say: "The server allows 20 at once and gives 5 back each second.", value: "20 and 5", ...burstAt(SERVER, "app.use(limit") },
        { say: "A client we haven't seen starts with a full bucket.", value: "20 left", ...burstAt(LIMITER, "const full", 1) },
        { say: "Each request takes one.", value: "after 20 requests, 0 left", ...burstAt(LIMITER, "b.tokens -= 1") },
        { say: "With less than one left, the request is refused.", value: "the 21st is refused", ...burstAt(LIMITER, "if (b.tokens < 1)") },
      ],
    },
    {
      id: "sign-in",
      tab: "More sign-in tries",
      ask: "How many password guesses are safe?",
      situation: "Someone guessing a password now gets 11 tries in the first minute. It used to be 5.",
      show: { type: "count", unit: "tries", before: 5, after: 11, caption: "5 to start with, then one back every 10 seconds. For one address." },
      now: { do: "Keep 11, then 6 a minute", cost: "Easier on people who mistype, and on someone guessing." },
      options: [{ do: "Start with 3, one back every 20 seconds", cost: "6 in the first minute. Someone who mistypes three times has to wait." }],
      pick: 1,
      because: "You didn't ask to loosen sign-in, and 6 is close to the old 5.",
      steps: [
        { say: "Sign-in has its own bucket: 5 tries, 0.1 back a second.", value: "5 and 0.1", ...burstAt(AUTH, "router.use") },
        { say: "Time since the last try is turned into new tries.", value: "10 seconds gives 1", ...burstAt(LIMITER, "const refill", 1) },
      ],
    },
    {
      id: "old-settings",
      tab: "Missing settings",
      ask: "What if a project uses the old settings?",
      situation: "The settings were renamed. A JavaScript project that still passes the old names gets no limit at all, and no error.",
      show: {
        type: "table",
        head: ["What it passes", "Before", "After"],
        rows: [
          ["max: 100\nwindowMs: 60000", "101st refused", "Never refused"],
          ["capacity: 20\nrefillPerSec: 5", "Not supported", "21st refused"],
        ],
      },
      now: { do: "Keep it", cost: "Safe only if every project uses TypeScript, which catches the old names." },
      options: [{ do: "Stop with an error when a setting is missing", cost: "An outdated project won't start until it's updated." }],
      pick: 1,
      because: "A limiter that quietly does nothing is worse than one that won't start.",
      steps: [
        { say: "The settings are read without checking they exist.", value: "capacity is undefined", ...burstAt(LIMITER, "const { capacity") },
        { say: "The sum with a missing number gives “not a number”.", value: "tokens is NaN", ...burstAt(LIMITER, "const refill", 1) },
        { say: "“Not a number” is never less than 1, so nothing is refused.", value: "NaN < 1 is false", ...burstAt(LIMITER, "if (b.tokens < 1)") },
      ],
    },
    {
      id: "memory",
      tab: "Memory keeps growing",
      ask: "When can we forget a client?",
      situation: "The old limiter cleared its list every minute. The new one keeps every address it has ever seen, until the server restarts.",
      example: "Assumes 40 new addresses a minute. That number is made up.",
      show: {
        type: "time",
        unit: "addresses kept",
        from: "Start",
        to: "1 hour",
        before: Array<number>(48).fill(40),
        after: minutes,
        beforeSay: "40 at most",
        afterSay: "2,400 and climbing",
      },
      now: { do: "Keep it", cost: "Fine if you restart often or have few visitors." },
      options: [{ do: "Forget clients whose bucket is full again", cost: "Adds a small clean-up every minute." }],
      pick: 1,
      because: "They'd start with a full bucket anyway, so nobody notices.",
      steps: [
        { say: "The list of buckets lives as long as the server.", value: "starts empty", ...burstAt(LIMITER, "const buckets") },
        { say: "Every address is added, and nothing removes it.", value: "one more entry", ...burstAt(LIMITER, "buckets.set") },
      ],
    },
  ],
  rest: [
    { say: "The changelog describes the new settings as version 2.0.0.", paths: ["CHANGELOG.md"] },
    { say: "The README's example and settings table use the new names.", paths: ["README.md"] },
    {
      say: "Search, uploads, invoices and webhooks moved to the new settings.",
      paths: ["src/routes/search.ts", "src/routes/uploads.ts", "src/routes/billing.ts", "src/routes/webhooks.ts"],
    },
    { say: "Tests cover a burst followed by a wait, and refilling over time.", paths: ["tests/limit.test.ts"] },
  ],
};

const fixes: Record<string, object> = {
  "burst-size": { was: "20 at once, 5 back a second", now: "100 at once, 1.7 back a second", ...fixedAt(SERVER, "app.use(limit") },
  "sign-in": { was: "11 tries in the first minute", now: "6 tries in the first minute", ...fixedAt(AUTH, "router.use") },
  "old-settings": {
    was: "Old settings switch the limit off",
    now: "Missing settings stop the server with an error",
    ...fixedAt(LIMITER, "if (!(capacity"),
  },
};
const moved = (p: (typeof burst.points)[number]) => ({
  ...p,
  steps: p.steps.map((s) => ({ ...s, ...fixedAt(s.path, s.path === LIMITER ? s.code.trim() : s.code.split("(")[0], s.lines[1] - s.lines[0]) })),
});
const burstFixed = {
  ...burst,
  brief: {
    ...burst.brief,
    how: burstHow(
      fixedAt,
      "Each client has a bucket of 100 requests, and every request takes one.",
      "It refills by 1.7 a second, close to the old 100 a minute.",
    ),
    show: { ...burst.brief.show, after: HALF_MINUTE.map((s) => s * 1.7), afterSay: "51 back in 30 seconds" },
  },
  points: burst.points.map((p) => (fixes[p.id] ? { ...moved(p), done: fixes[p.id] } : moved(p))),
};

const retryAt = quoting(stages.retry);
const retry = {
  title: "Tell clients when to retry",
  by: "author",
  briefOnly: true,
  brief: {
    asked: "When someone is blocked, tell them how long to wait.",
    delivered: "Blocked clients are now told how many seconds to wait.",
    how: [
      { say: "A blocked request carries a Retry-After header, rounded up to whole seconds.", ...retryAt(LIMITER, 'res.set("Retry-After"') },
      {
        say: "Waiting that long gets the next request through, unless the same client sends another one first.",
        ...retryAt(LIMITER, "if (b.tokens < 1)"),
      },
    ],
    state: "Not committed",
    show: { type: "text", before: "HTTP/1.1 429 Too Many Requests", after: "HTTP/1.1 429 Too Many Requests\nRetry-After: 1" },
  },
  rest: [{ say: "The README's tip mentions the new header.", paths: ["README.md"] }],
};

const gitIn =
  (root: string) =>
  (...args: string[]) =>
    execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();

function snapshot(root: string): string {
  const git = gitIn(root);
  const index = join(git("rev-parse", "--absolute-git-dir"), "moire-demo-index");
  const from = git("rev-parse", "--path-format=absolute", "--git-path", "index");
  copyFileSync(from, index);
  // Like cp -p: git trusts the index's own time to spot a file edited within the same second.
  utimesSync(index, statSync(from).atime, statSync(from).mtime);
  const run = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", env: { ...process.env, GIT_INDEX_FILE: index } }).trim();
  run("add", "-A");
  const tree = run("write-tree");
  rmSync(index);
  return tree;
}

const reviewsIn = (root: string) => join(root, ".git", "moire", "reviews");
const saveReview = (root: string, id: string, review: object) => {
  mkdirSync(reviewsIn(root), { recursive: true });
  writeFileSync(
    join(reviewsIn(root), `${id}.json`),
    JSON.stringify({ format: 1, id, worktree: gitIn(root)("rev-parse", "--show-toplevel"), ...review }, null, 2),
  );
};

export const REVIEWS = { proxy: "20260101-1000-proxy", burst: "20260101-1100-burst", retry: "20260101-1200-retry" };

export function makeDemoRepo(root: string, top: "burst" | "retry" = "retry") {
  mkdirSync(root, { recursive: true });
  const git = gitIn(root);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "demo@example.com");
  git("config", "user.name", "demo");
  git("config", "commit.gpgsign", "false");
  write(root, before);
  git("add", "-A");
  git("commit", "-qm", "fixed-window limiter");
  git("checkout", "-qb", "agent/token-bucket");
  const head = git("rev-parse", "HEAD");
  let [start, below]: (string | undefined)[] = [git("rev-parse", "HEAD^{tree}"), undefined];
  for (const [name, review] of Object.entries({ proxy, burst, ...(top === "retry" ? { retry } : {}) })) {
    write(root, stages[name as keyof typeof REVIEWS]);
    const end = snapshot(root);
    const id = REVIEWS[name as keyof typeof REVIEWS];
    saveReview(root, id, { head, start, end, after: below, ...review });
    [start, below] = [end, id];
  }
}

export function applyFixes(root: string) {
  write(root, stages.fixed);
  const was = JSON.parse(readFileSync(join(reviewsIn(root), `${REVIEWS.burst}.json`), "utf8")) as object;
  saveReview(root, REVIEWS.burst, {
    ...was,
    ...burstFixed,
    end: snapshot(root),
    updates: ["Bursts are back to 100, sign-in is tighter, and missing settings now stop the server."],
  });
}
