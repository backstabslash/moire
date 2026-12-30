---
name: moire-review
description: Write a moire review, one page that tells the owner what your change does and asks the few things only they can settle. Use after changing code in a git repo the owner reviews in moire, which a `moire` folder in `git rev-parse --git-common-dir` shows, before committing or handing back, even if nobody mentions a review. Also use when the owner pastes text starting with "Review:" back to you, or asks to write or update a moire review. Skip it if another agent gave you the work, because the one the owner talks to writes the review.
---

# moire review

The owner accepts large changes in code they don't know. A review gives them a brief they can read on its own, the questions only they can answer, and one line for everything else. One review per task.

This replaces `moire-notes`. If both are installed, use only this one, and tell the owner to remove the other.

## Writing one

1. Finish the work, then run `sh <this skill's folder>/snapshot.sh` from inside the repo. It prints the diff to review, where to save, and the snapshot fields. If you've already committed the work, add `since <the commit before it>`. If it fails, fix what it says: never make up a hash.
2. Write a handover: what the owner asked in their words, the spec's path if there is one, what they decided along the way, what you checked and the result, what you assumed, and any screenshots.
3. Give a fresh subagent the handover, the repo's path, the `git diff` command, a path outside the repo to write to, and [reviewer.md](reviewer.md) to follow. Without subagents, follow it yourself and set `"by": "author"`.
4. Repair the plain bugs it lists in `fix`:
   - Remove each entry you repaired, with any `todo`, `missing` or `rest` text about it. Its file still has to be named somewhere, like `rest`. What's left shows as "Broken, and not fixed yet".
   - If a repair made a choice of its own, add it as a point or in `rest`. Nobody else has looked at it.
   - Correct the text, `lines` and `code` the repairs moved, then run `snapshot.sh` again with the same arguments and use its fields. Leave `updates` empty, because the owner hasn't seen anything yet.
5. Add the snapshot fields, an `id` (the file's name without `.json`) and a `title` (what the task was, 3 to 6 words). Check that it parses, and that each `code` really is at its `lines` in `git show <end>:<path>`. Then write it as `.tmp` in the reviews folder and rename it.
6. Tell the owner it's ready and how many questions need them. Don't wait for answers unless they asked you to.

For a small change, do steps 1, 5 and 6, and write only the `brief` from [reviewer.md](reviewer.md) yourself, with `"by": "author"` and `"briefOnly": true`. Small means one behaviour, no choice worth reporting, and nothing touching money, access, deletion, migrations or deploys. The size of the diff doesn't matter.

If the diff holds earlier work that no review covers, say so in the brief. Never write the `.answers.json` files beside the reviews. They hold the owner's answers.

## Updating one

When the owner pastes text starting with `Review:`, the id in brackets names the file. "Go with your pick" is an answer too. Do what each answer says and explain what's under "Please explain", then edit that same file:

- If files changed, run `snapshot.sh update <id> <every file you changed>` and set the fields it prints. Paths are from the repo's root. `head` and `start` stay. If someone else also changed those files, say so in `updates`.
- Give each answered question a `done`, unless they picked its `now` (an answer in their own words always gets one): `{"was": "11 tries a minute", "now": "6 tries a minute", "path": "...", "lines": [5, 5], "code": "..."}`. If you looked and changed nothing, `now` says what you found. Without a `done`, the owner can't accept. "This fix still isn't right" means redo it and replace its `done`.
- Add one line to `updates` saying what changed, or your explanation in short. Moire shows it as new, so add it even when no file changed.
- Correct only the text the fix affected, and the `lines` and `code` of every reference in a file that moved, checked as in step 5. On a question with `done`, delete steps whose code is gone.
- Keep every question, its `id`, `situation`, `now` and `options`. Rewording them reopens the question and drops the owner's answer.

Only the newest review in a worktree can be updated. If another one is stacked on it, the script says so: record the files and an `updates` line there. In the older one, leave `end` alone, add its own `updates` line, and give each `done` only `was` and `now`.
