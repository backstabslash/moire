import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { NO_ANSWERS } from "../shared/review";
import type { CompareMode } from "../shared/types";
import { lineNow, readReviews, reviewedFile, saveAnswers } from "./reviews";
import { makeRepo, type Repo, seed, tempDir, WIN } from "./test-repo";

const ALL: CompareMode = { kind: "all" };
const A = "one\ntwo\nthree\n";

// The commands the skill gives agents, so a change to one has to work with the other.
function snapshot(r: Repo) {
  const index = join(tempDir("moire-index-"), "index");
  const from = r.git("rev-parse", "--path-format=absolute", "--git-path", "index");
  copyFileSync(from, index);
  // Like cp -p: git trusts the index's own time to spot a file edited within the same second.
  utimesSync(index, statSync(from).atime, statSync(from).mtime);
  const git = (...args: string[]) => execFileSync("git", ["-C", r.root, ...args], { encoding: "utf8", env: { ...process.env, GIT_INDEX_FILE: index } }).trim();
  git("add", "-A");
  return git("write-tree");
}

const save = (r: Repo, id: string, review: object | string) => {
  const dir = join(r.root, ".git", "moire", "reviews");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${id}.json`), typeof review === "string" ? review : JSON.stringify(review));
};

function review(r: Repo, id: string, extra: Record<string, unknown> = {}) {
  const head = r.git("rev-parse", "HEAD");
  const end = snapshot(r);
  const made = {
    format: 1,
    title: id,
    worktree: r.root,
    head,
    start: r.git("rev-parse", "HEAD^{tree}"),

    end,
    brief: { delivered: id },
    ...extra,
  };
  save(r, id, made);
  return made;
}

const ids = async (r: Repo, mode: CompareMode = ALL) => (await readReviews(r.root, mode)).reviews.map((s) => s.review.id);
const commitMode = (sha: string): CompareMode => ({ kind: "commit", sha });

describe("uncommitted reviews", () => {
  it("shows stacked reviews newest first, and leaves the index alone", async () => {
    const r = seed({ "a.txt": A }, { "a.txt": "ONE\ntwo\nthree\n" });
    const one = review(r, "1-one");
    r.write("b.txt", "new\n");
    review(r, "2-two", { start: one.end, after: "1-one" });
    expect(r.git("diff", "--cached", "--name-only")).toBe("");
    const { reviews } = await readReviews(r.root, ALL);
    expect(reviews.map((s) => [s.review.id, s.files, s.drifted])).toEqual([
      ["2-two", ["b.txt"], []],
      ["1-one", ["a.txt"], []],
    ]);
  });

  it("lists files edited since, but not ones a review above covers", async () => {
    const r = seed({ "a.txt": A, "b.txt": A }, { "a.txt": "1\n", "b.txt": "1\n" });
    const one = review(r, "1-one");
    r.write("a.txt", "2\n");
    review(r, "2-two", { start: one.end, after: "1-one" });
    r.write("b.txt", "2\n");
    const { reviews } = await readReviews(r.root, ALL);
    expect(reviews.map((s) => s.drifted)).toEqual([[], ["b.txt"]]);
    r.write("a.txt", "3\n");
    expect((await readReviews(r.root, ALL)).reviews.map((s) => s.drifted)).toEqual([["a.txt"], ["b.txt"]]);
  });

  it("notices a covered file that was deleted, and a review of a deletion", async () => {
    const r = seed({ "a.txt": A, "b.txt": A }, { "a.txt": "1\n" });
    rmSync(join(r.root, "b.txt"));
    review(r, "one");
    expect((await readReviews(r.root, ALL)).reviews[0]).toMatchObject({ files: ["a.txt", "b.txt"], drifted: [] });
    rmSync(join(r.root, "a.txt"));
    r.write("b.txt", A);
    r.write("c.txt", A);
    expect((await readReviews(r.root, ALL)).reviews[0].drifted).toEqual(["a.txt", "b.txt"]);
  });

  it("hides a review once its changes are thrown away, and another worktree's always", async () => {
    const r = seed({ "a.txt": A }, { "a.txt": "1\n" });
    review(r, "mine");
    const elsewhere = join(tempDir("moire-side-"), "side");
    r.git("worktree", "add", "-q", "-b", "side", elsewhere);
    review(r, "theirs", { worktree: elsewhere });
    expect(await ids(r)).toEqual(["mine"]);
    r.git("checkout", "a.txt");
    expect(await ids(r)).toEqual([]);
  });

  it("shows a review written before the folder moved, but not one for other work in the same file", async () => {
    const r = seed({ "a.txt": A }, { "a.txt": "a line only this work has\n" });
    review(r, "one", { worktree: "/workspaces/app" });
    expect(await ids(r)).toEqual(["one"]);
    r.write("a.txt", "something else entirely\n");
    expect(await ids(r)).toEqual([]);
  });

  it.skipIf(WIN || process.getuid?.() === 0)("keeps every review when git can't read one file", async () => {
    const r = seed({ "a.txt": A, "b.txt": A }, { "a.txt": "1\n", "b.txt": "1\n" });
    review(r, "one");
    chmodSync(join(r.root, "b.txt"), 0);
    const { reviews } = await readReviews(r.root, ALL);
    chmodSync(join(r.root, "b.txt"), 0o644);
    expect(reviews.map((s) => [s.review.id, s.drifted])).toEqual([["one", ["b.txt"]]]);
  });

  it("reports a file it can't read instead of dropping it", async () => {
    const r = seed({ "a.txt": A });
    save(r, "bad", "{");
    const { broken } = await readReviews(r.root, ALL);
    expect(broken).toEqual([{ id: "bad", error: expect.stringContaining("isn't valid JSON") as string }]);
  });
});

describe("landing in commits", () => {
  it("moves to the commit whose files match, with the reviews it stacks on", async () => {
    const r = seed({ "a.txt": A }, { "a.txt": "1\n" });
    const one = review(r, "1-one");
    r.write("a.txt", "2\n");
    review(r, "2-two", { start: one.end, after: "1-one" });
    const sha = r.commit("both");
    r.write("a.txt", "3\n");
    expect(await ids(r)).toEqual([]);
    const { reviews } = await readReviews(r.root, commitMode(sha));
    expect(reviews.map((s) => [s.review.id, s.drifted, s.commit?.subject])).toEqual([
      ["2-two", [], "both"],
      ["1-one", [], "both"],
    ]);
  });

  it("lands on an edited commit and says which files differ", async () => {
    const r = seed({ "a.txt": A, "b.txt": A }, { "a.txt": "1\n", "b.txt": "1\n" });
    review(r, "one");
    r.write("b.txt", "edited\n");
    const sha = r.commit("edited first");
    expect((await readReviews(r.root, commitMode(sha))).reviews[0].drifted).toEqual(["b.txt"]);
    r.write("a.txt", "later\n");
    expect(await ids(r)).toEqual([]);
  });

  it("waits in uncommitted while part of it is still uncommitted, then lands on the commit that finishes it", async () => {
    const r = seed({ "a.txt": A, "b.txt": A }, { "a.txt": "1\n", "b.txt": "1\n" });
    review(r, "one");
    r.git("add", "a.txt");
    r.git("commit", "-qm", "half");
    const half = r.git("rev-parse", "HEAD");
    expect(await ids(r)).toEqual(["one"]);
    expect(await ids(r, commitMode(half))).toEqual(["one"]);
    const rest = r.commit("rest");
    expect(await ids(r)).toEqual([]);
    expect(await ids(r, commitMode(rest))).toEqual(["one"]);
    expect(await ids(r, commitMode(half))).toEqual([]);
  });

  it("follows an amend and a rebase", async () => {
    const r = seed({ "a.txt": A, "z.txt": A }, { "a.txt": "1\n" });
    review(r, "one");
    r.commit("first");
    r.git("commit", "-q", "--amend", "-m", "reworded");
    expect(await ids(r, commitMode("HEAD"))).toEqual(["one"]);
    r.git("checkout", "-qb", "other", r.head);
    r.write("z.txt", "z\n");
    r.commit("elsewhere");
    r.git("checkout", "-q", "main");
    r.git("rebase", "-q", "other");
    expect(await ids(r, commitMode("HEAD"))).toEqual(["one"]);
    expect(await ids(r, commitMode("HEAD^"))).toEqual([]);
  });

  it("shows a commit's reviews while one's worktree is on a branch with no commits", async () => {
    const r = seed({ "a.txt": A }, { "a.txt": "a line only this work has\n" });
    review(r, "one");
    r.write("a.txt", "a line only this work has\nand one more line\n");
    const sha = r.commit("edited first");
    r.git("checkout", "-q", "--orphan", "fresh");
    expect(await ids(r, commitMode(sha))).toEqual(["one"]);
  });

  it("doesn't pin a worktree's review on somebody else's commit to the same file", async () => {
    const r = seed({ "a.txt": A });
    const side = join(tempDir("moire-side-"), "side");
    r.git("worktree", "add", "-q", "-b", "side", side);
    r.write("a.txt", "side\n");
    review(r, "side", { worktree: side });
    r.write("a.txt", "different\n");
    const sha = r.commit("main's own");
    expect(await ids(r, commitMode(sha))).toEqual([]);
  });

  it("shows a branch's reviews by commit, with uncommitted ones on top", async () => {
    const r = seed({ "a.txt": A, "b.txt": A });
    r.git("checkout", "-qb", "feature");
    r.write("a.txt", "1\n");
    review(r, "z-first");
    r.commit("first");
    r.write("b.txt", "1\n");
    review(r, "a-second");
    r.commit("second");
    r.write("c.txt", "1\n");
    review(r, "m-loose");
    const branch: CompareMode = { kind: "branches", base: "main", head: "HEAD" };
    expect(await ids(r, branch)).toEqual(["a-second", "z-first"]);
    expect(await ids(r, { ...branch, worktree: true })).toEqual(["m-loose", "a-second", "z-first"]);
  });
});

describe("telling whose changes a commit holds", () => {
  const lines = (edits: Record<number, string> = {}) => Array.from({ length: 30 }, (_, i) => edits[i] ?? `line ${i}`).join("\n") + "\n";

  it("keeps a review in uncommitted until its last hunk is committed", async () => {
    const r = seed({ "a.txt": lines() }, { "a.txt": lines({ 2: "first hunk", 25: "second hunk" }) });
    review(r, "one");
    r.write("a.txt", lines({ 2: "first hunk" }));
    const half = r.commit("half");
    r.write("a.txt", lines({ 2: "first hunk", 25: "second hunk" }));
    expect(await ids(r)).toEqual(["one"]);
    expect(await ids(r, commitMode(half))).toEqual(["one"]);
    const rest = r.commit("rest");
    expect(await ids(r)).toEqual([]);
    expect(await ids(r, commitMode(rest))).toEqual(["one"]);
  });

  it("stays with your work when a colleague's commit to the same file is pulled in under it", async () => {
    const r = seed({ "a.txt": lines() }, { "a.txt": lines({ 2: "my change" }) });
    review(r, "mine");
    r.write("a.txt", lines({ 25: "their change" }));
    const theirs = r.commit("theirs");
    r.write("a.txt", lines({ 2: "my change", 25: "their change" }));
    expect(await ids(r)).toEqual(["mine"]);
    expect(await ids(r, commitMode(theirs))).toEqual([]);
    const mine = r.commit("mine");
    expect(await ids(r)).toEqual([]);
    expect(await ids(r, commitMode(theirs))).toEqual([]);
    expect(await ids(r, commitMode(mine))).toEqual(["mine"]);
  });

  it("follows a rebase over a change to the same file", async () => {
    const r = seed({ "a.txt": lines() });
    r.git("checkout", "-qb", "feature");
    r.write("a.txt", lines({ 2: "my change" }));
    review(r, "mine");
    r.commit("mine");
    r.git("checkout", "-q", "main");
    r.write("a.txt", lines({ 25: "their change" }));
    r.commit("theirs");
    r.git("checkout", "-q", "feature");
    r.git("rebase", "-q", "main");
    expect(await ids(r, { kind: "branches", base: "main", head: "HEAD" })).toEqual(["mine"]);
    expect(await ids(r, commitMode("main"))).toEqual([]);
  });

  it("shows on a squashed commit while the worktree it was written in still exists", async () => {
    const r = seed({ "a.txt": lines() });
    const side = join(tempDir("moire-side-"), "side");
    r.git("worktree", "add", "-q", "-b", "side", side);
    const inSide = (...args: string[]) => execFileSync("git", ["-C", side, ...args], { encoding: "utf8" }).trim();
    writeFileSync(join(side, "a.txt"), lines({ 2: "side change" }));
    inSide("commit", "-qam", "side");
    review(r, "side", { worktree: side, end: inSide("rev-parse", "HEAD^{tree}") });
    r.write("a.txt", lines({ 25: "main moved on" }));
    r.commit("main moved on");
    r.git("merge", "-q", "--squash", "side");
    const squashed = r.commit("squashed");
    expect(await ids(r, commitMode(squashed))).toEqual(["side"]);
  });

  it("comes back to uncommitted for a fix made after its commit", async () => {
    const r = seed({ "a.txt": lines() }, { "a.txt": lines({ 2: "limit 11" }) });
    const start = r.git("rev-parse", "HEAD^{tree}");
    review(r, "one");
    r.commit("task");
    expect(await ids(r)).toEqual([]);
    r.write("a.txt", lines({ 2: "limit 6" }));
    review(r, "one", { head: r.head, start, updates: ["6 now"] });
    expect(await ids(r)).toEqual(["one"]);
    const fix = r.commit("fix");
    expect(await ids(r)).toEqual([]);
    expect(await ids(r, commitMode(fix))).toEqual(["one"]);
  });

  it("ignores a stock line it shares with someone else's commit, or with your later work", async () => {
    const mine = lines({ 2: "const mine = await readTheLimit();\nreturn null;" });
    const r = seed({ "a.txt": lines() }, { "a.txt": mine });
    review(r, "side", { worktree: join(r.root, "..", "elsewhere") });
    r.write("a.txt", lines({ 25: "return null;" }));
    expect(await ids(r, commitMode(r.commit("theirs")))).toEqual([]);

    r.write("a.txt", mine);
    review(r, "one", { head: r.git("rev-parse", "HEAD") });
    r.write("a.txt", `${mine}tweaked\n`);
    r.commit("mine");
    expect(await ids(r)).toEqual([]);
    r.write("a.txt", `return null;\n${mine}tweaked\n`);
    expect(await ids(r)).toEqual([]);
  });

  it("finds its commit by the code it quotes once git has deleted the snapshot", async () => {
    const r = seed({ "a.txt": lines() });
    r.write("a.txt", lines({ 25: "their change" }));
    const theirs = r.commit("theirs");
    r.write("a.txt", lines({ 2: "my change", 25: "their change" }));
    const mine = r.commit("mine");
    const gone = "1".repeat(40);
    const how = [{ say: "it", path: "a.txt", lines: [3, 3], code: "my change" }];
    review(r, "quotes", { head: r.head, end: gone, brief: { delivered: "x", how } });
    review(r, "silent", { head: r.head, end: gone, rest: [{ say: "it", paths: ["a.txt"] }] });
    expect(await ids(r, commitMode(theirs))).toEqual([]);
    expect(await ids(r, commitMode(mine))).toEqual(["quotes"]);
  });

  it("shows a review the one above rewrote whole, in the branch as in the commit", async () => {
    const r = seed({ "a.txt": lines() });
    r.git("checkout", "-qb", "feature");
    r.write("a.txt", lines({ 2: "line 2\nadded by the first task" }));
    const one = review(r, "1-one");
    r.write("a.txt", lines({ 2: "line 2\nother words entirely" }));
    review(r, "2-two", { start: one.end, after: "1-one" });
    const sha = r.commit("both");
    expect(await ids(r, commitMode(sha))).toEqual(["2-two", "1-one"]);
    expect(await ids(r, { kind: "branches", base: "main", head: "HEAD" })).toEqual(["2-two", "1-one"]);
  });

  it("doesn't call a stray file you threw away an edit, but does one the review mentions", async () => {
    const r = seed({ "a.txt": A }, { "a.txt": "1\n", "scratch.txt": "x\n", "new.txt": "x\n" });
    review(r, "one", { rest: [{ say: "it", paths: ["a.txt", "new.txt"] }] });
    rmSync(join(r.root, "scratch.txt"));
    rmSync(join(r.root, "new.txt"));
    expect((await readReviews(r.root, ALL)).reviews[0].drifted).toEqual(["new.txt"]);
    const sha = r.commit("work");
    expect((await readReviews(r.root, commitMode(sha))).reviews[0].drifted).toEqual(["new.txt"]);
  });

  it("stays put, however much of it you rewrite before committing", async () => {
    const r = seed({ "a.txt": lines() }, { "a.txt": lines({ 2: "agent's line" }) });
    review(r, "one");
    r.write("a.txt", "all different\n");
    expect(await ids(r)).toEqual(["one"]);
  });
});

describe.skipIf(WIN)("the skill's snapshot script", () => {
  const SCRIPT = resolve("skills/moire-review/snapshot.sh");
  const run = (r: Repo, ...args: string[]) =>
    execFileSync("sh", [SCRIPT, ...args], { cwd: join(r.root, args[0] === "update" ? "sub" : "."), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const fields = (r: Repo, ...args: string[]) => JSON.parse(`{${run(r, ...args).split("fields:")[1]}}`) as Record<string, string>;
  const endIn = (out: string) => (JSON.parse(`{${out}}`) as { end: string }).end;

  it("covers staged, unstaged and new files, stacks on the last review, and leaves the index alone", async () => {
    const r = seed({ "a.txt": A, "b.txt": A }, { "a.txt": "1\n", "b.txt": "1\n", "new file.txt": "1\n" });
    r.git("add", "a.txt");
    const first = fields(r);
    save(r, "1-one", { ...first, brief: { delivered: "x" } });
    expect(r.git("diff", "--cached", "--name-only")).toBe("a.txt");
    r.write("b.txt", "2\n");
    const second = fields(r);
    expect(second).toMatchObject({ after: "1-one", start: first.end, head: r.head });
    save(r, "2-two", { ...second, brief: { delivered: "x" } });
    const { reviews, broken } = await readReviews(r.root, ALL);
    expect(broken).toEqual([]);
    expect(reviews.map((s) => [s.review.id, s.files, s.drifted])).toEqual([
      ["2-two", ["b.txt"], []],
      ["1-one", ["a.txt", "b.txt", "new file.txt"], []],
    ]);
  });

  describe("starting a second task from the same commit", () => {
    const first = (r: Repo) => {
      r.git("switch", "-qc", "f1");
      const made = fields(r);
      save(r, "1-login", { ...made, brief: { delivered: "x" } });
      return made;
    };
    const tree = (r: Repo) => r.git("rev-parse", "main^{tree}");

    it("starts over when the first is on another branch, even if both edit the same file", () => {
      for (const edited of [["pay.txt"], ["login.txt"], ["login.txt", "pay.txt"]]) {
        const r = seed({ "login.txt": A, "pay.txt": A }, { "login.txt": "limit 20\n" });
        first(r);
        r.commit("login");
        r.git("switch", "-q", "main");
        r.git("switch", "-qc", "f2");
        for (const path of edited) r.write(path, "retry\n");
        const second = fields(r);
        expect([edited, second.after, second.start]).toEqual([edited, undefined, tree(r)]);
      }
    });

    it("starts over when the first was thrown away", () => {
      const r = seed({ "login.txt": A, "pay.txt": A }, { "login.txt": "limit 20\n" });
      first(r);
      r.git("checkout", "login.txt");
      r.write("pay.txt", "retry\n");
      expect(fields(r).after).toBeUndefined();
    });

    it("skips only the one that was thrown away in a stack", () => {
      const r = seed({ "login.txt": A, "pay.txt": A }, { "login.txt": "limit 20\n" });
      const login = first(r);
      r.write("pay.txt", "retry\n");
      save(r, "2-pay", { ...fields(r), brief: { delivered: "x" } });
      r.git("checkout", "pay.txt");
      r.write("new.txt", "x\n");
      expect(fields(r)).toMatchObject({ after: "1-login", start: login.end });
    });

    it("still stacks when the second rewrites every line of the first, or undoes part of it", () => {
      const r = seed({ "login.txt": A, "pay.txt": A }, { "login.txt": "limit 20\n", "pay.txt": "1\n" });
      const login = first(r);
      r.write("pay.txt", A);
      const second = fields(r);
      expect(second).toMatchObject({ after: "1-login", start: login.end });
      save(r, "2-undo", { ...second, brief: { delivered: "x" } });
      r.write("login.txt", "limit 30\n");
      expect(fields(r)).toMatchObject({ after: "2-undo", start: second.end });
    });
  });

  it("starts from nothing in a repo with no commits", async () => {
    const r = makeRepo();
    r.write("a.txt", A);
    const made = fields(r);
    expect(made.head).toBeUndefined();
    save(r, "one", { ...made, brief: { delivered: "x" } });
    expect(await ids(r)).toEqual(["one"]);
    const first = r.commit("first");
    expect(await ids(r, commitMode(first))).toEqual(["one"]);
  });

  it("covers committed work, and says how when nothing is left to record", async () => {
    const r = seed({ "a.txt": A }, { "a.txt": "1\n" });
    const sha = r.commit("work");
    expect(() => run(r)).toThrow("since <the commit before it>");
    save(r, "one", { ...fields(r, "since", "HEAD^"), brief: { delivered: "x" } });
    expect(await ids(r, commitMode(sha))).toEqual(["one"]);
  });

  it("moves a review to the worktree it was fixed in", async () => {
    const r = seed({ "a.txt": A, "sub/b.txt": A }, { "a.txt": "limit 11\n" });
    const made = { ...fields(r), worktree: "/gone", brief: { delivered: "x" } };
    save(r, "one", made);
    r.commit("merged");
    r.write("a.txt", "limit 6\n");
    const fixed = JSON.parse(`{${run(r, "update", "one", "a.txt")}}`) as object;
    save(r, "one", { ...made, ...fixed, updates: ["6 now"] });
    expect(await ids(r)).toEqual(["one"]);
  });

  it("refuses to pass off a failed snapshot as the work", () => {
    const r = seed({ "a.txt": A }, { "a.txt": "1\n" });
    execFileSync("git", ["init", "-q", join(r.root, "nested")]);
    expect(() => run(r)).toThrow("nothing was saved");
  });

  it("moves a review on by the files it names, not by what others committed since", async () => {
    const r = seed({ "a.txt": A, "sub/b.txt": A }, { "a.txt": "1\n" });
    const made = fields(r);
    save(r, "one", { ...made, brief: { delivered: "x" } });
    r.commit("work");
    r.write("theirs.txt", "x\n");
    r.commit("theirs");
    r.write("a.txt", "2\n");
    const end = endIn(run(r, "update", "one", "a.txt"));
    save(r, "one", { ...made, end, updates: ["2 now"], brief: { delivered: "x" } });
    const [shown] = (await readReviews(r.root, ALL)).reviews;
    expect([shown.review.id, shown.files, shown.drifted]).toEqual(["one", ["a.txt"], []]);
    save(r, "two", { ...made, after: "one", brief: { delivered: "x" } });
    expect(() => run(r, "update", "one", "a.txt")).toThrow("two is stacked on one");
  });
});

describe("what moire checks", () => {
  it("flags a quote that isn't on its line, and changed files nobody mentions", async () => {
    const r = seed({ "a.txt": A }, { "a.txt": "1\ntwo\n", "b.txt": "x\n", "docs/c.txt": "x\n" });
    const how = [
      { say: "right", path: "a.txt", lines: [2, 2], code: "two" },
      { say: "wrong", path: "a.txt", lines: [1, 1], code: "two" },
      { say: "nowhere", path: "zzz.txt", lines: [1, 1], code: "two" },
    ];
    review(r, "one", { brief: { delivered: "x", how }, rest: [{ say: "docs", paths: ["docs"] }] });
    const [shown] = (await readReviews(r.root, ALL)).reviews;
    expect(Object.values(shown.badRefs)).toEqual([expect.stringContaining("different line"), expect.stringContaining("zzz.txt isn't in")]);
    expect(shown.unmentioned).toEqual(["b.txt"]);
  });

  it("flags a path outside the repo, and keeps showing every review", async () => {
    const r = seed({ "a.txt": A }, { "a.txt": "1\n" });
    review(r, "good");
    const at = { say: "x", path: "../other/x.ts", lines: [1, 1], code: "x" };
    review(r, "bad", { fix: [at] });
    const gone = "1".repeat(40);
    review(r, "gone", { end: gone, fix: [at, { ...at, path: "a.txt" }] });
    const { reviews } = await readReviews(r.root, ALL);
    expect(reviews.map((s) => s.review.id).sort()).toEqual(["bad", "gone", "good"]);
    expect(Object.values(reviews.find((s) => s.review.id === "bad")!.badRefs)).toEqual(["../other/x.ts is outside this repo."]);
  });

  it("still shows a review whose snapshot git has deleted", async () => {
    const r = seed({ "a.txt": A }, { "a.txt": "1\n" });
    const gone = "1".repeat(40);
    review(r, "one", { end: gone, brief: { delivered: "x", how: [{ say: "it", path: "a.txt", lines: [1, 1], code: "1" }] } });
    const [shown] = (await readReviews(r.root, ALL)).reviews;
    expect(shown.gone).toBe(true);
    expect(Object.values(shown.badRefs)[0]).toContain("no longer available");
  });

  it("reads code from the snapshot, and maps a line to the file as it is now", async () => {
    const r = seed({ "a.txt": A }, { "a.txt": "one\ntwo\nthree\nfour\n" });
    const { end } = review(r, "one");
    r.write("a.txt", "zero\none\ntwo\nTHREE\nfour\n");
    expect(await reviewedFile(r.root, end, "a.txt")).toBe("one\ntwo\nthree\nfour\n");
    expect(await reviewedFile(r.root, end, "../a.txt")).toBeNull();
    expect(await reviewedFile(r.root, "HEAD", "a.txt")).toBeNull();
    expect(await lineNow(r.root, end, "a.txt", 2)).toBe(3);
    expect(await lineNow(r.root, end, "a.txt", 4)).toBe(5);
  });
});

describe("answers", () => {
  it("says so when they can't be read, instead of showing none", async () => {
    const r = seed({ "a.txt": A }, { "a.txt": "1\n" });
    review(r, "one");
    expect((await readReviews(r.root, ALL)).reviews[0].unreadAnswers).toBeUndefined();
    writeFileSync(join(r.root, ".git/moire/reviews/one.answers.json"), "{ half");
    const [shown] = (await readReviews(r.root, ALL)).reviews;
    expect(shown.answers).toEqual({ ...NO_ANSWERS, looked: undefined, sent: undefined, accepted: undefined });
    expect(shown.unreadAnswers).toContain("one.answers.json");
  });

  it("are kept beside the review, and survive the agent rewriting it", async () => {
    const r = seed({ "a.txt": A }, { "a.txt": "1\n" });
    const { end } = review(r, "one");
    const answers = { ...NO_ANSWERS, points: { p: { option: 1, text: "Do it", asked: "?" } }, looked: { end, updates: 0, done: [] } };
    await Promise.all([saveAnswers(r.root, "one", NO_ANSWERS), saveAnswers(r.root, "one", answers)]);
    r.write("a.txt", "fixed\n");
    review(r, "one", { updates: ["Fixed it"] });
    const [shown] = (await readReviews(r.root, ALL)).reviews;
    expect(shown.answers).toEqual({ ...answers, sent: undefined, accepted: undefined });
    expect(shown.sinceLooked).toEqual(["a.txt"]);
    expect(readFileSync(join(r.root, ".git/moire/reviews/one.answers.json"), "utf8")).toContain("Do it");
    await expect(saveAnswers(r.root, "../../x", NO_ANSWERS)).rejects.toThrow("isn't a review");
  });
});
