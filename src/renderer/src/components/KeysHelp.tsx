import { useEffect, useRef, useState } from "react";
import { type CommandId, COMMAND_IDS, COMMANDS, GROUPS, keyLabel, strokeLabel } from "../../../shared/keymap";
import { MAC, useKeymap } from "./Key";

// The same keys mean other things while a review is open.
const ON_A_REVIEW: [CommandId[], string][] = [
  [["nextHunk", "prevHunk"], "Next or previous question"],
  [["nextStep", "prevStep"], "Next or previous step"],
  [["nextFile", "prevFile"], "Next or previous review"],
  [["preview"], "Mark a line to ask about"],
  [["allFiles"], "Everything else"],
  [["undo"], "Undo an answer"],
  [["finish"], "Copy for the agent, or accept"],
  [["review"], "Back to the diff"],
];

interface Props {
  hints: boolean;
  onHints(on: boolean): void;
  onClose(): void;
  onEdit(): void;
}

export function KeysHelp({ hints, onHints, onClose, onEdit }: Props) {
  const keymap = useKeymap();
  const ref = useRef<HTMLDivElement>(null);
  const [version, setVersion] = useState("");
  useEffect(() => {
    void window.moire.version().then(setVersion);
  }, []);

  useEffect(() => {
    // The status bar's button toggles this dialog, so closing here too would let its click reopen it.
    const away = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node) && !(event.target as Element).closest?.('[data-command="help"]')) onClose();
    };
    const esc = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [onClose]);

  return (
    <div className="keys-help" role="dialog" aria-label="Keyboard shortcuts" ref={ref}>
      <div className="keys-groups">
        {GROUPS.map((group) => (
          <section key={group}>
            <h3>{group}</h3>
            {COMMAND_IDS.filter((id) => COMMANDS[id].group === group && keymap.keys[id].length).map((id) => (
              <div className="keys-row" key={id} data-tip={`"${id}" in keys.json`}>
                <span>{COMMANDS[id].label}</span>
                <span>
                  {keymap.keys[id].map((key) => (
                    <kbd key={key}>{strokeLabel(key, MAC)}</kbd>
                  ))}
                </span>
              </div>
            ))}
          </section>
        ))}
        <section>
          <h3>On a review</h3>
          <div className="keys-row">
            <span>Answer the question</span>
            <span>
              <kbd>0–9</kbd>
            </span>
          </div>
          {ON_A_REVIEW.map(([ids, label]) => (
            <div className="keys-row" key={label}>
              <span>{label}</span>
              <span>{ids.map((id) => keyLabel(keymap, id, MAC) && <kbd key={id}>{keyLabel(keymap, id, MAC)}</kbd>)}</span>
            </div>
          ))}
        </section>
      </div>
      <div className="keys-foot">
        <label className="keys-hints">
          <input type="checkbox" checked={hints} onChange={(e) => onHints(e.target.checked)} />
          <span>Show shortcuts on buttons</span>
        </label>
        <span className="keys-version">{version && `moire ${version}`}</span>
        <span>Click or drag line numbers to select lines, Shift-click to extend.</span>
        <span className="keys-links">
          <button onClick={onEdit}>Edit keyboard shortcuts…</button>
          <button onClick={() => void window.moire.reportIssue()}>Report an issue…</button>
          <button onClick={() => void window.moire.checkForUpdates()}>Check for updates…</button>
        </span>
      </div>
    </div>
  );
}
