import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { CommandId, ResolvedKeys } from "../shared/keymap";
import type {
  Answers,
  BlobSize,
  ClashChoice,
  ClashDiff,
  CommitDetail,
  CommitInfo,
  CompareMode,
  CopyPlan,
  CopyResult,
  DiagramResult,
  DiffResult,
  EditorChoices,
  FileContents,
  FileDiff,
  FileTree,
  Refs,
  RepoInfo,
  ReviewList,
  StageAllRequest,
  StageRequest,
  UndoResult,
  UpdateNotice,
  Upstream,
  Worktree,
} from "../shared/types";

const api = {
  platform: process.platform,
  initialRepo: (): Promise<RepoInfo | null> => ipcRenderer.invoke("repo:initial"),
  takeCompare: (): Promise<string[] | null> => ipcRenderer.invoke("repo:take-compare"),
  onCompare: (listener: () => void): (() => void) => {
    const handler = () => listener();
    ipcRenderer.on("repo:compare", handler);
    return () => {
      ipcRenderer.off("repo:compare", handler);
    };
  },
  openRepo: (path: string): Promise<RepoInfo | null> => ipcRenderer.invoke("repo:open", path),
  pickRepo: (from?: string): Promise<RepoInfo | null> => ipcRenderer.invoke("repo:pick", from),
  recentRepos: (): Promise<string[]> => ipcRenderer.invoke("repo:recent"),
  worktrees: (root: string): Promise<Worktree[]> => ipcRenderer.invoke("repo:worktrees", root),
  watch: (root: string): Promise<void> => ipcRenderer.invoke("repo:watch", root),
  watchFolders: (root: string, dirs: string[]): Promise<void> => ipcRenderer.invoke("repo:watchFolders", root, dirs),
  onRepoChanged: (listener: () => void): (() => void) => {
    const handler = () => listener();
    ipcRenderer.on("repo:changed", handler);
    return () => {
      ipcRenderer.off("repo:changed", handler);
    };
  },
  onZoom: (listener: (factor: number) => void): (() => void) => {
    const handler = (_e: unknown, factor: number) => listener(factor);
    ipcRenderer.on("zoom:changed", handler);
    return () => {
      ipcRenderer.off("zoom:changed", handler);
    };
  },
  zoom: (): Promise<number> => ipcRenderer.invoke("zoom:get"),
  resetZoom: (): Promise<void> => ipcRenderer.invoke("zoom:step", 0),
  stepZoom: (delta: -1 | 0 | 1): Promise<void> => ipcRenderer.invoke("zoom:step", delta),
  keys: (): Promise<ResolvedKeys> => ipcRenderer.invoke("keys:get"),
  editKeys: (): Promise<void> => ipcRenderer.invoke("keys:edit"),
  themes: (): Promise<string | null> => ipcRenderer.invoke("themes:get"),
  drawDiagram: (source: string, theme: Record<string, string | boolean>): Promise<DiagramResult> => ipcRenderer.invoke("diagram:draw", source, theme),
  editThemes: (): Promise<void> => ipcRenderer.invoke("themes:edit"),
  checkForUpdates: (): Promise<void> => ipcRenderer.invoke("app:check-updates"),
  reportIssue: (): Promise<void> => ipcRenderer.invoke("app:report-issue"),
  version: (): Promise<string> => ipcRenderer.invoke("app:version"),
  updateNotice: (): Promise<UpdateNotice | null> => ipcRenderer.invoke("update:get"),
  applyUpdate: (): Promise<void> => ipcRenderer.invoke("update:apply"),
  onUpdateNotice: (listener: (notice: UpdateNotice | null) => void): (() => void) => {
    const handler = (_e: unknown, notice: UpdateNotice | null) => listener(notice);
    ipcRenderer.on("update:notice", handler);
    return () => {
      ipcRenderer.off("update:notice", handler);
    };
  },
  onKeysChanged: (listener: () => void): (() => void) => {
    const handler = () => listener();
    ipcRenderer.on("keys:changed", handler);
    return () => {
      ipcRenderer.off("keys:changed", handler);
    };
  },
  onThemesChanged: (listener: () => void): (() => void) => {
    const handler = () => listener();
    ipcRenderer.on("themes:changed", handler);
    return () => {
      ipcRenderer.off("themes:changed", handler);
    };
  },
  onMenu: (listener: (id: CommandId, arg?: string) => void): (() => void) => {
    const handler = (_e: unknown, id: CommandId, arg?: string) => listener(id, arg);
    ipcRenderer.on("menu:command", handler);
    return () => {
      ipcRenderer.off("menu:command", handler);
    };
  },
  diff: (root: string, mode: CompareMode, ignoreWhitespace?: boolean): Promise<DiffResult> => ipcRenderer.invoke("git:diff", root, mode, ignoreWhitespace),
  fileContents: (root: string, mode: CompareMode, file: Pick<FileDiff, "path" | "oldPath" | "status">): Promise<FileContents> =>
    ipcRenderer.invoke("git:file", root, mode, file),
  manyContents: (root: string, mode: CompareMode, files: Pick<FileDiff, "path" | "oldPath" | "status">[]): Promise<FileContents[]> =>
    ipcRenderer.invoke("git:files", root, mode, files),
  blobSizes: (root: string, mode: CompareMode, file: Pick<FileDiff, "path" | "oldPath" | "status">): Promise<[BlobSize | null, BlobSize | null]> =>
    ipcRenderer.invoke("git:sizes", root, mode, file),
  tree: (root: string, mode: CompareMode): Promise<FileTree> => ipcRenderer.invoke("git:tree", root, mode),
  listDir: (root: string, dir: string): Promise<string[]> => ipcRenderer.invoke("git:dir", root, dir),
  commits: (root: string, limit: number): Promise<CommitInfo[]> => ipcRenderer.invoke("git:commits", root, limit),
  commitDetail: (root: string, rev: string): Promise<CommitDetail> => ipcRenderer.invoke("git:commit-detail", root, rev),
  branches: (root: string): Promise<Refs> => ipcRenderer.invoke("git:branches", root),
  compareMode: (root: string, args: string[]): Promise<CompareMode> => ipcRenderer.invoke("git:compare", root, args),
  upstream: (root: string): Promise<Upstream | null> => ipcRenderer.invoke("git:upstream", root),
  act: (root: string, req: StageRequest): Promise<string> => ipcRenderer.invoke("git:act", root, req),
  actAll: (root: string, req: StageAllRequest): Promise<string> => ipcRenderer.invoke("git:act-all", root, req),
  undo: (root: string, only?: string): Promise<UndoResult | null> => ipcRenderer.invoke("git:undo", root, only),
  saveDiscarded: (root: string, id: string): Promise<string> => ipcRenderer.invoke("git:save-discarded", root, id),
  dropDiscarded: (root: string, id: string): Promise<void> => ipcRenderer.invoke("git:drop-discarded", root, id),
  commit: (root: string, message: string): Promise<string> => ipcRenderer.invoke("git:commit", root, message),
  reviews: (root: string, mode: CompareMode): Promise<ReviewList> => ipcRenderer.invoke("review:list", root, mode),
  saveAnswers: (root: string, id: string, answers: Answers): Promise<void> => ipcRenderer.invoke("review:save", root, id, answers),
  onAnswered: (listener: () => void): (() => void) => {
    const handler = () => listener();
    ipcRenderer.on("review:answered", handler);
    return () => {
      ipcRenderer.off("review:answered", handler);
    };
  },
  reviewedFile: (root: string, rev: string, path: string): Promise<string | null> => ipcRenderer.invoke("review:file", root, rev, path),
  lineNow: (root: string, rev: string, path: string, line: number): Promise<number> => ipcRenderer.invoke("review:line", root, rev, path, line),
  openInEditor: (root: string, path: string, line: number): Promise<string | null> => ipcRenderer.invoke("editor:open", root, path, line),
  editors: (): Promise<EditorChoices> => ipcRenderer.invoke("editor:list"),
  chooseEditor: (template: string): Promise<string> => ipcRenderer.invoke("editor:choose", template),
  revealFile: (root: string, path: string): Promise<void> => ipcRenderer.invoke("file:reveal", root, path),
  openWithDefault: (root: string, path: string): Promise<void> => ipcRenderer.invoke("file:open", root, path),
  copy: (text: string): Promise<void> => ipcRenderer.invoke("clipboard:write", text),
  dragFile: (root: string, path: string): Promise<void> => ipcRenderer.invoke("file:drag", root, path),
  droppedPaths: (files: File[]): string[] =>
    files.map((file) => {
      const path = webUtils.getPathForFile(file);
      if (!path) throw new Error("Can't read this file. Try Copy files here… or paste it.");
      return path;
    }),
  planCopy: (root: string, sources: string[], dir: string): Promise<CopyPlan> => ipcRenderer.invoke("files:plan", root, sources, dir),
  copyIn: (root: string, plan: CopyPlan, decisions: Record<string, ClashChoice>): Promise<CopyResult> =>
    ipcRenderer.invoke("files:copy", root, plan, decisions),
  clashDiff: (root: string, source: string, dest: string): Promise<ClashDiff> => ipcRenderer.invoke("files:clash-diff", root, source, dest),
  clipboardFiles: (): Promise<string[]> => ipcRenderer.invoke("files:clipboard"),
  pickFiles: (): Promise<string[]> => ipcRenderer.invoke("files:pick"),
  setTheme: (frame: string, symbols: string): Promise<void> => ipcRenderer.invoke("window:theme", frame, symbols),
  devHooks: (): Promise<{ bench: boolean; screenshot: boolean; prefs: Record<string, string> | null }> => ipcRenderer.invoke("dev:hooks"),
  ready: (): Promise<void> => ipcRenderer.invoke("dev:ready"),
  benchReport: (result: string): Promise<void> => ipcRenderer.invoke("dev:bench-report", result),
};

contextBridge.exposeInMainWorld("moire", api);

export type MoireApi = typeof api;
