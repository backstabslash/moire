import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { repoInfo } from "./git";
import { seed, tempDir } from "./test-repo";
import { RepoWatcher } from "./watch";

let watcher: RepoWatcher | null = null;
afterEach(() => watcher?.close());

async function watch(root: string) {
  let changes = 0;
  watcher = new RepoWatcher(root, () => changes++);
  await watcher.start();
  const settle = async () => {
    await sleep(400);
    return changes;
  };
  return { settle, changes: () => changes };
}

async function watching() {
  const r = seed({ ".gitignore": "build/\n*.log\n", "src/a.ts": "a\n", "build/out.js": "x\n" });
  return { ...r, ...(await watch(r.root)) };
}

async function watchingFolder(prepare: (root: string) => void) {
  const root = tempDir("moire-watch-folder-");
  prepare(root);
  await repoInfo(root);
  return { root, ...(await watch(root)) };
}

describe("RepoWatcher", () => {
  it("reports one change for a burst of edits", async () => {
    const r = await watching();
    for (let i = 0; i < 5; i++) r.write("src/a.ts", `a${i}\n`);
    r.write("new.ts", "fresh\n");
    expect(await r.settle()).toBe(1);
  });

  it("reports during a burst that never pauses, without waiting for it to end", async () => {
    const r = await watching();
    for (let i = 0; i < 40 && !r.changes(); i++) {
      r.write("src/a.ts", `a${i}\n`);
      await sleep(80);
    }
    expect(r.changes()).toBe(1);
  });

  it("ignores gitignored files and sees index changes", async () => {
    const r = await watching();
    r.write("build/out.js", "y\n");
    r.write("debug.log", "noise\n");
    expect(await r.settle()).toBe(0);
    r.write("src/a.ts", "b\n");
    await r.settle();
    r.git("add", "src/a.ts");
    expect(await r.settle()).toBe(2);
  });

  it.each(["src/deep", "a/b/c"])("sees files written deep inside a new directory tree, like %s", async (dir) => {
    const r = await watching();
    mkdirSync(join(r.root, dir), { recursive: true });
    writeFileSync(join(r.root, dir, "x.ts"), "x\n");
    expect(await r.settle()).toBe(1);
    writeFileSync(join(r.root, dir, "x.ts"), "changed\n");
    expect(await r.settle()).toBe(2);
  });

  it("sees a file written into a new directory a while after it was made", async () => {
    const r = await watching();
    mkdirSync(join(r.root, "a", "b", "c"), { recursive: true });
    expect(await r.settle()).toBe(1);
    writeFileSync(join(r.root, "a", "b", "c", "x.ts"), "x\n");
    expect(await r.settle()).toBe(2);
    mkdirSync(join(r.root, "a", "b", "d"));
    await r.settle();
    writeFileSync(join(r.root, "a", "b", "d", "y.ts"), "y\n");
    expect(await r.settle()).toBe(4);
  });

  it("doesn't watch new directories inside ignored ones", async () => {
    const r = await watching();
    const count = watcher!["watchers"].size;
    for (const dir of ["build/deep/er", "new.log/deep"]) {
      mkdirSync(join(r.root, dir), { recursive: true });
      writeFileSync(join(r.root, dir, "x.js"), "x\n");
      expect(await r.settle()).toBe(0);
      writeFileSync(join(r.root, dir, "x.js"), "y\n");
      expect(await r.settle()).toBe(0);
    }
    expect(watcher!["watchers"].size).toBe(count);
  });

  it("sees files come and go in ignored folders open in the tree, but not their edits", async () => {
    const r = await watching();
    watcher!.setOpen(["build/"]);
    await sleep(100);
    r.write("build/new.js", "x\n");
    expect(await r.settle()).toBe(1);
    r.write("build/new.js", "y\n");
    expect(await r.settle()).toBe(1);
    watcher!.setOpen([]);
    await sleep(100);
    r.write("build/other.js", "x\n");
    expect(await r.settle()).toBe(1);
  });

  it("sees fetches and updates to remote branches", async () => {
    const r = await watching();
    mkdirSync(join(r.root, ".git", "refs", "remotes", "origin"), { recursive: true });
    expect(await r.settle()).toBe(1);
    writeFileSync(join(r.root, ".git", "FETCH_HEAD"), "");
    expect(await r.settle()).toBe(2);
    writeFileSync(join(r.root, ".git", "refs", "remotes", "origin", "main"), r.git("rev-parse", "HEAD") + "\n");
    expect(await r.settle()).toBe(3);
  });

  it("sees git init in a folder that wasn't a repository", async () => {
    const f = await watchingFolder((root) => writeFileSync(join(root, ".gitignore"), ".*\n!.gitignore\n"));
    execFileSync("git", ["init", "-q", f.root]);
    expect(await f.settle()).toBe(1);
  });

  it("sees a file written into a folder's empty directory", async () => {
    const f = await watchingFolder((root) => mkdirSync(join(root, "logs")));
    writeFileSync(join(f.root, "logs", "new.txt"), "x\n");
    expect(await f.settle()).toBe(1);
  });

  it("sees a review written into the git folder, and not the answers moire saves beside it", async () => {
    const r = await watching();
    const dir = join(r.root, ".git", "moire", "reviews");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "one.json"), "{}");
    const seen = await r.settle();
    expect(seen).toBeGreaterThan(0);
    writeFileSync(join(dir, "one.json"), '{"format": 1}');
    expect(await r.settle()).toBe(seen + 1);
    writeFileSync(join(dir, "one.answers.json"), "{}");
    expect(await r.settle()).toBe(seen + 1);
  });
});
