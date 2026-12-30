import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, readFile, readlink, rename, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setImmediate as breathe } from "node:timers/promises";
import { diffArrays } from "diff";
import { parseAnswers, parseReview, refKey, refsOf, REVIEW_ID, unmentioned } from "../shared/review";
import type { Answers, Block, CompareMode, Review, ReviewList, ShownReview } from "../shared/types";
import { commonDir, git, gitInput, literal, readBlob, readBlobs, sides, SIZE_LIMIT, tryGit } from "./git";
import { real } from "./launch";

const COMMIT_LIMIT = 500;
const EVIDENCE_LIMIT = 200;
const CACHE_LIMIT = 2000;
const AT_ONCE = 8;
const HASH = /^[0-9a-f]{40,64}$/;
const PICTURE = /^\w[\w.-]*\.(png|jpe?g|gif|webp)$/i;
const SYMLINK = "120000";
const SUBMODULE = "160000";

const readText = (path: string) => readFile(path, "utf8").catch(() => null);
// Git refuses a whole batch over one path that leaves the repo.
const inRepo = (path: string) => !/^([/\\]|[a-z]:)|\n/i.test(path) && !path.split("/").includes("..");
const isMissing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";
const nul = (out: string) => out.split("\0").filter(Boolean);
const moireDir = async (root: string) => join(await commonDir(root), "moire");

export async function picturePath(root: string, file: string): Promise<string | null> {
  return PICTURE.test(file) ? join(await moireDir(root), "media", file) : null;
}

// Trees and commits never change, so what's between two of them doesn't either.
const settled = new Map<string, Promise<unknown>>();
function once<T>(key: string[], work: () => Promise<T>): Promise<T> {
  const id = key.join("\0");
  const have = settled.get(id) as Promise<T> | undefined;
  if (have) return have;
  if (settled.size >= CACHE_LIMIT) settled.clear();
  const made = work();
  settled.set(id, made);
  made.catch(() => settled.delete(id));
  return made;
}

async function inTurns<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += AT_ONCE) out.push(...(await Promise.all(items.slice(i, i + AT_ONCE).map(work))));
  return out;
}

const namesBetween = (root: string, from: string, to: string) =>
  once(["names", root, from, to], async () => nul(await git(root, ["diff-tree", "-r", "--name-only", "--no-renames", "-z", from, to])));

const isAncestor = async (root: string, old: string, tip: string) => (await tryGit(root, ["merge-base", "--is-ancestor", old, tip])) !== null;
const exists = async (root: string, object: string) => (await tryGit(root, ["cat-file", "-e", object])) !== null;

interface Known {
  review: Review;
  problems: string[];
  files: string[];
  gone: boolean;
}

async function load(root: string): Promise<{ known: Known[]; broken: { id: string; error: string }[] }> {
  const dir = join(await moireDir(root), "reviews");
  const names = (await readdir(dir).catch(() => [])).filter((n) => n.endsWith(".json") && !n.endsWith(".answers.json"));
  const broken: { id: string; error: string }[] = [];
  const read = await inTurns(names.sort(), async (name): Promise<Known | null> => {
    const id = name.slice(0, -".json".length);
    const text = await readText(join(dir, name));
    if (text === null) return null;
    const parsed = REVIEW_ID.test(id) ? parseReview(text, id) : { error: "Its name should be letters, digits, dots and dashes." };
    if ("error" in parsed) {
      broken.push({ id, error: parsed.error });
      return null;
    }
    const { review } = parsed;
    const between = await namesBetween(root, review.start, review.end).catch(() => null);
    // Git deletes a snapshot nobody committed after about two weeks, and then the review's own words are all there is.
    const said = [...refsOf(review).filter((r) => !r.repo && !r.commit), ...review.fix, ...review.rest].flatMap((r) => ("paths" in r ? r.paths : r.path));
    return { ...parsed, files: between ?? [...new Set(said)].filter(inRepo), gone: !between || !(await exists(root, `${review.end}^{tree}`)) };
  });
  return { known: inStackOrder(read.filter((r) => r !== null)), broken };
}

function inStackOrder(known: Known[]): Known[] {
  const byId = new Map(known.map((k) => [k.review.id, k]));
  const out = new Set<Known>();
  const place = (k: Known, above: ReadonlySet<Known>) => {
    if (out.has(k) || above.has(k)) return;
    const below = k.review.after ? byId.get(k.review.after) : undefined;
    if (below) place(below, new Set([...above, k]));
    out.add(k);
  };
  known.forEach((k) => place(k, new Set()));
  return [...out];
}

const hashesOf = async (root: string, specs: string[]): Promise<(string | null)[]> => {
  if (!specs.length) return [];
  const out = (await gitInput(root, ["cat-file", "--batch-check=%(objectname) %(objectsize)"], specs.map((s) => `${s}\n`).join(""))).split("\n");
  return specs.map((_, i) => (/^[0-9a-f]{40,64} \d+$/.test(out[i]) ? out[i] : null));
};
const sizeOf = (found: string) => Number(found.split(" ")[1]);

// How many more or fewer times each line appears, so moved and reindented code isn't a change.
type Delta = Map<string, number>;
const linesOf = (buf: Buffer | null) =>
  !buf ? [] : buf.includes(0) ? [`\0${createHash("sha1").update(buf).digest("hex")}`] : buf.toString("utf8").split("\n");
function deltaOf(before: Buffer | null, after: Buffer | null): Delta {
  const out: Delta = new Map();
  const count = (buf: Buffer | null, by: number) => {
    for (const line of linesOf(buf).map((l) => l.trim())) if (/\w/.test(line)) out.set(line, (out.get(line) ?? 0) + by);
  };
  count(before, -1);
  count(after, 1);
  for (const [line, n] of out) if (!n) out.delete(line);
  return out;
}

// What the review changed, line by line. Files with no lines to compare, like a mode change, are left out.
const ownChange = (root: string, { review: r, files }: Known) =>
  once(["own", root, r.start, r.end], async () => {
    const read = await readSmall(
      root,
      files.flatMap((path) => [`${r.start}:${path}`, `${r.end}:${path}`]),
    );
    const all = files.map((path, i) => [path, deltaOf(read[2 * i], read[2 * i + 1])] as const).filter(([, delta]) => delta.size);
    // A brace or `return null;` turns up in anyone's commit, so they count only when there's nothing better.
    const tells = (line: string) => (line.match(/\w/g)?.length ?? 0) >= 12;
    const better = [1, -1].filter((sign) => all.some(([, delta]) => [...delta].some(([line, n]) => n * sign > 0 && tells(line))));
    const telling = all.map(([path, delta]) => [path, new Map([...delta].filter(([line, n]) => tells(line) || !better.includes(Math.sign(n))))] as const);
    return { all: new Map(all), telling: new Map(telling.filter(([, delta]) => delta.size)) };
  });

async function readSmall(root: string, specs: string[]): Promise<(Buffer | null)[]> {
  const found = await hashesOf(root, specs);
  const wanted = [...new Set(found.flatMap((f) => (f && sizeOf(f) <= SIZE_LIMIT ? [f.split(" ")[0]] : [])))];
  const blobs = await readBlobs(root, wanted);
  const byHash = new Map(wanted.map((hash, i) => [hash, blobs[i]]));
  return found.map((f) => (f && byHash.get(f.split(" ")[0])) || null);
}

function shareOf(own: ReadonlyMap<string, Delta>, other: ReadonlyMap<string, Delta>): { added: number; all: number; lines: number } {
  const [has, total] = [
    { added: 0, removed: 0 },
    { added: 0, removed: 0 },
  ];
  for (const [path, delta] of own)
    for (const [line, n] of delta) {
      const kind = n > 0 ? "added" : "removed";
      const there = other.get(path)?.get(line) ?? 0;
      total[kind] += Math.abs(n);
      if (there * n > 0) has[kind] += Math.min(Math.abs(n), Math.abs(there));
    }
  const all = (has.added + has.removed) / Math.max(1, total.added + total.removed);
  return { added: total.added ? has.added / total.added : all, all, lines: total.added ? has.added : has.removed };
}

// A lockfile's whole history is too much to hold at once, or to compare without letting the app answer in between.
async function* changesIn(root: string, commits: string[], paths: string[]): AsyncGenerator<[sha: string, changed: Map<string, Delta>]> {
  for (let i = 0; i < commits.length; i += AT_ONCE) {
    const some = commits.slice(i, i + AT_ONCE);
    const blobs = await readSmall(
      root,
      some.flatMap((sha) => paths.flatMap((path) => [`${sha}^:${path}`, `${sha}:${path}`])),
    );
    for (const [c, sha] of some.entries()) {
      const changed = new Map<string, Delta>();
      for (const [f, path] of paths.entries()) {
        const from = 2 * (c * paths.length + f);
        await breathe();
        changed.set(path, blobs[from] === blobs[from + 1] ? new Map() : deltaOf(blobs[from], blobs[from + 1]));
      }
      yield [sha, changed];
    }
  }
}

// All that's left of a deleted snapshot is the code the review quotes.
function quotedIn(review: Review): Map<string, Delta> {
  const out = new Map<string, Delta>();
  for (const { path, code, repo, commit } of refsOf(review)) {
    const line = code.trim().split("\n")[0].trim();
    if (!repo && !commit && inRepo(path) && /\w/.test(line)) out.set(path, (out.get(path) ?? new Map<string, number>()).set(line, 1));
  }
  return out;
}

interface Landing {
  sha: string;
  exact: boolean;
}

const LEAST_SHARE = 0.1;

// `home` is where the review's own worktree is now, or null when that's gone.
function landing(root: string, known: Known, tip: string, home: string | null): Promise<Landing | null> {
  const { review: r, files, gone } = known;
  return once(["landing", root, r.id, r.start, r.end, r.head ?? "", tip, home ?? ""], async () => {
    if (!files.length) return null;
    const head = r.head && (await exists(root, `${r.head}^{commit}`)) ? r.head : null;
    const touching = async (to: string, ...flags: string[]) =>
      (
        await gitInput(
          root,
          ["rev-list", "--reverse", "--full-history", `-n${COMMIT_LIMIT}`, ...flags, "--stdin"],
          [head ? `${head}..${to}` : to, "--", ...literal(files), ""].join("\n"),
        )
      )
        .split("\n")
        .filter(Boolean);
    const commits = await touching(tip);
    if (!commits.length) return null;
    const single = (await touching(tip, "--no-merges")).slice(-EVIDENCE_LIMIT);
    if (gone) {
      const quoted = quotedIn(known.review);
      let [best, most] = [null as string | null, 0];
      for await (const [sha, changed] of changesIn(root, single, [...quoted.keys()])) {
        const { lines } = shareOf(quoted, changed);
        if (lines > most) [best, most] = [sha, lines];
      }
      if (!best && (commits.length > 1 || !head || !(await isAncestor(root, head, tip)))) return null;
      const touched = new Set(head ? await namesBetween(root, head, tip) : files);
      return { sha: best ?? commits[0], exact: files.every((path) => touched.has(path)) };
    }

    const plain = files.filter((path) => !path.includes("\n"));
    const at = await hashesOf(
      root,
      [r.end, ...commits].flatMap((rev) => plain.map((path) => `${rev}:${path}`)),
    );
    const n = plain.length;
    for (let i = 1; i <= commits.length; i++) if (plain.every((_, f) => at[i * n + f] === at[f])) return { sha: commits[i - 1], exact: true };

    const { telling: own } = await ownChange(root, known);
    const mine = new Set(home ? await touching(home, "--no-merges") : []);
    const paths = [...own.keys()].filter((path) => !path.includes("\n"));
    let [best, most] = [null as string | null, 0];
    for await (const [sha, changed] of changesIn(root, single, paths)) {
      const share = shareOf(own, changed);
      // Someone else replacing the same old lines, or sharing one new one, proves nothing.
      const theirs = share.lines > 1 || share.added >= 0.5 ? share.added : 0;
      const score = mine.has(sha) ? Math.max(share.added, share.all) : theirs;
      if (score >= LEAST_SHARE && score > most) [best, most] = [sha, score];
    }
    return best ? { sha: best, exact: false } : null;
  });
}

const samePlace = (a: string, b: string) => {
  const [x, y] = [real(resolve(a)), real(resolve(b))];
  return process.platform === "win32" ? x.toLowerCase() === y.toLowerCase() : x === y;
};

async function worktreeHeads(root: string): Promise<{ path: string; head: string }[]> {
  return (await git(root, ["worktree", "list", "--porcelain"])).split("\n\n").flatMap((entry) => {
    const [path, head] = ["worktree ", "HEAD "].map((name) =>
      entry
        .split("\n")
        .find((l) => l.startsWith(name))
        ?.slice(name.length),
    );
    // A branch with no commits yet has a head of all zeros.
    return path && head && !/^0+$/.test(head) ? [{ path, head }] : [];
  });
}

async function landedAt(root: string, k: Known, tip: string, heads: { path: string; head: string }[]): Promise<string | null> {
  const home = k.review.worktree ? heads.find((w) => samePlace(w.path, k.review.worktree!)) : undefined;
  return (await landing(root, k, tip, home?.head ?? null))?.sha ?? null;
}

async function uncommitted(root: string, known: Known[]): Promise<Known[]> {
  const elsewhere = known.filter((k) => k.review.worktree && !samePlace(k.review.worktree, root));
  // Written in a container, or before the folder was renamed.
  const astray = new Set(await inTurns(elsewhere, async (k) => ((await stat(k.review.worktree!).catch(() => null)) ? null : k)));
  const mine = known.filter((k) => !elsewhere.includes(k) || astray.has(k));
  if (!mine.length) return [];
  const [head, status] = await Promise.all([
    tryGit(root, ["rev-parse", "-q", "--verify", "HEAD^{commit}"]),
    git(root, ["status", "--porcelain", "-z", "--no-renames", "--untracked-files=all"]),
  ]);
  const dirty = new Set(nul(status).map((entry) => entry.slice(3)));
  const at = await inTurns(mine, async (k) => (head ? landing(root, k, head, head) : null));
  const waits = await inTurns(mine, async (k) => {
    const left = k.files.filter((path) => dirty.has(path));
    if (!left.length || at[mine.indexOf(k)]?.exact || (astray.has(k) && k.gone)) return false;
    // With no commit since, it can only have been edited, however much.
    const waiting = !astray.has(k) && !at[mine.indexOf(k)] && (k.review.head ?? null) === (head ?? null);
    return k.gone || waiting || (await anyLeft(root, k, left, head, astray.has(k)));
  });
  const shown = mine.filter((_, i) => waits[i]);
  // The one on top may have rewritten every line of the one below.
  const below = new Set(shown.flatMap((k) => withBelow(mine, k)).filter((k) => !at[mine.indexOf(k)] && k.files.some((path) => dirty.has(path))));
  return mine.filter((k) => shown.includes(k) || below.has(k));
}

// Whether some of what the review changed is still on disk and not in HEAD.
async function anyLeft(root: string, k: Known, dirty: string[], head: string | null, astray: boolean): Promise<boolean> {
  const { all, telling } = await ownChange(root, k);
  const own = new Map([...all].map(([path, delta]) => [path, telling.get(path) ?? delta]));
  if (dirty.some((path) => !own.has(path)) && !dirty.some((path) => own.has(path))) return !astray;
  const paths = dirty.filter((path) => own.has(path) && !path.includes("\n"));
  const committed = head
    ? await readSmall(
        root,
        paths.map((path) => `${head}:${path}`),
      )
    : [];
  const changed = await inTurns(paths, async (path) => [path, deltaOf(committed[paths.indexOf(path)] ?? null, await onDisk(join(root, path)))] as const);
  const share = shareOf(own, new Map(changed));
  // Other work can remove the same lines, so a review from who knows where has to share new ones.
  return (astray ? share.added : share.all) > 0;
}

async function onDisk(path: string): Promise<Buffer | null> {
  const st = await lstat(path).catch(() => null);
  if (st?.isSymbolicLink()) return Buffer.from(await readlink(path));
  return st?.isFile() && st.size <= SIZE_LIMIT ? readFile(path).catch(() => null) : null;
}

const withBelow = (known: Known[], k: Known): Known[] => {
  const out: Known[] = [];
  for (let id = k.review.after; id; id = out.at(-1)?.review.after) {
    const below = known.find((b) => b.review.id === id);
    if (!below || out.includes(below)) break;
    out.push(below);
  }
  return out;
};

type Entries = Map<string, { mode: string; hash: string }>;
const entriesOf = (root: string, tree: string): Promise<Entries> =>
  once(["entries", root, tree], async () => {
    const out = nul(await git(root, ["ls-tree", "-r", "-z", "--full-tree", tree]));
    return new Map(
      out.map((line) => {
        const [mode, , hash] = line.slice(0, line.indexOf("\t")).split(" ");
        return [line.slice(line.indexOf("\t") + 1), { mode, hash }];
      }),
    );
  });

const hashed = new Map<string, { stamp: string; hash: string }>();

async function hashFiles(root: string, paths: string[]): Promise<(string | undefined)[]> {
  const hash = async (some: string[]) => (await gitInput(root, ["hash-object", "--stdin-paths"], some.map((path) => `${path}\n`).join(""))).split("\n");
  // One file git can't read fails the whole batch.
  return hash(paths).catch(() => inTurns(paths, async (path) => (await hash([path]).catch(() => []))[0]));
}

async function differsOnDisk(root: string, end: string, files: string[]): Promise<Map<string, string>> {
  const entries = await entriesOf(root, end);
  const differs = new Map<string, string>();
  const unread: { path: string; stamp: string }[] = [];
  const check = (path: string, hash: string) => entries.get(path)?.hash !== hash && differs.set(path, hash);
  await inTurns(files, async (path) => {
    const entry = entries.get(path);
    if (entry?.mode === SUBMODULE) return;
    const st = await lstat(join(root, path)).catch(() => null);
    if (!st) return void (entry && differs.set(path, ""));
    if (st.isSymbolicLink() || entry?.mode === SYMLINK) {
      const target = Buffer.from(st.isSymbolicLink() ? await readlink(join(root, path)) : ((await readText(join(root, path))) ?? ""));
      const algorithm = end.length === 64 ? "sha256" : "sha1";
      return void check(path, createHash(algorithm).update(`blob ${target.length}\0`).update(target).digest("hex"));
    }
    if (!st.isFile() || path.includes("\n")) return void differs.set(path, `${st.size}:${st.mtimeMs}`);
    const stamp = `${st.size}:${st.mtimeMs}:${st.ino}`;
    const have = hashed.get(`${root}\0${path}`);
    if (have?.stamp === stamp) check(path, have.hash);
    else unread.push({ path, stamp });
  });
  if (unread.length) {
    const hashes = await hashFiles(
      root,
      unread.map((u) => u.path),
    );
    if (hashed.size > CACHE_LIMIT * 10) hashed.clear();
    unread.forEach(({ path, stamp }, i) => {
      const hash = hashes[i];
      if (!hash) return differs.set(path, stamp);
      hashed.set(`${root}\0${path}`, { stamp, hash });
      check(path, hash);
    });
  }
  return differs;
}

async function badRefs(root: string, { review, gone }: Known): Promise<Record<string, string>> {
  const refs = refsOf(review).filter((r) => !r.repo);
  const readable = refs.filter((r) => inRepo(r.path));
  const read = await readBlobs(
    root,
    readable.map((r) => `${r.commit ?? review.end}:${r.path}`),
  );
  const blobs = refs.map((r) => read[readable.indexOf(r)] ?? null);
  const why = (i: number) => {
    const { path, lines, code } = refs[i];
    if (!inRepo(path)) return `${path} is outside this repo.`;
    if (!blobs[i]) return gone ? "Git has deleted this snapshot, so its code is no longer available." : `${path} isn't in the version this review covers.`;
    if (!code.trim()) return "The review doesn't quote this line, so check it's the right one.";
    const line = blobs[i].toString("utf8").split("\n")[lines[0] - 1];
    return line?.trim() === code.trim().split("\n")[0].trim() ? null : "The review quotes a different line here, so this may be the wrong place.";
  };
  return Object.fromEntries(refs.flatMap((r, i) => (why(i) ? [[refKey(r), why(i)!]] : [])));
}

async function picturesOf(root: string, review: Review): Promise<Record<string, number>> {
  const blocks: (Block | undefined)[] = [...review.brief.show, ...review.points.map((p) => p.show)];
  const files = blocks.flatMap((b) => (b?.type === "pictures" ? [b.before, b.after] : [])).filter((f) => f !== undefined);
  const taken = await Promise.all(
    files.map(async (file) => {
      const path = await picturePath(root, file);
      return [file, (path && (await stat(path).catch(() => null))?.mtimeMs) || 0] as const;
    }),
  );
  return Object.fromEntries(taken);
}

async function show(root: string, all: Known[], k: Known, at: string | null): Promise<ShownReview> {
  const { review, files, gone, problems } = k;
  const { answers, unreadAnswers } = await readAnswers(root, review.id);
  const above = new Set(all.filter((other) => withBelow(all, other).includes(k)).flatMap((other) => other.files));
  const own = files.filter((path) => !above.has(path));
  const covered = new Set(files);
  const drift = async () => {
    if (gone) return new Map<string, string>();
    if (!at) return differsOnDisk(root, review.end, own);
    const [differs, entries] = await Promise.all([namesBetween(root, review.end, at), entriesOf(root, at)]);
    return new Map(differs.map((path) => [path, entries.get(path)?.hash ?? ""]));
  };
  const looked = answers.looked?.end;
  const [drifted, since, bad, pictures, name] = await Promise.all([
    drift(),
    looked && looked !== review.end ? namesBetween(root, looked, review.end).catch(() => []) : [],
    badRefs(root, k),
    picturesOf(root, review),
    at ? git(root, ["log", "-1", "--format=%h%x1f%s", at]) : null,
  ]);
  const silent = gone ? [] : unmentioned(review, files);
  const missing = silent.filter((path) => drifted.get(path) === "");
  // A stray file that got into the snapshot and was thrown away again isn't an edit to the work.
  const before = missing.length ? await entriesOf(root, review.start) : null;
  for (const path of missing) if (!before!.has(path)) drifted.delete(path);
  const [short, subject] = name?.trim().split("\x1f") ?? [];
  return {
    review,
    answers,
    unreadAnswers,
    problems,
    files,
    unmentioned: silent,
    drifted: own.filter((path) => drifted.has(path)),
    versions: Object.fromEntries(own.flatMap((path) => (drifted.has(path) ? [[path, drifted.get(path)!]] : []))),
    sinceLooked: since.filter((path) => covered.has(path)),
    badRefs: bad,
    pictures,
    gone,
    ...(at ? { commit: { sha: at, short, subject: subject ?? "" } } : {}),
  };
}

export async function readReviews(root: string, mode: CompareMode): Promise<ReviewList> {
  const { known, broken } = await load(root);
  if (mode.kind !== "commit" && mode.kind !== "branches") {
    const shown = await uncommitted(root, known);
    return { broken, reviews: (await Promise.all(shown.map((k) => show(root, known, k, null)))).reverse() };
  }
  if (!known.length) return { reviews: [], broken: [] };
  const [{ a, b }, heads, head] = await Promise.all([sides(root, mode), worktreeHeads(root), tryGit(root, ["rev-parse", "-q", "--verify", "HEAD^{commit}"])]);

  if (mode.kind === "commit") {
    const sha = b.rev!;
    const tip = head && (await isAncestor(root, sha, head)) ? head : sha;
    const at = await inTurns(known, (k) => landedAt(root, k, tip, heads));
    const landed = known.filter((_, i) => at[i] === sha);
    const below = landed.flatMap((k) => withBelow(known, k)).filter((k) => at[known.indexOf(k)] === null);
    const shown = known.filter((k) => landed.includes(k) || below.includes(k));
    return { reviews: (await Promise.all(shown.map((k) => show(root, known, k, sha)))).reverse(), broken: [] };
  }

  const tip = b.rev ?? head;
  if (!tip) return { reviews: [], broken: [] };
  const order = new Map(
    (await git(root, ["rev-list", "--reverse", `-n${COMMIT_LIMIT}`, `${a.rev}..${tip}`])).split("\n").flatMap((sha, i) => (sha ? [[sha, i] as const] : [])),
  );
  const at = await inTurns(known, (k) => landedAt(root, k, tip, heads));
  const loose = b.kind === "worktree" ? await uncommitted(root, known) : [];
  // One the review above rewrote whole landed nowhere itself, so it goes where that one did.
  known.forEach((k, i) => {
    if (at[i] && order.has(at[i])) for (const below of withBelow(known, k)) at[known.indexOf(below)] ??= at[i];
  });
  const shown = known
    .map((k, i) => ({ k, sha: loose.includes(k) ? null : at[i] }))
    .filter(({ k, sha }) => (sha ? order.has(sha) : loose.includes(k)))
    .sort((x, y) => (x.sha === y.sha ? 0 : !x.sha ? 1 : !y.sha ? -1 : order.get(x.sha)! - order.get(y.sha)!));
  return { reviews: (await Promise.all(shown.map(({ k, sha }) => show(root, known, k, sha)))).reverse(), broken: [] };
}

async function answersPath(root: string, id: string): Promise<string> {
  return join(await moireDir(root), "reviews", `${id}.answers.json`);
}

// Taking a file that can't be read for one with no answers would save over what's in it.
async function readAnswers(root: string, id: string): Promise<{ answers: Answers; unreadAnswers?: string }> {
  const path = await answersPath(root, id);
  try {
    const text = await readFile(path, "utf8");
    JSON.parse(text);
    return { answers: parseAnswers(text) };
  } catch (e) {
    return { answers: parseAnswers(null), ...(isMissing(e) ? {} : { unreadAnswers: `${path} (${(e as Error).message})` }) };
  }
}

// Agents look for this folder to know the owner reads their reviews here.
export async function makeReviewFolder(root: string): Promise<void> {
  await mkdir(join(await moireDir(root), "reviews"), { recursive: true });
}

const saving = new Map<string, Promise<void>>();

export async function saveAnswers(root: string, id: string, answers: Answers): Promise<void> {
  if (!REVIEW_ID.test(id)) throw new Error("That isn't a review");
  const path = await answersPath(root, id);
  const text = JSON.stringify(parseAnswers(JSON.stringify(answers)), null, 2) + "\n";
  const write = (saving.get(path) ?? Promise.resolve()).then(async () => {
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(`${path}.${process.pid}.tmp`, text);
    await rename(`${path}.${process.pid}.tmp`, path);
  });
  const tail = write.catch(() => {});
  saving.set(path, tail);
  void tail.then(() => saving.get(path) === tail && saving.delete(path));
  return write;
}

export async function reviewedFile(root: string, rev: string, path: string): Promise<string | null> {
  const buf = HASH.test(rev) ? await readBlob(root, { kind: "commit", rev, label: "" }, path, SIZE_LIMIT) : null;
  return !buf || buf.includes(0) ? null : buf.toString("utf8");
}

// The review's code is from its snapshot, and an editor opens the file as it is now.
export async function lineNow(root: string, rev: string, path: string, line: number): Promise<number> {
  const now = await readBlob(root, { kind: "worktree", label: "" }, path, SIZE_LIMIT);
  if (!now) throw new Error(`${path} isn't in the working tree anymore`);
  const then = await reviewedFile(root, rev, path);
  if (then === null) return line;
  const lines = (text: string) => text.split(/\r?\n/);
  let [oldNo, newNo] = [1, 1];
  for (const part of diffArrays(lines(then), lines(now.toString("utf8")), { timeout: 1000 }) ?? []) {
    const n = part.value.length;
    if (!part.added && line < oldNo + n) return part.removed ? newNo : newNo + line - oldNo;
    if (!part.added) oldNo += n;
    if (!part.removed) newNo += n;
  }
  return line;
}
