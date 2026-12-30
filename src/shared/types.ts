export type CompareMode =
  | { kind: "unstaged" }
  | { kind: "staged" }
  | { kind: "all" }
  | { kind: "commit"; sha: string }
  | { kind: "branches"; base: string; head: string; worktree?: boolean };

export interface SideInfo {
  kind: "commit" | "index" | "worktree" | "empty";
  rev?: string;
  label: string;
}

export type RepoState = "merging" | "rebasing" | "cherry-picking" | "reverting" | "bisecting";

export interface Worktree {
  path: string;
  branch: string | null;
  changes: number;
}

export interface Upstream {
  name: string;
  ahead: number;
  behind: number;
  fetchedAt: number | null;
}

export interface RepoInfo {
  root: string;
  name: string;
  branch: string | null;
  head: string | null;
  state?: RepoState;
  folder?: boolean;
  commonDir?: string;
}

export type FileStatus = "added" | "modified" | "deleted" | "renamed" | "untracked" | "conflicted" | "unchanged";

export interface DiffLine {
  kind: "ctx" | "add" | "del";
  text: string;
  oldNo?: number;
  newNo?: number;
  noNewline?: boolean;
  staged?: boolean;
}

export interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  header: string;
  lines: DiffLine[];
}

export interface FileDiff {
  path: string;
  oldPath?: string;
  status: FileStatus;
  oldMode?: string;
  newMode?: string;
  binary: boolean;
  blobs?: string;
  tooLarge?: boolean;
  unread?: boolean;
  staged?: "full" | "partial" | "none";
  changedSinceStaged?: boolean;
  alreadyStaged?: { stagedRanges: [number, number][]; deletionsAfter: number[] };
  noise?: string;
  additions: number;
  deletions: number;
  hunks: Hunk[];
  version?: string;
}

export interface DiffResult {
  repo: RepoInfo;
  a: SideInfo;
  b: SideInfo;
  files: FileDiff[];
  progress?: { stagedFiles: number; totalFiles: number; lines: { staged: number; total: number } };
  version: string;
}

export interface FileTree {
  files: string[];
  ignored: string[];
  unlisted?: string[];
}

export interface FileContents {
  a: string | null;
  b: string | null;
  hidden: boolean;
  binary?: boolean;
  missing?: string;
}

export interface BlobSize {
  bytes: number;
  lfsMissing?: boolean;
}

export interface EditorChoice {
  name: string;
  template: string;
  terminal: boolean;
}

export interface EditorChoices {
  installed: EditorChoice[];
  fromEnv: boolean;
}

export interface CommitRef {
  name: string;
  kind: "current" | "branch" | "remote" | "tag";
}

export interface CommitInfo {
  sha: string;
  short: string;
  subject: string;
  author: string;
  email: string;
  coauthors: string[];
  date: string;
  refs?: CommitRef[];
}

export interface CommitDetail extends CommitInfo {
  body: string;
}

export interface Refs {
  current: string | null;
  upstream: string | null;
  branches: string[];
  remotes: string[];
  tags: string[];
}

export type StageAction = "stage" | "unstage" | "discard";

export interface LineRef {
  hunk: number;
  line: number;
}

export type DiagramResult = { svg: string } | { error: string };

export interface StageRequest {
  mode: "unstaged" | "staged";
  action: StageAction;
  file: FileDiff;
  lines: LineRef[] | null;
  undoId?: string;
}

export interface StageAllRequest {
  mode: "unstaged" | "staged";
  files: FileDiff[];
}

export type UndoResult = { label: string; id: string } | { refused: string; id: string; saveAs: string };

export interface UpdateNotice {
  version: string;
  manualReason?: string;
}

export interface CopyItem {
  source: string;
  dest: string;
  clash: boolean;
}

export interface CopyPlan {
  dir: string;
  sources: string[];
  items: CopyItem[];
  skippedGitDirs: number;
  ignored: boolean;
}

export type ClashChoice = "skip" | "keep" | "replace";

export interface CopyResult {
  text: string;
  copied: number;
}

export interface ClashDiff {
  file: FileDiff;
  contents: FileContents | null;
  sizes: [number, number];
}

// Code the review points at: in the review's own snapshot, unless it names a commit or another repo.
export interface CodeRef {
  path: string;
  lines: [number, number];
  code: string;
  repo?: string;
  commit?: string;
}

export interface ReviewLine {
  say: string;
  ref?: CodeRef;
  paths: string[];
}

export type Block = { caption?: string } & (
  | { type: "slider"; label: string; stops: number[]; before: number[]; after: number[]; start: number; ok: string; bad: string }
  | { type: "count"; unit: string; before: number; after: number }
  | { type: "time"; unit: string; from: string; to: string; before: number[]; after: number[]; beforeSay: string; afterSay: string }
  | { type: "table"; head: string[]; rows: string[][] }
  | { type: "text"; before?: string; after?: string }
  | { type: "pictures"; before?: string; after?: string }
  | { type: "drawing"; svg: string; alt: string }
  | { type: "problem"; why: string }
);

export interface ReviewOption {
  do: string;
  cost?: string;
}

export interface ReviewStep {
  say: string;
  value?: string;
  ref?: CodeRef;
}

export interface DoneFix {
  was?: string;
  now: string;
  ref?: CodeRef;
}

export interface Point {
  id: string;
  tab: string;
  ask: string;
  situation: string;
  example?: string;
  show?: Block;
  options: ReviewOption[];
  pick: number | null;
  because?: string;
  steps: ReviewStep[];
  done?: DoneFix;
}

export interface Related {
  say: string;
  repo?: string;
  path?: string;
  review?: string;
}

export interface Review {
  id: string;
  title: string;
  worktree?: string;
  head?: string;
  start: string;
  end: string;
  after?: string;
  updates: string[];
  byAuthor: boolean;
  briefOnly: boolean;
  brief: {
    asked?: string;
    delivered: string;
    how: ReviewLine[];
    state?: string;
    todo: string[];
    related: Related[];
    show: Block[];
    missing: string[];
    extra: string[];
  };
  points: Point[];
  fix: ReviewLine[];
  rest: ReviewLine[];
}

export type PointAnswer = { asked: string } & ({ option: number; text: string } | { own: string });

export interface Seen {
  end: string;
  updates: number;
  done: string[];
}

export interface Answers {
  points: Record<string, PointAnswer>;
  back: Record<string, { text: string; done: string }>;
  marks: Record<string, string>;
  todo: string[];
  // What the agent was last sent for each question, and the state the question was in then.
  told: Record<string, { text: string; about: string }>;
  looked?: Seen;
  sent?: Seen;
  accepted?: Seen & { edited?: Record<string, string> };
}

export interface ShownReview {
  review: Review;
  answers: Answers;
  unreadAnswers?: string;
  problems: string[];
  files: string[];
  unmentioned: string[];
  drifted: string[];
  versions: Record<string, string>;
  sinceLooked: string[];
  badRefs: Record<string, string>;
  pictures: Record<string, number>;
  gone: boolean;
  commit?: { sha: string; short: string; subject: string };
}

export interface ReviewList {
  reviews: ShownReview[];
  broken: { id: string; error: string }[];
}
