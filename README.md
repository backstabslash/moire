<p align="center">
  <img src="build/icons/128x128.png" width="96" alt="Moire">
</p>

<p align="center"><b>Your agent touched 40 files. Read why, keep what's right, throw out what isn't.</b></p>

<p align="center">
  <a href="https://github.com/backstabslash/moire/actions/workflows/ci.yml"><img src="https://github.com/backstabslash/moire/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/backstabslash/moire/releases/latest"><img src="https://img.shields.io/github/v/release/backstabslash/moire?color=blue" alt="Latest Release"></a>
  <a href="https://www.npmjs.com/package/@backstabslash/moire"><img src="https://img.shields.io/npm/v/@backstabslash/moire?label=npx&color=blue" alt="npm"></a>
  <a href="#install"><img src="https://img.shields.io/badge/-Linux%20%7C%20macOS%20%7C%20Windows-555" alt="Platforms"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
</p>

Moire is a desktop diff viewer for reviewing what a coding agent changed. The agent writes a one-page review of its work and asks you the few things only you can settle. The diff is a key away, where you stage what's right and discard what isn't, down to a single line.

![Moire reviewing an agent's rate limiter rewrite: reading its brief, answering two of its questions while the lines on the strip settle, checking the code behind one, discarding a line that exempts login from the limit, then previewing the README's changes and diagram while switching themes](demo/demo-light.gif#gh-light-mode-only)
![Moire reviewing an agent's rate limiter rewrite: reading its brief, answering two of its questions while the lines on the strip settle, checking the code behind one, discarding a line that exempts login from the limit, then previewing the README's changes and diagram while switching themes](demo/demo-dark.gif#gh-dark-mode-only)

```sh
npx @backstabslash/moire
```

Run it in any repo. See [Install](#install) for other ways to get it.

## Read the agent's review

It opens with a brief: what you asked for, what you got, how it works now and what's left for you. Then come the questions, usually none to five, each with real numbers, the agent's pick and why, and the code behind it step by step. Press a number to answer, or write your own. Skip one and the agent goes with its pick.

- Sliders, charts, tables, screenshots and drawings show a change faster than its code does
- Everything else is one line each, and you can mark any line to have the agent explain it
- `Ctrl+Enter` copies your answers for the agent, and its fixes come back as old beside new
- Reviews from several sessions stack up, each covering only what changed after the one below
- Moire checks the review against git: files it never mentions, code it misquotes, and edits made since
- Reviews stay with the commits they land in, so a branch or pull request keeps them

Install the skill once, and your agent writes a review after every change in the repos you've opened in Moire. It works with Claude Code, Codex, Cursor and other agents that read skills.

```sh
npx skills add backstabslash/moire -g
```

Coming from an older Moire? Reviews replace the agent's notes, so remove the old skill with `npx skills remove moire-notes -g`.

## Keep what's right, throw out the rest

- Stage, unstage and discard files, hunks and single lines, with undo, from the keyboard or a right-click
- Commit from the staged view
- Copy selected lines as Markdown with path and line numbers, to paste back into the agent with your feedback
- Blink a hunk between its old and new version in place, so a one-character change jumps out

## And a fast diff viewer

- Side-by-side or unified, with syntax highlighting: unstaged, staged, everything since the last commit, a single commit, or one branch against another or against your working tree
- Updates by itself as files change
- Changed tests sit right under their code, so you read them together
- Search across every changed file; lockfiles, generated files and whitespace-only changes are folded away, or hide whitespace changes everywhere
- Changed lines show tabs, trailing spaces and invisible characters like a no-break space, which a plain diff hides
- Changed images shown old and new; SVG can be previewed rendered
- Markdown previews as Side by side, Changes or Read, with an outline, coloured code, Mermaid diagrams, GitHub alerts, task lists and footnotes
- Keyboard-first, with keys you can remap and a command palette

## Install

```sh
npx @backstabslash/moire
```

installs the latest release, then opens the repo in the current directory. After that Moire updates itself in the background and offers a restart when a new version is ready. On Linux it adds Moire to your app menu and a `moire` command to `~/.local/bin`; on macOS it installs to `~/Applications`; on Windows it installs to `%LOCALAPPDATA%\moire`, adds Moire to the Start menu and a `moire` command to `%LOCALAPPDATA%\Microsoft\WindowsApps`. Moire needs `git` 2.26 or newer on your PATH.

Or download from [Releases](https://github.com/backstabslash/moire/releases):

- **Linux** (x64): AppImage, `.deb` or `.rpm`. The AppImage updates itself; the `.deb` and `.rpm` also install a `moire` command, and Moire links to each new release for you to install.
- **macOS**: `.dmg` for Apple silicon or Intel. Builds aren't notarized yet, so the first time macOS blocks the app. Open System Settings → Privacy & Security and click Open Anyway.
- **Windows** (x64): `.zip`. Unpack it anywhere and run `moire.exe`; Moire links to each new release for you to download. Builds aren't signed yet, so Windows may warn the first time. Click More info → Run anyway.

## Use

```sh
moire                 # the repo in the current folder, else the last one
moire path/to/repo
moire main..feature   # what feature adds since it left main
moire HEAD~3          # the last three commits plus uncommitted work
moire HEAD~3..        # the last three commits, stopping at HEAD
moire pr 123          # a pull request against its base, fetched with gh
```

A path can come first, as in `moire path/to/repo main..feature`. `moire` returns right away and opens a new window if Moire is already running. The npx install adds the command on macOS too; with the `.dmg` alone, use `open -na moire --args "$PWD"`. On Windows the command comes with the npx install; with the `.zip` alone, run `moire.exe` from its folder with the same arguments. Inside the app, `o` lists recent repos and the repo's other worktrees.

<details>
<summary>Keyboard shortcuts</summary>

| Key | Action |
| --- | --- |
| `j` `k` | Next / previous hunk |
| `g g` / `Shift+G` | First / last hunk |
| `[` `]` | Previous / next file |
| `i` | Switch between the agent's review and the diff |
| `0`–`9` | In a review: answer the question |
| `j` `k` / `,` `.` / `[` `]` | In a review: next or previous question / step / review |
| `m` / `a` | In a review: mark lines to ask about / show everything else |
| `Ctrl+Enter` | In a review: copy your answers for the agent, or accept |
| `1`–`5` | Unstaged, staged, all, commit, branch vs branch |
| Click or drag line numbers | Select lines (click again to clear, Shift-click extends) |
| `Shift+J` / `Shift+K` | Extend / shrink the selection |
| `s` | Stage the selection or focused hunk (unstage in the staged view) |
| `Shift+S` | Stage every file (unstage all in the staged view) |
| `x` | Discard the selection or focused hunk |
| `u` or `Ctrl+Z` | Undo the last stage, unstage or discard |
| `b` / `Shift+B` | Hold to flip the focused hunk to its old version / keep it blinking |
| `Ctrl+C` / `c` | Copy selected lines as code / as Markdown for an agent (`c` alone copies the focused hunk) |
| `/` or `Ctrl+F` | Search |
| `p` or `Ctrl+P` | Filter the file list |
| `Ctrl+Shift+P` | Command palette |
| `a` | Changed files or all files, gitignored ones included |
| `e` | Open the file in your editor at that line (asks the first time if it can't find one, or set `MOIRE_EDITOR`, e.g. `code -g {file}:{line}`) |
| `E` | Choose the editor |
| `o` | Recent repos and the repo's other worktrees |
| `Ctrl+O` | Open a repository |
| `f` | Show full files |
| `w` | Ignore whitespace (turns staging off until you show it again) |
| `v` | Split or unified layout |
| `m` | Preview a Markdown or SVG file, or go back to its diff |
| `M` | Next Markdown view: Read, Changes, Side by side (opens on Side by side when the diff has the room) |
| `t` | Light or dark theme |
| `?` | All keyboard shortcuts |

</details>

## Make it yours

Twelve light and dark themes can follow your desktop. To add your own, open the theme menu → Custom themes…, which creates `themes.json`. A theme starts from a built-in one (`light`, `pad`, `gypsum`, `blue-base`, `fathom`, `ditto`, `dark`, `p7`, `safelight`, `cyanotype`, `anodic` or `mezzotint`) and changes only what you name, and tints and surfaces follow from `plate`, `ink`, `a` and `b`. Changes apply when you save, and Moire warns if a theme is hard to read:

```json
{ "themes": [{ "name": "Harbour", "extends": "anodic", "colors": { "plate": "#1c2326", "a": "#e0a050", "b": "#70b8d0" } }] }
```

To change a key, open Help → Edit keyboard shortcuts…, which creates `keys.json` with every command and its default, for example `{"stage": "S"}`. Changes apply when you save.

## Build from source

```sh
pnpm install
pnpm dev     # run against the last repo, or set MOIRE_REPO=path
pnpm dist    # packages for the current OS into dist/
```
