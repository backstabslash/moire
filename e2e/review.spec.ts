import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { applyFixes, makeDemoRepo, REVIEWS } from "../demo/repo";
import { gitIn, harness, png } from "./harness";

const { clipboard, idle, launch, launchAgain, launchFresh, resize, shot, shots, tmp } = harness();
let repo: string;
let page: Page;

const answersFile = (id: string) => JSON.parse(readFileSync(join(repo, ".git/moire/reviews", `${id}.answers.json`), "utf8")) as Record<string, unknown>;
const item = (title: string) => page.locator(".rv-item", { hasText: title });
const tab = (name: string) => page.locator(".rv-tab", { hasText: name });
const question = () => page.locator(".rv-question > h2");
const foot = () => page.locator(".rv-foot p");
const start = async (top: "burst" | "retry" = "retry") => {
  repo = join(tmp("review"), "ratelimit");
  makeDemoRepo(repo, top);
  ({ page } = await launchFresh(repo));
  await expect(page.locator(".rv-page")).toBeVisible();
};

test.describe("a stack of reviews", () => {
  test.beforeAll(async () => {
    await start();
  });

  test("opens by itself on the newest review with something open, and lists the stack newest first", async () => {
    await expect(page.locator(".rv-item b")).toHaveText(["Tell clients when to retry", "Let short bursts through", "See the real client address"]);
    await expect(item("Let short")).toHaveAttribute("aria-current", "true");
    await expect(item("Let short")).toContainText("4 open, 10 files");
    await expect(item("Tell clients")).toContainText("Nothing to decide");
    await expect(page.locator(".rv-page h1")).toHaveText("Clients now earn requests back all the time, instead of waiting for the next minute.");
    await expect(page.locator(".rv-problem")).toHaveCount(0);
    await expect(page.locator(".rv-page .rv-code .is-on")).toContainText("capacity: 20, refillPerSec: 5");
    await shots("review-brief");
  });

  test("each question shows its own kind of picture, and the slider moves with the keyboard", async () => {
    await tab("Smaller bursts").click();
    await expect(page.locator(".rv-question .rv-lane-head").nth(1)).toContainText("20get through10 refused");
    const slider = page.getByRole("slider", { name: "Requests at once" });
    await slider.focus();
    for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowLeft");
    await expect(slider).toHaveAttribute("aria-valuetext", "5");
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
    await expect(page.locator(".rv-question .rv-lane-head").nth(1)).toContainText("10 refused");
    await expect(page.locator(".rv-question .rv-lane").nth(1).locator(".is-bad")).toHaveCount(10);
    await shots("review-slider");
    await page.keyboard.press("j");
    await expect(question()).toHaveText("How many password guesses are safe?");
    await expect(page.locator(".rv-question .rv-lane-head").last()).toContainText("6 more");
    await shots("review-count");
    await tab("Missing settings").click();
    await expect(page.locator(".rv-table td").nth(2)).toHaveText("Never refused");
    await shots("review-table");
    await tab("Memory").click();
    await expect(page.getByRole("img", { name: /addresses kept/ })).toBeVisible();
    await expect(page.locator(".rv-figure figcaption")).toHaveText("Assumes 40 new addresses a minute. That number is made up.");
    await shots("review-time");
    await tab("Smaller bursts").click();
  });

  test(". and , walk the steps, each on its own code", async () => {
    await page.keyboard.press(".");
    await expect(page.locator(".rv-step[aria-current]")).toContainText("starts with a full bucket");
    await expect(page.locator(".rv-code header span")).toHaveText("src/limiter.ts");
    await expect(page.locator(".rv-ln.is-on")).toHaveCount(2);
    await expect(page.locator(".rv-ln.is-on > span").first()).toHaveText(/const full = \{ tokens: capacity/);
    await page.keyboard.press(",");
    await expect(page.locator(".rv-code header span")).toHaveText("src/server.ts");
    await resize(1000, 700);
    await page.locator(".rv-page").evaluate((el) => (el.scrollTop = 0));
    await page.keyboard.press(".");
    await expect(page.locator(".rv-step[aria-current]")).toBeInViewport({ ratio: 1 });
    await resize(1440, 920);
  });

  test("[ and ] switch reviews, and an agent's drawing is an image in the theme's colours", async () => {
    await page.keyboard.press("]");
    await expect(item("See the real")).toHaveAttribute("aria-current", "true");
    const drawing = page.locator(".rv-drawing img");
    await expect(drawing).toHaveJSProperty("complete", true);
    expect(await drawing.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    const src = await drawing.getAttribute("src");
    expect(decodeURIComponent(src!)).not.toContain("var(--");
    await shots("review-drawing");
    await page.keyboard.press("t");
    await expect(drawing).not.toHaveAttribute("src", src!);
    await page.keyboard.press("t");
    await expect(drawing).toHaveAttribute("src", src!);
    await page.keyboard.press("[");
    await page.keyboard.press("[");
    await expect(item("Tell clients")).toHaveAttribute("aria-current", "true");
    await expect(page.locator(".rv-meta")).toContainText("Small change, brief only. Reviewed by the agent that wrote it");
    await expect(page.locator(".rv-calm")).toHaveText("Nothing here needs your opinion.");
    await shots("review-calm");
  });

  test("accepting only marks the review, and an edit afterwards takes it back", async () => {
    const before = gitIn(repo)("status", "--porcelain");
    await page.getByRole("button", { name: "Accept" }).click();
    await expect(foot()).toContainText("Accepted.");
    await expect(item("Tell clients")).toContainText("Accepted");
    expect(gitIn(repo)("status", "--porcelain")).toBe(before);
    writeFileSync(join(repo, "README.md"), "# rewritten\n");
    await expect(item("Tell clients")).toContainText("Changed since you accepted");
    await expect(page.locator(".rv-problem")).toContainText("README.md");
  });

  test("i goes to the diff and back, and a file named in the review opens there", async () => {
    await item("Let short").click();
    await page.keyboard.press("i");
    await expect(page.locator(".rv-page")).toHaveCount(0);
    await expect(page.locator(".pane-h").first()).toBeVisible();
    await page.keyboard.press("i");
    await page.keyboard.press("a");
    await page.locator(".rv-rest .rv-line", { hasText: "Search, uploads" }).getByRole("button", { name: "2 more" }).click();
    await page.locator(".rv-ref", { hasText: "src/routes/billing.ts" }).click();
    await expect(page.locator('.file[data-path="src/routes/billing.ts"]')).toHaveAttribute("aria-current", "true");
    await idle();
    await page.locator(".toolbar").getByRole("button", { name: "Review" }).click();
    await expect(page.locator(".rv-page")).toBeVisible();
  });

  test("nothing spills sideways, down to the smallest window", async () => {
    for (const [width, height] of [
      [900, 600],
      [1000, 700],
      [1920, 1000],
    ]) {
      await resize(width, height);
      expect(await page.locator(".rv-page").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      await shots(`review-${width}`);
    }
    await resize(1440, 920);
  });
});

test.describe("answering and hearing back", () => {
  test.beforeAll(async () => {
    await start("burst");
  });

  test("a number answers, the next open question follows, and keys pressed while it settles do nothing", async () => {
    await expect(foot()).toContainText("4 questions open. Open ones follow the agent's pick.");
    await page.keyboard.press("1");
    await page.keyboard.press("0");
    await expect(foot()).toContainText("Smaller bursts: Allow 100 at once, 1.7 back a second. 3 still open.");
    await expect(question()).toHaveText("How many password guesses are safe?");
    await expect(tab("Smaller bursts")).toHaveAccessibleName("Smaller bursts, answered");
    await expect(tab("More sign-in")).toHaveAccessibleName("More sign-in tries, open");
    await shots("review-answered");
    await page.keyboard.press("0");
    await expect(question()).toHaveText("What if a project uses the old settings?");
    await page.keyboard.press("u");
    await expect(question()).toHaveText("How many password guesses are safe?");
    await expect(tab("More sign-in")).toHaveAccessibleName("More sign-in tries, open");
  });

  test("your own words work as an answer, and digits typed into them stay text", async () => {
    await page.keyboard.press("2");
    await page.getByLabel("Your answer").fill("Start with ");
    await page.keyboard.type("4");
    await page.keyboard.press("Control+Enter");
    await expect(question()).toHaveText("What if a project uses the old settings?");
    await tab("More sign-in").click();
    await expect(page.locator('.rv-option[aria-pressed="true"]')).toContainText("Start with 4");
  });

  test("a marked line and every answer reach the agent as text", async () => {
    const line = page.locator(".rv-line", { hasText: "It refills by 5 a second" });
    await line.hover();
    await line.getByRole("button", { name: "Mark as unclear" }).click();
    await page.keyboard.type("why 5?");
    await page.keyboard.press("Enter");
    await expect(line).toHaveClass(/is-marked/);
    await page.getByRole("button", { name: "Copy for the agent" }).click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Copy" })).toBeFocused();
    await shot("review-copy");
    await page.getByRole("dialog").getByRole("button", { name: "Copy" }).click();
    await expect(foot()).toContainText("Copied.");
    expect(await clipboard()).toBe(`Review: Let short bursts through (${REVIEWS.burst})

How big can a burst be?
Allow 100 at once, 1.7 back a second

How many password guesses are safe?
Start with 4

What if a project uses the old settings?
Stop with an error when a setting is missing (not answered, so go with your pick)

When can we forget a client?
Forget clients whose bucket is full again (not answered, so go with your pick)

Please explain:
- It refills by 5 a second, so a quiet client is soon back to 20.
  why 5?
`);
    await expect(item("Let short")).toContainText("Waiting for the agent");
    await expect.poll(() => Object.keys(answersFile(REVIEWS.burst))).toContain("sent");
  });

  test("the agent's fixes show old beside new, and one can be sent back", async () => {
    applyFixes(repo);
    await expect(item("Let short")).toContainText("3 fixes since you looked");
    const since = page.locator(".rv-since");
    await expect(since.locator(".rv-was")).toHaveText(["20 at once, 5 back a second", "11 tries in the first minute", "Old settings switch the limit off"]);
    await expect(since.locator("p")).toContainText("limiter.ts");
    await expect(page.locator(".rv-line.is-marked")).toHaveCount(0);
    await expect(page.locator(".rv-problem")).toHaveCount(0);
    await tab("Smaller bursts").click();
    await expect(page.locator(".rv-code .is-on")).toContainText("capacity: 100, refillPerSec: 1.7");
    await page.locator(".rv-page").evaluate((el) => (el.scrollTop = 0));
    await shots("review-fixed");
    await page.getByRole("button", { name: "It's still not right" }).click();
    await page.getByLabel("Your answer").fill("Make it 50");
    await page.getByRole("button", { name: "Use this" }).click();
    await expect(page.locator(".rv-settled")).toHaveText("You sent it back: Make it 50");
    await page.getByRole("button", { name: "Copy for the agent" }).click();
    await expect(page.getByLabel("Text for the agent")).toHaveValue(/How big can a burst be\?\nMake it 50 \(this fix still isn't right\)/);
    await expect(page.getByLabel("Text for the agent")).not.toHaveValue(/password guesses/);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("answers survive a restart, and committing moves the reviews to the commit", async () => {
    ({ page } = await launchFresh(repo));
    await expect(item("Let short")).toContainText("1 open");
    await tab("More sign-in").click();
    await expect(page.locator(".rv-sides")).toContainText("Start with 4");
    gitIn(repo)("add", "-A");
    gitIn(repo)("commit", "-qm", "token bucket");
    await expect(page.locator(".rv-page")).toHaveCount(0);
    ({ page } = await launchFresh([repo, "main..HEAD"]));
    await expect(page.locator(".rv-item b")).toHaveText(["Let short bursts through", "See the real client address"]);
    await expect(item("Let short")).toContainText("token bucket");
    await expect(page.locator(".rv-problem")).toHaveCount(0);
  });
});

test.describe("nothing you did gets lost", () => {
  const editReview = (id: string, change: (review: Record<string, never>) => object) => {
    const file = join(repo, ".git/moire/reviews", `${id}.json`);
    writeFileSync(file, JSON.stringify(change(JSON.parse(readFileSync(file, "utf8")) as Record<string, never>)));
  };
  const finish = (name: "Accept" | "Copy for the agent") => page.locator(".rv-foot").getByRole("button", { name });

  test("worktrees share one set of answers, whichever window gave them", async () => {
    repo = join(tmp("review"), "ratelimit");
    makeDemoRepo(repo, "burst");
    gitIn(repo)("add", "-A");
    gitIn(repo)("commit", "-qm", "all of it");
    const side = join(tmp("side"), "side");
    gitIn(repo)("worktree", "add", "-q", "-b", "side", side);
    const started = await launch([repo, "main..HEAD"]);
    page = started.page;
    await item("Let short").click();
    await tab("Smaller bursts").click();
    await page.keyboard.press("1");
    await expect(item("Let short")).toContainText("3 open");
    const opened = started.app.waitForEvent("window");
    await launchAgain(side, "main..HEAD");
    const other = await opened;
    const there = other.locator(".rv-item", { hasText: "Let short" });
    await there.click();
    await expect(there).toContainText("3 open");
    await other.locator(".rv-tab", { hasText: "Memory" }).click();
    await other.keyboard.press("0");
    await expect(there).toContainText("2 open");
    await expect(item("Let short")).toContainText("2 open");
    await tab("Missing settings").click();
    await page.keyboard.press("0");
    await expect(there).toContainText("1 open");
    expect(Object.keys(answersFile(REVIEWS.burst).points as object)).toHaveLength(3);
  });

  test("text for the agent isn't copied once the agent has moved on", async () => {
    await start("burst");
    await finish("Copy for the agent").click();
    await expect(page.getByLabel("Text for the agent")).toBeVisible();
    applyFixes(repo);
    await expect(page.locator(".toast.show")).toContainText("This review just changed");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".rv-since")).toBeVisible();
  });

  test("text left in the box is kept over a trip to the diff, with your place, and is copied", async () => {
    await start("burst");
    await tab("Missing settings").click();
    await page.keyboard.press(".");
    await page.locator(".rv-option", { hasText: "Something else" }).click();
    await page.getByLabel("Your answer").fill("Fall back to the old settings");
    const top = await page.locator(".rv-page").evaluate((el) => el.scrollTop);
    await page.locator(".toolbar").getByRole("button", { name: "Diff" }).click();
    await expect(page.locator(".rv-page")).toHaveCount(0);
    await page.keyboard.press("i");
    await expect(question()).toHaveText("What if a project uses the old settings?");
    await expect(page.getByLabel("Your answer")).toHaveValue("Fall back to the old settings");
    await expect(page.locator(".rv-step[aria-current]")).toContainText("a missing number");
    await expect.poll(() => page.locator(".rv-page").evaluate((el) => el.scrollTop)).toBe(top);
    await page.keyboard.press("Control+Enter");
    await expect(page.getByLabel("Text for the agent")).toHaveValue(/old settings\?\nFall back to the old settings\n/);
    await page.keyboard.press("Enter");
    await expect(foot()).toContainText("Copied.");
    await expect(tab("Missing settings")).toHaveAccessibleName("Missing settings, answered");
  });

  test("a stray digit leaves a finished review alone", async () => {
    await page.keyboard.press("0");
    await expect(page.locator(".toast.show")).toContainText("Reopen it to change an answer");
    await expect(foot()).toContainText("Copied.");
  });

  test("a question the agent puts back above yours doesn't take its place", async () => {
    await start("burst");
    await tab("Missing settings").click();
    await page.locator(".rv-option", { hasText: "Something else" }).click();
    await page.keyboard.type("Make it ");
    editReview(REVIEWS.burst, (r) => {
      const points = r.points as unknown as object[];
      return { ...r, points: [{ ...points[0], id: "restored", tab: "Restored" }, ...points] };
    });
    await expect(tab("Restored")).toBeVisible();
    await page.keyboard.type("50");
    await expect(question()).toHaveText("What if a project uses the old settings?");
    await expect(page.getByLabel("Your answer")).toHaveValue("Make it 50");
  });

  test("a number for an option off screen shows it first", async () => {
    await start("burst");
    await resize(1280, 560);
    await page.locator(".rv-page").evaluate((el) => (el.scrollTop = 0));
    await page.keyboard.press("1");
    await expect(page.locator(".rv-option", { hasText: "Allow 100 at once, 1.7" })).toBeInViewport();
    await expect(foot()).toContainText("4 questions open");
    await page.keyboard.press("1");
    await expect(foot()).toContainText("3 still open");
    await resize(1440, 920);
  });

  test("keys don't reach the question behind an enlarged picture", async () => {
    await start("burst");
    const media = join(repo, ".git/moire/media");
    mkdirSync(media, { recursive: true });
    for (const name of ["one.png", "two.png"]) writeFileSync(join(media, name), png(40, 20, [200, 40, 40]));
    editReview(REVIEWS.burst, (r) => {
      const [first, ...rest] = r.points as unknown as object[];
      return { ...r, points: [{ ...first, show: { type: "pictures", before: "one.png", after: "two.png" } }, ...rest] };
    });
    await page.getByRole("button", { name: "Enlarge before" }).click();
    await page.getByRole("button", { name: "Switch" }).click();
    await page.keyboard.press("1");
    await page.keyboard.press("i");
    await expect(page.getByRole("dialog").locator("h3")).toHaveText("After");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(foot()).toContainText("4 questions open");
  });

  test("a file the review names opens where its change is, staged or not", async () => {
    await start("burst");
    gitIn(repo)("add", "src/server.ts");
    editReview(REVIEWS.burst, (r) => ({ ...r, rest: [{ say: "Both sides", paths: ["src/server.ts", "src/limiter.ts"] }] }));
    await page.locator(".rv-rest-head", { hasText: "1 line" }).click();
    for (const [name, view] of [
      ["server.ts", "Staged"],
      ["limiter.ts", "Unstaged"],
    ]) {
      await page.locator(".rv-rest .rv-ref", { hasText: name }).click();
      await expect(page.locator(".picker-btn")).toContainText(view);
      await expect(page.locator(`.file[data-path="src/${name}"]`)).toHaveAttribute("aria-current", "true");
      await page.keyboard.press("i");
    }
  });

  test("answers that can't be read aren't saved over", async () => {
    await start("burst");
    const file = join(repo, ".git/moire/reviews", `${REVIEWS.burst}.answers.json`);
    await expect.poll(() => existsSync(file)).toBe(true);
    writeFileSync(file, "{ half");
    ({ page } = await launchFresh(repo));
    await expect(page.locator(".rv-problem").first()).toContainText("saved answers can't be read");
    await tab("Smaller bursts").click();
    await page.keyboard.press("1");
    await expect(page.locator(".toast.show")).toContainText("nothing new is saved over them");
    expect(readFileSync(file, "utf8")).toBe("{ half");
  });

  test("accepting works after your own edit, and a mark on a rewritten line can be taken off", async () => {
    await start("retry");
    await item("Tell clients").click();
    const line = page.locator(".rv-line", { hasText: "rounded up to whole seconds" });
    await line.hover();
    await line.getByRole("button", { name: "Mark as unclear" }).click();
    editReview(REVIEWS.retry, (r) => ({ ...r, brief: { ...(r.brief as object), how: [{ say: "Reworded." }] } }));
    await expect(page.locator(".rv-page")).toContainText("Reworded.");
    await expect(finish("Copy for the agent")).toBeVisible();
    await page.locator(".rv-since .rv-line", { hasText: "whole seconds" }).getByRole("button", { name: "Remove the mark" }).click();
    writeFileSync(join(repo, "README.md"), "# my own words\n");
    await expect(page.locator(".rv-problem").first()).toContainText("Edited since this review was written");
    await finish("Accept").click();
    await expect(foot()).toContainText("Accepted.");
    writeFileSync(join(repo, "README.md"), "# and again\n");
    await expect(page.locator(".rv-problem").first()).toContainText("Edited since you accepted this");
  });

  test("picking a view leaves the review, and committing says where it went", async () => {
    await page.locator(".picker-btn").click();
    await page
      .locator(".picker-pop")
      .getByRole("option", { name: /^Staged/ })
      .click();
    await expect(page.locator(".rv-page")).toHaveCount(0);
    await expect(page.locator(".toolbar")).toContainText("Staged");
    gitIn(repo)("add", "-A");
    gitIn(repo)("commit", "-qm", "all of it");
    await expect(page.locator(".toast.show")).toContainText(/3 reviews moved to commit \w+\. i opens them\./);
    for (const width of [900, 1440]) {
      await resize(width, 800);
      const tops = await page
        .locator(".empty-actions .btn")
        .evaluateAll((all) =>
          all.map((el) => [el.getBoundingClientRect().top, el.scrollHeight > el.clientHeight, el.getBoundingClientRect().right < innerWidth]),
        );
      expect(new Set(tops.map(String)).size).toBe(1);
      expect(tops[0].slice(1)).toEqual([false, true]);
    }
    await resize(900, 600);
    await shots("review-moved-900");
    await resize(1440, 920);
    await shots("review-moved");
    await page.keyboard.press("i");
    await expect(page.locator(".rv-item")).toHaveCount(3);
    await expect(page.locator(".rv-side h2")).toHaveText("Reviews of this commit");
  });

  test("a review that arrives once the last one has gone doesn't take the diff away", async () => {
    await start("burst");
    gitIn(repo)("add", "-A");
    gitIn(repo)("commit", "-qm", "all of it");
    await expect(page.locator(".toast.show")).toContainText("moved to commit");
    const [head, tree] = [gitIn(repo)("rev-parse", "HEAD"), gitIn(repo)("rev-parse", "HEAD^{tree}")];
    writeFileSync(join(repo, "CHANGELOG.md"), "next\n");
    gitIn(repo)("add", "-A");
    const end = gitIn(repo)("write-tree");
    gitIn(repo)("reset", "-q");
    const next = { format: 1, title: "Next one", worktree: repo, head, start: tree, end, brief: { delivered: "Next." } };
    writeFileSync(join(repo, ".git/moire/reviews/20270101-next.json"), JSON.stringify(next));
    await expect(page.locator(".toast.show")).toContainText("Review ready: Next one");
    await expect(page.locator(".rv-page")).toHaveCount(0);
  });

  test("long names wrap instead of running over the answers", async () => {
    await start("burst");
    const long = "src/infrastructure/transport/http/middleware/rateLimiting/strategies/exponentialBackoffWithDecorrelatedJitter.strategy.ts";
    editReview(REVIEWS.burst, (r) => {
      const [first, ...rest] = r.points as unknown as object[];
      return { ...r, points: [{ ...first, situation: `It moved to ${long}.`, options: [{ do: long, cost: long }], pick: 1, because: long }, ...rest] };
    });
    await expect(page.locator(".rv-situation")).toContainText("It moved to");
    for (const width of [900, 1440]) {
      await resize(width, 800);
      const spills = await page
        .locator(".rv-question :is(.rv-situation, .rv-option small, .rv-option b), .rv-page")
        .evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline").map((el) => el.className));
      expect(spills).toEqual([]);
    }
    await resize(1440, 920);
  });
});

test("a review that can't be read, or is filled in badly, says so", async () => {
  await start("burst");
  const dir = join(repo, ".git/moire/reviews");
  const file = join(dir, `${REVIEWS.burst}.json`);
  const good = JSON.parse(readFileSync(file, "utf8")) as { points: Record<string, unknown>[] };
  const [first, ...rest] = good.points;
  const steps = [{ say: "Wrong place", path: "src/server.ts", lines: [1, 1], code: "nope" }];
  writeFileSync(file, JSON.stringify({ ...good, rest: [], points: [{ ...first, show: { type: "hologram" }, steps, pick: 9 }, { ask: "No id" }, ...rest] }));
  await expect(page.locator(".rv-brief > .rv-problem")).toContainText("question 2 has no id");
  await expect(page.locator(".rv-figure .rv-problem")).toHaveText("Moire can't show this hologram block: there's no such kind.");
  await expect(page.locator(".rv-code .rv-problem")).toContainText("quotes a different line");
  await expect(page.locator(".rv-problem", { hasText: "doesn't say why" })).toContainText("more");
  await shots("review-problems");
  writeFileSync(join(dir, "broken.json"), "{");
  await expect(page.locator(".toast.show")).toContainText("A review can't be read: broken.");
  await item("broken").click();
  await expect(page.locator(".rv-page")).toContainText("broken.json: It isn't valid JSON");
});

test("a review that arrives while you read a diff announces itself and waits", async () => {
  await start("burst");
  await page.keyboard.press("i");
  const file = join(repo, ".git/moire/reviews", `${REVIEWS.burst}.json`);
  const made = JSON.parse(readFileSync(file, "utf8")) as object;
  writeFileSync(
    join(repo, ".git/moire/reviews", "20270101-late.json"),
    JSON.stringify({ ...made, id: "20270101-late", title: "Late one", after: REVIEWS.burst }),
  );
  await expect(page.locator(".toast.show")).toContainText("Review ready: Late one. i opens it.");
  await expect(page.locator(".rv-page")).toHaveCount(0);
});
