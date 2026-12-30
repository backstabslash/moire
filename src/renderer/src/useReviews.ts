import { useCallback, useEffect, useRef, useState } from "react";
import type { Answers, CompareMode, RepoInfo, ReviewList, ShownReview } from "../../shared/types";
import { answersNow, seenNow } from "./model/review";

const NONE: ReviewList = { reviews: [], broken: [] };

export function useReviews(repo: RepoInfo | null, mode: CompareMode, refreshTick: number, onError: (e: unknown) => void) {
  const view = mode.kind === "commit" || mode.kind === "branches" ? JSON.stringify(mode) : "working";
  const key = `${repo?.root}:${view}`;
  const [read, setRead] = useState<{ key: string; list: ReviewList }>({ key: "", list: NONE });
  const [given, setGiven] = useState<Readonly<Record<string, Answers>>>({});
  const latest = useRef(given);
  latest.current = given;
  const unsaved = useRef(new Map<string, Answers>());
  const saves = useRef(0);
  const [answered, setAnswered] = useState(0);
  const failed = useRef(onError);
  failed.current = onError;

  useEffect(() => {
    return window.moire.onAnswered(() => setAnswered((n) => n + 1));
  }, []);

  useEffect(() => {
    if (!repo) return;
    let stale = false;
    const savedBefore = saves.current;
    window.moire.reviews(repo.root, mode).then(
      (list) => {
        if (stale) return;
        setRead((cur) => (cur.key === key && JSON.stringify(cur.list) === JSON.stringify(list) ? cur : { key, list }));
        // Another worktree may have answered since, so the file wins over anything already saved from here.
        if (saves.current === savedBefore) setGiven((cur) => Object.fromEntries(Object.entries(cur).filter(([id]) => unsaved.current.has(id))));
      },
      (e) => !stale && failed.current(e),
    );
    return () => {
      stale = true;
    };
  }, [repo, key, refreshTick, answered]);

  const root = repo?.root;
  const answersOf = useCallback(
    ({ review, answers }: ShownReview) => {
      const have = answersNow(review, given[`${root}:${review.id}`] ?? answers);
      return have.looked ? have : { ...have, looked: seenNow(review) };
    },
    [given, root],
  );
  const change = useCallback(
    ({ review, answers, unreadAnswers }: ShownReview, edit: (answers: Answers) => Answers) => {
      if (!root) return;
      if (unreadAnswers) return failed.current(new Error("Your saved answers can't be read, so nothing new is saved over them"));
      const id = `${root}:${review.id}`;
      const have = answersNow(review, latest.current[id] ?? answers);
      const next = edit(have.looked ? have : { ...have, looked: seenNow(review) });
      latest.current = { ...latest.current, [id]: next };
      setGiven(latest.current);
      unsaved.current.set(id, next);
      window.moire.saveAnswers(root, review.id, next).then(
        () => {
          saves.current++;
          if (unsaved.current.get(id) === next) unsaved.current.delete(id);
        },
        (e) => failed.current(e),
      );
    },
    [root],
  );
  return { key, loaded: read.key === key, list: read.key === key ? read.list : NONE, answersOf, change };
}

export type Change = ReturnType<typeof useReviews>["change"];
