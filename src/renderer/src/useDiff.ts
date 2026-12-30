import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CompareMode, DiffResult, RepoInfo } from "../../shared/types";
import { fileKey, remember } from "./model/files";

// Matches the .file.is-fresh animation.
const FRESH_MS = 2400;

interface Loaded {
  view: string;
  mode: CompareMode;
  result: DiffResult;
  writes: number;
  changes: number;
}

export interface DiffEvents {
  prefetch(root: string, mode: CompareMode, result: DiffResult): Promise<void>;
  loaded(result: DiffResult, mode: CompareMode, sameView: boolean): void;
  switched(result: DiffResult, mode: CompareMode): void;
  error(e: unknown): void;
}

export function useDiff(repo: RepoInfo | null, wantMode: CompareMode, ignoreWhitespace: boolean, events: DiffEvents) {
  const on = useRef(events);
  on.current = events;
  const hideWhitespace = useRef(ignoreWhitespace);
  hideWhitespace.current = ignoreWhitespace;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const viewCache = useRef(new Map<string, Loaded>());
  const writes = useRef(0);
  const changes = useRef(0);
  const cachedSinceLastWriteOrChange = (view: string) => {
    const entry = viewCache.current.get(view);
    return entry?.writes === writes.current && entry.changes === changes.current ? entry : undefined;
  };
  const loadedView = useRef<string | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [fresh, setFresh] = useState<{ paths: ReadonlySet<string>; at: number } | null>(null);
  const loadedKeys = useRef(new Map<string, string>());
  const acting = useRef(false);
  const [busy, setBusy] = useState(false);
  const settleAt = useRef(Infinity);
  const setActing = useCallback((on: boolean) => {
    acting.current = on;
    if (on) settleAt.current = Infinity;
    setBusy(on);
  }, []);
  const startActing = useCallback(() => setActing(true), [setActing]);
  const settle = useCallback(() => {
    writes.current++;
    setRefreshTick((t) => (settleAt.current = t + 1));
  }, []);
  const refresh = useCallback(() => setRefreshTick((t) => t + 1), []);
  const reset = useCallback(() => setLoaded(null), []);

  const wantKey = JSON.stringify(wantMode);
  const wantView = `${repo?.root}:${wantKey}:${ignoreWhitespace}`;
  const showing = useRef<Loaded | null>(null);
  const viewToShow = (): Loaded | null => {
    if (loaded?.view === wantView) return loaded;
    const outdatedButOnScreen = showing.current?.view === wantView ? showing.current : null;
    return cachedSinceLastWriteOrChange(wantView) ?? outdatedButOnScreen ?? loaded;
  };
  const shown = viewToShow();
  showing.current = shown;

  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  useEffect(() => {
    if (!repo) return;
    window.moire.watch(repo.root).catch((e) => on.current.error(e));
    return window.moire.onRepoChanged(() => {
      changes.current++;
      refresh();
    });
  }, [repo, refresh]);

  useEffect(() => {
    if (!fresh) return;
    const t = setTimeout(() => setFresh(null), FRESH_MS);
    return () => clearTimeout(t);
  }, [fresh]);

  const preloadViews = useCallback((root: string, except: string, force: boolean) => {
    for (const kind of ["unstaged", "staged", "all"] as const) {
      const view = `${root}:${JSON.stringify({ kind })}:${hideWhitespace.current}`;
      if (view === except || (!force && cachedSinceLastWriteOrChange(view))) continue;
      const [at, seen] = [writes.current, changes.current];
      window.moire.diff(root, { kind }, hideWhitespace.current).then(
        (result) => remember(viewCache.current, view, { view, mode: { kind }, result, writes: at, changes: seen }),
        () => viewCache.current.delete(view),
      );
    }
  }, []);

  useEffect(() => {
    if (!repo) return;
    let stale = false;
    const view = `${repo.root}:${wantKey}:${ignoreWhitespace}`;
    const at = writes.current;
    let seen = changes.current;
    window.moire.diff(repo.root, wantMode, ignoreWhitespace).then(
      async (result) => {
        if (stale) return;
        await on.current.prefetch(repo.root, wantMode, result);
        if (stale) return;
        const cached = viewCache.current.get(view);
        // This load can see an outside change before the watcher reports it, and then the other views are out of date too.
        if (cached?.writes === at && cached.changes === changes.current && cached.result.version !== result.version) seen = ++changes.current;
        const same = cached?.writes === at && cached.result.version === result.version;
        const next = same ? (cached.changes === seen ? cached : { ...cached, changes: seen }) : { view, mode: wantMode, result, writes: at, changes: seen };
        remember(viewCache.current, view, next);
        setLoaded(next);
        setLoadedAt(Date.now());
        const settled = acting.current && refreshTick >= settleAt.current;
        if (refreshTick >= settleAt.current) setActing(false);
        const sameView = loadedView.current === view;
        loadedView.current = view;
        if (!sameView || settled) preloadViews(repo.root, view, settled);
        const keys = new Map(result.files.map((f) => [f.path, fileKey(wantKey, f)]));
        const changed = [...keys].filter(([path, key]) => loadedKeys.current.get(path) !== key).map(([path]) => path);
        if (sameView && !acting.current && changed.length) setFresh({ paths: new Set(changed), at: Date.now() });
        loadedKeys.current = keys;
        on.current.loaded(result, wantMode, sameView);
      },
      (e) => {
        if (refreshTick >= settleAt.current) setActing(false);
        if (!stale) on.current.error(e);
      },
    );
    return () => {
      stale = true;
    };
  }, [repo, wantKey, ignoreWhitespace, refreshTick]);

  useLayoutEffect(() => {
    const cached = cachedSinceLastWriteOrChange(wantView);
    if (cached) on.current.switched(cached.result, cached.mode);
  }, [wantView]);

  return {
    mode: shown?.mode ?? wantMode,
    diff: shown?.result ?? null,
    loadedAt,
    fresh,
    refreshTick,
    refresh,
    reset,
    busy,
    acting,
    startActing,
    settle,
  };
}
