import type { ReactNode } from "react";
import type { CompareMode } from "../../../shared/types";
import { Key } from "./Key";
import { Rings } from "./Mark";

const COPY: Record<CompareMode["kind"], [string, ReactNode]> = {
  unstaged: ["Nothing unstaged.", "The working tree matches the index. New edits show up here as they happen."],
  staged: ["Nothing staged.", "The index matches HEAD."],
  all: ["Working tree matches HEAD.", "When an agent saves a file, its changes show up here as they happen."],
  commit: ["This commit changes nothing.", "It may be a merge or an empty commit."],
  branches: ["Nothing to review.", "The branch has no changes since it split from the base."],
};

interface NoChangesProps {
  mode: CompareMode;
  copy?: [string, ReactNode];
  actions?: ReactNode;
  review?: { count: number; onShow(): void } | null;
  onBranches(): void;
  onAllFiles(): void;
}

export function NoChanges({ mode, copy, actions, review, onBranches, onAllFiles }: NoChangesProps) {
  const [title, text] = copy ?? COPY[mode.kind];
  return (
    <div className="empty-state">
      <div className="empty-inner">
        <Rings />
        <div>
          <h2>{title}</h2>
          <p>{text}</p>
          <div className="empty-actions">
            {review && (
              <button className="btn is-ink" onClick={review.onShow}>
                {review.count === 1 ? "Open its review" : `Open ${review.count} reviews`}
                <Key id="review" />
              </button>
            )}
            {actions ?? (
              <>
                {mode.kind !== "branches" && (
                  <button className="btn" onClick={onBranches}>
                    Compare with a branch
                    <Key id="branches" />
                  </button>
                )}
                <button className="btn" onClick={onAllFiles}>
                  All files
                  <Key id="allFiles" />
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function NoRepo({ error, onPick }: { error: string | null; onPick(): void }) {
  return (
    <div className="empty-state">
      <div className="empty-inner">
        <Rings />
        <div>
          <h2>Open a repository.</h2>
          {!error?.startsWith("git isn't installed") && (
            <p>
              Pick a git repository to review its changes, or any folder to read its files. From a terminal, run <code>moire path/to/repo</code>.
            </p>
          )}
          {error && <p className="s-del">{error}</p>}
          <button className="btn" onClick={onPick}>
            Choose folder
            <Key id="openRepo" />
          </button>
        </div>
      </div>
    </div>
  );
}
