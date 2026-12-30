import { useEffect, useState } from "react";
import type { FileDiff, UpdateNotice } from "../../../shared/types";
import { type CommandId, COMMANDS, keyLabel } from "../../../shared/keymap";
import { keyText, MAC, useKeymap } from "./Key";
import { Mark } from "./Mark";

function ago(ms: number) {
  const s = Math.round(ms / 1000);
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

interface Props {
  loadedAt: number | null;
  files: FileDiff[];
  error: string | null;
  actions: "unstaged" | "staged" | null;
  zoom: number;
  hints?: boolean;
  folder?: boolean;
  review?: { options: number; questions: number; many: boolean } | null;
  onCommand(id: CommandId): void;
}

export function StatusBar({ loadedAt, files, error, actions, zoom, hints = true, folder = false, review = null, onCommand }: Props) {
  const keymap = useKeymap();
  const hint = (ids: CommandId[], text: string, run = ids[0]) => {
    const bound = ids.filter((id) => keymap.keys[id].length);
    if (!bound.length) return null;
    const keys = bound.map((id) => keyLabel(keymap, id, MAC));
    const title = bound.map((id) => `${COMMANDS[id].label} (${keyText(keymap, id)})`).join(", ");
    return (
      <button data-tip={title} data-command={run} onClick={() => onCommand(run)}>
        <kbd>{keys.join("") === "12345" ? "1–5" : keys.join(" ")}</kbd>
        {text}
      </button>
    );
  };
  const [update, setUpdate] = useState<UpdateNotice | null>(null);
  useEffect(() => {
    void window.moire.updateNotice().then(setUpdate);
    return window.moire.onUpdateNotice(setUpdate);
  }, []);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);

  let adds = 0;
  let dels = 0;
  for (const f of files) {
    adds += f.additions;
    dels += f.deletions;
  }

  return (
    <footer className="status">
      <span className="live">
        <Mark />
        {loadedAt ? `Updated ${ago(Math.max(0, now - loadedAt))}` : "moire"}
      </span>
      {files.length > 0 && (
        <span>
          {files.length} {files.length === 1 ? "file" : "files"}, <span className="s-add">+{adds}</span> <span className="s-del">−{dels}</span>
        </span>
      )}
      {zoom !== 1 && (
        <button className="zoom" data-tip="Reset zoom to 100%" onClick={() => window.moire.resetZoom()}>
          {Math.round(zoom * 100)}%
        </button>
      )}
      {error && (
        <span className="error" data-tip={error}>
          {error}
        </span>
      )}
      <span className="keys">
        {review && (
          <span className="keys-list">
            {review.options > 0 && (
              <span className="key-hint">
                <kbd>0–{review.options}</kbd>
                answer
              </span>
            )}
            {review.questions > 1 && hint(["nextHunk", "prevHunk"], "question")}
            {review.options > 0 && hint(["prevStep", "nextStep"], "step", "nextStep")}
            {review.many && hint(["prevFile", "nextFile"], "review", "nextFile")}
            {hint(["preview"], "mark")}
            {hint(["allFiles"], "everything else")}
            {hint(["finish"], "finish")}
            {hint(["review"], "diff")}
          </span>
        )}
        {hints && !review && (
          <span className="keys-list">
            {!folder && hint(["nextHunk", "prevHunk"], "hunk")}
            {!folder && hint(["prevFile", "nextFile"], "file", "nextFile")}
            {!folder && hint(["blinkHold"], "blink", "blink")}
            {actions && hint(["stage"], actions === "staged" ? "unstage" : "stage")}
            {actions === "unstaged" && hint(["discard"], "discard")}
            {actions && hint(["undo"], "undo")}
            {hint(["copyMarkdown"], "copy")}
            {hint(["search"], "search")}
            {hint(["openEditor"], "editor")}
            {!folder && (
              <>
                {hint(["fullFile"], "full file")}
                {hint(["layout"], "layout")}
                {hint(["unstaged", "staged", "all", "commit", "branches"], "compare", "compare")}
              </>
            )}
          </span>
        )}
        {hint(["help"], "all keys")}
      </span>
      {update && (
        <button
          className="update"
          data-tip={update.manualReason ? `${update.manualReason} Opens the release page.` : `Restarts moire on version ${update.version}`}
          onClick={() => void window.moire.applyUpdate()}
        >
          {update.manualReason ? `Get moire ${update.version}` : "Restart to update"}
        </button>
      )}
    </footer>
  );
}
