import { forwardRef, type ReactNode, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { refKey } from "../../../shared/review";
import type { CommandId } from "../../../shared/keymap";
import type { Answers, CodeRef, Point, ReviewLine, ShownReview } from "../../../shared/types";
import {
  accept,
  answerTo,
  editedSince,
  firstOpen,
  giveAnswer,
  isOpen,
  knownBugs,
  lostMarks,
  markSent,
  needsAgent,
  notDone,
  openCount,
  plural,
  putBack,
  reopen,
  seenNow,
  sentBack,
  setMark,
  sinceLooked,
  stageOf,
  staleAnswer,
  textForAgent,
  toggleTodo,
  withdraw,
  withDrafts,
} from "../model/review";
import type { Change } from "../useReviews";
import { type BlockContext, BlockView, Compare } from "./Blocks";
import { Key, keyText, useKeymap } from "./Key";
import { ReviewCode } from "./ReviewCode";
import { Strip } from "./Strip";

// The lines settle where you can see them before the next question takes this one's place.
const SETTLE_MS = 650;
const RESTORE_MS = 1000;
const PATHS_SHOWN = 3;
const FINE = "M-6 1.4h24M-6 3.8h24M-6 6.2h24M-6 8.6h24M-6 11h24";

interface Place {
  point: string | undefined;
  step: number;
  restOpen: boolean;
  drafts: Record<string, string>;
  writing: string[];
  scroll: number;
}

// Where you were in each review, for coming back from the diff.
const places = new Map<string, Place>();

export interface ReviewHandle {
  run(id: CommandId): boolean;
  digit(n: number): void;
}

interface Props {
  root: string;
  theme: string;
  shown: ShownReview;
  answers: Answers;
  change: Change;
  onOpenFile(path: string): void;
  onEdit(at: CodeRef, rev: string): void;
  onNotify(text: string): void;
  onChoices(count: number): void;
}

interface LineProps {
  text: string;
  answers: Answers;
  className?: string;
  lead?: string;
  onMark(line: string, note: string | null): void;
  children?: ReactNode;
}

function Line({ text, answers, className = "", lead, onMark, children }: LineProps) {
  const note = answers.marks[text];
  const marked = note !== undefined;
  // Focused as it appears, or the first letters typed would run as shortcuts.
  const justMarked = useRef(false);
  return (
    <div className={`rv-line ${className}${marked ? " is-marked" : ""}`}>
      <span className="rv-said">
        {lead && <b>{lead} </b>}
        {text}
      </span>
      <button
        className="rv-mark"
        aria-pressed={marked}
        aria-label={marked ? "Remove the mark" : "Mark as unclear"}
        data-tip={marked ? "Remove the mark" : "Ask the agent about this"}
        onClick={() => {
          justMarked.current = !marked;
          onMark(text, marked ? null : "");
        }}
      >
        ?
      </button>
      {children}
      {marked && (
        <input
          autoFocus={justMarked.current}
          className="rv-note"
          value={note}
          placeholder="What's unclear? You can leave this empty"
          aria-label="What's unclear"
          onChange={(e) => onMark(text, e.target.value)}
          onKeyDown={(e) => (e.key === "Enter" || e.key === "Escape") && e.currentTarget.blur()}
        />
      )}
    </div>
  );
}

function Paths({ paths, onOpen }: { paths: string[]; onOpen(path: string): void }) {
  const [all, setAll] = useState(false);
  const shown = all || paths.length <= PATHS_SHOWN ? paths : paths.slice(0, PATHS_SHOWN - 1);
  return (
    <span className="rv-paths">
      {shown.map((path) => (
        <button key={path} className="rv-ref" data-tip={`Show ${path} in the diff`} onClick={() => onOpen(path)}>
          {all || paths.length <= 1 ? path : path.split("/").pop()}
        </button>
      ))}
      {shown.length < paths.length && (
        <button className="rv-ref" onClick={() => setAll(true)}>
          {paths.length - shown.length} more
        </button>
      )}
    </span>
  );
}

const Settled = ({ on, done }: { on: boolean; done: boolean }) => (
  <svg className={`rv-reg${on ? " is-on" : ""}${done ? " is-done" : ""}`} viewBox="0 0 12 12" aria-hidden="true">
    <path d={FINE} />
    <path className="rv-reg-b" d={FINE} />
    {done && <path className="rv-reg-tick" d="M3 6.3l2.1 2.1L9 4.2" />}
  </svg>
);

export const ReviewPage = forwardRef<ReviewHandle, Props>(function ReviewPage(props, ref) {
  const { root, theme, shown, answers, change, onOpenFile, onEdit, onNotify, onChoices } = props;
  const { review: r, badRefs, pictures } = shown;
  const placeKey = `${root}:${r.id}`;
  const [was] = useState(() => places.get(placeKey));
  const [at, setAt] = useState(() => {
    const before = r.points.findIndex((p) => p.id === was?.point);
    const index = before >= 0 ? before : firstOpen(r, answers);
    return { id: r.points[index]?.id, index };
  });
  // By id, because the agent can add or restore a question above this one while you're answering it.
  const found = r.points.findIndex((p) => p.id === at.id);
  const i = found >= 0 ? found : Math.min(at.index, Math.max(0, r.points.length - 1));
  const point = r.points[i] as Point | undefined;
  const [step, setStep] = useState(was?.step ?? 0);
  const [drafts, setDrafts] = useState(was?.drafts ?? {});
  const [writing, setWriting] = useState(was?.writing ?? []);
  const own = !!point && writing.includes(point.id);
  const [peek, setPeek] = useState<string | null>(null);
  const [restOpen, setRestOpen] = useState(was?.restOpen ?? false);
  const [marking, setMarking] = useState(false);
  const [copying, setCopying] = useState<{ text: string; seen: string } | null>(null);
  const [moved, setMoved] = useState(0);
  const [said, setSaid] = useState<{ point: string; text: string } | null>(null);
  const [past, setPast] = useState<{ point: Point; was: Answers }[]>([]);
  const page = useRef<HTMLElement>(null);
  const band = useRef<HTMLDivElement>(null);
  const rest = useRef<HTMLDivElement>(null);
  const typeHere = useRef(false);
  const settling = useRef(0);
  const keymap = useKeymap();

  const stage = stageOf(shown, answers);
  const finished = stage === "accepted" || stage === "sent";
  const left = openCount(r, answers);
  const since = sinceLooked(shown, answers);
  const edited = editedSince(shown, answers);
  const lost = lostMarks(r, answers);
  const typed = withDrafts(r, Object.fromEntries(writing.map((id) => [id, drafts[id] ?? ""])))(answers);
  const context: BlockContext = { root, theme, pictures };
  const edit = (what: (answers: Answers) => Answers) => change(shown, what);
  const mark = (line: string, note: string | null) => edit(setMark(line, note));
  const lineProps = { answers, onMark: mark };

  const stopSettling = () => {
    clearTimeout(settling.current);
    settling.current = 0;
  };
  useEffect(() => {
    return stopSettling;
  }, []);

  const place = useRef<Place | null>(null);
  place.current = { point: point?.id, step, restOpen, drafts, writing, scroll: place.current?.scroll ?? was?.scroll ?? 0 };
  useEffect(() => {
    const el = page.current;
    if (!el) return;
    if (document.activeElement === document.body) el.focus({ preventScroll: true });
    const target = was?.scroll ?? 0;
    const back = () => {
      if (target && el.scrollTop < target) el.scrollTop = target;
    };
    back();
    // The code and pictures load after the page, and until then it's too short to scroll that far.
    const grown = new ResizeObserver(back);
    for (const child of el.children) grown.observe(child);
    const stop = window.setTimeout(() => grown.disconnect(), RESTORE_MS);
    const keep = () => place.current && (place.current.scroll = el.scrollTop);
    const mine = () => grown.disconnect();
    el.addEventListener("scroll", keep);
    el.addEventListener("wheel", mine, { passive: true });
    window.addEventListener("keydown", mine);
    return () => {
      clearTimeout(stop);
      grown.disconnect();
      el.removeEventListener("scroll", keep);
      el.removeEventListener("wheel", mine);
      window.removeEventListener("keydown", mine);
      if (place.current) places.set(placeKey, place.current);
    };
  }, [placeKey, was]);

  const ask = (next: number) => {
    stopSettling();
    typeHere.current = false;
    setAt({ id: r.points[next]?.id, index: next });
    setStep(0);
    setSaid(null);
    setMoved((n) => n + 1);
  };
  useLayoutEffect(() => {
    if (!moved || !page.current || !band.current) return;
    page.current.scrollTop = band.current.offsetTop;
    page.current.querySelector<HTMLElement>('.rv-tab[aria-pressed="true"]')?.focus({ preventScroll: true });
  }, [moved]);

  const stopWriting = () => setWriting((ids) => ids.filter((id) => id !== point?.id));
  const answer = (to: number | string) => {
    if (!point || settling.current) return;
    const given = answerTo(point, answers);
    if (!point.done && given && (typeof to === "string" ? given.own && given.text === to : given.option === to)) return stopWriting();
    const wasOpen = isOpen(point, answers);
    setPast((list) => [...list, { point, was: answers }]);
    edit(giveAnswer(point, to));
    stopWriting();
    setDrafts(({ [point.id]: _, ...others }) => others);
    setSaid({ point: point.tab, text: typeof to === "string" ? to : point.options[to].do });
    const next = r.points.findIndex((p, j) => j !== i && isOpen(p, answers));
    if (!wasOpen || next < 0) return;
    settling.current = window.setTimeout(() => ask(next), SETTLE_MS);
  };
  const undo = () => {
    const last = past.at(-1);
    if (!last) return onNotify("Nothing to undo in this review");
    setPast((list) => list.slice(0, -1));
    edit(putBack(last.point, last.was));
    const back = r.points.findIndex((p) => p.id === last.point.id);
    if (back >= 0) ask(back);
  };
  const openOwn = () => {
    if (!point || settling.current) return;
    typeHere.current = true;
    setWriting((ids) => [...ids.filter((id) => id !== point.id), point.id]);
    if (drafts[point.id] === undefined) {
      const given = answerTo(point, answers);
      setDrafts({ ...drafts, [point.id]: sentBack(point, answers) ?? (given?.own && !point.done ? given.text : "") });
    }
  };
  const submitOwn = () => {
    const text = point && drafts[point.id]?.trim();
    if (text) answer(text);
  };
  const doneWriting = () => {
    setWriting([]);
    setDrafts({});
    setSaid(null);
    setPast([]);
  };
  const copy = () => {
    stopSettling();
    setCopying({ text: textForAgent(r, typed), seen: JSON.stringify(seenNow(r)) });
  };
  const outdated = copying !== null && (copying.seen !== JSON.stringify(seenNow(r)) || copying.text !== textForAgent(r, typed));
  useEffect(() => {
    if (!outdated) return;
    setCopying(null);
    onNotify("This review just changed, so check it before you copy");
  }, [outdated, onNotify]);
  const finish = () => {
    if (finished) return;
    if (needsAgent(r, typed)) return copy();
    stopSettling();
    edit(() => accept(shown)(typed));
    doneWriting();
  };
  const copyNow = () => {
    if (copying === null || outdated) return;
    window.moire.copy(copying.text).then(
      () => {
        edit(() => markSent(r)(typed));
        doneWriting();
        setCopying(null);
      },
      () => onNotify("Couldn't reach the clipboard, so nothing was copied"),
    );
  };

  // Whether it had to be scrolled to. An answer to something off screen is likely a slip.
  const showOption = (n: number): boolean => {
    const [el, top, foot] = [page.current, band.current?.nextElementSibling, page.current?.querySelector(".rv-foot")];
    const title = el?.querySelectorAll(".rv-option > b")[n];
    if (!el || !top || !foot || !title) return false;
    const inView = () => {
      const at = title.getBoundingClientRect();
      return at.top >= top.getBoundingClientRect().bottom && at.bottom <= foot.getBoundingClientRect().top;
    };
    if (inView()) return false;
    el.scrollTop = band.current!.offsetTop;
    if (!inView()) title.scrollIntoView({ block: "nearest" });
    return true;
  };

  const choicesNow = point && !point.done ? point.options.length : 0;
  useEffect(() => {
    onChoices(choicesNow);
  }, [choicesNow, onChoices]);

  const moveQuestion = (by: 1 | -1) => r.points.length > 0 && ask(Math.max(0, Math.min(r.points.length - 1, i + by)));
  const moveStep = (by: 1 | -1) => {
    if (!point || point.done) return;
    setStep((s) => Math.max(0, Math.min(point.steps.length - 1, s + by)));
    page.current?.querySelector(".rv-steps")?.scrollIntoView({ block: "nearest" });
  };
  const toggleRest = () => {
    setRestOpen(!restOpen);
    if (!restOpen) requestAnimationFrame(() => void rest.current?.scrollIntoView({ block: "nearest" }));
  };
  const keys: Partial<Record<CommandId, () => void>> = {
    nextHunk: () => moveQuestion(1),
    prevHunk: () => moveQuestion(-1),
    nextStep: () => moveStep(1),
    prevStep: () => moveStep(-1),
    allFiles: toggleRest,
    preview: () => setMarking((on) => !on),
    undo,
    finish,
    cancel: () => (own ? stopWriting() : peek ? setPeek(null) : setMarking(false)),
  };
  useImperativeHandle(ref, () => ({
    run(id) {
      if (copying !== null) return true;
      keys[id]?.();
      return !!keys[id];
    },
    digit(n) {
      if (copying !== null || !point || point.done) return;
      if (finished) return onNotify(`You've ${stage === "accepted" ? "accepted" : "copied"} this review. Reopen it to change an answer.`);
      if (n < point.options.length && !showOption(n)) answer(n);
      else if (n === point.options.length) openOwn();
    },
  }));

  const code = (ref: CodeRef) => <ReviewCode root={root} end={r.end} at={ref} problem={badRefs[refKey(ref)]} onEdit={(at) => onEdit(at, at.commit ?? r.end)} />;
  const withCode = (line: ReviewLine, id: string) => (
    <Line key={id} text={line.say} {...lineProps}>
      {line.ref && (
        <button className={`rv-ref${badRefs[refKey(line.ref)] ? " is-bad" : ""}`} aria-expanded={peek === id} onClick={() => setPeek(peek === id ? null : id)}>
          {line.ref.path.split("/").pop()}:{line.ref.lines[0]}
        </button>
      )}
      {line.ref && peek === id && <div className="rv-peek">{code(line.ref)}</div>}
    </Line>
  );

  const { brief } = r;
  const kind = [r.briefOnly && "Small change, brief only", r.byAuthor && "Reviewed by the agent that wrote it"].filter(Boolean).join(". ");
  return (
    <main ref={page} className={`rv-page${marking ? " is-marking" : ""}`} tabIndex={-1} aria-label={`Review: ${r.title}`}>
      <div className="rv-wrap rv-brief">
        {shown.gone && (
          <p className="rv-problem">Git has deleted this review's snapshot, which it does after about two weeks. The text still shows, but its code can't.</p>
        )}
        {shown.unreadAnswers && <p className="rv-problem">Your saved answers can't be read, so nothing new is saved over them: {shown.unreadAnswers}</p>}
        {shown.problems.length > 0 && <p className="rv-problem">Part of this review can't be shown: {shown.problems.join("; ")}.</p>}
        {(stage === "changed" ? edited : shown.drifted).length > 0 && (
          <p className="rv-problem">
            {stage === "changed"
              ? "Edited since you accepted this:"
              : shown.commit
                ? "Edited before it was committed:"
                : "Edited since this review was written:"}{" "}
            <Paths paths={stage === "changed" ? edited : shown.drifted} onOpen={onOpenFile} />
          </p>
        )}
        {since && (
          <section className="rv-since">
            <h2>Since you last looked</h2>
            <ul>
              {since.fixes.map((p) => (
                <li key={p.id}>
                  <b>{p.tab}</b>
                  <span className="rv-was">{p.done!.was ?? p.options[0].do}</span>
                  <span className="rv-now">{p.done!.now}</span>
                </li>
              ))}
              {since.updates.map((text, n) => (
                <li key={n} className="is-wide">
                  {text}
                </li>
              ))}
            </ul>
            {since.files.length > 0 && (
              <p>
                Files changed: <Paths paths={since.files} onOpen={onOpenFile} />
              </p>
            )}
          </section>
        )}
        {lost.length > 0 && (
          <section className="rv-since">
            <h3>You marked these before the agent rewrote them</h3>
            {lost.map((text) => (
              <Line key={text} text={text} {...lineProps} />
            ))}
          </section>
        )}
        <div className="rv-meta">
          <b>{r.title}</b>
          <span>{plural(shown.files.length, "file")}</span>
          {brief.state && <span>{brief.state}</span>}
          {kind && <span>{kind}</span>}
        </div>
        <h1>{brief.delivered}</h1>
        {brief.asked && <p className="rv-asked">You asked: {brief.asked}</p>}
        <div className={brief.show.length ? "rv-two" : undefined}>
          <div>
            {brief.how.length > 0 && <h3>How it works now</h3>}
            {brief.how.map((line, n) => withCode(line, `how${n}`))}
            {brief.related.map(({ say, repo, path }) => (
              <Line key={say} text={say} lead={`${repo ?? path ?? "Other repo"}:`} {...lineProps} />
            ))}
            {r.fix.length > 0 && <h3 className="rv-gap rv-broken">Broken, and not fixed yet</h3>}
            {r.fix.map((line, n) => withCode(line, `fix${n}`))}
            {brief.missing.length > 0 && <h3 className="rv-gap">Not there</h3>}
            {brief.missing.map((text) => (
              <Line key={text} text={text} {...lineProps} />
            ))}
            {brief.extra.length > 0 && <h3 className="rv-gap">Done without being asked</h3>}
            {brief.extra.map((text) => (
              <Line key={text} text={text} {...lineProps} />
            ))}
            {brief.todo.map((text) => (
              <label key={text} className="rv-todo">
                <input type="checkbox" checked={answers.todo.includes(text)} onChange={() => edit(toggleTodo(text))} />
                <span>
                  <b>Left for you:</b> {text}
                </span>
              </label>
            ))}
          </div>
          {brief.show.length > 0 && (
            <div>
              {brief.show.map((block, n) => (
                <BlockView key={n} block={block} context={context} />
              ))}
            </div>
          )}
        </div>
      </div>

      {point ? (
        <>
          <div ref={band} />
          <div className="rv-band">
            <div className="rv-wrap">
              <Strip theme={theme} ids={r.points.map((p) => p.id)} bends={r.points.map((p, j) => (!isOpen(p, answers) ? 0 : j === i ? 1 : 0.66))} />
              <div className="rv-tabs" role="group" aria-label="Questions">
                {r.points.map((p, j) => (
                  <button
                    key={p.id}
                    className="rv-tab"
                    aria-pressed={j === i}
                    data-tip={p.tab}
                    aria-label={`${p.tab}, ${p.done ? "fixed" : isOpen(p, answers) ? "open" : "answered"}`}
                    onClick={() => ask(j)}
                  >
                    <Settled on={!isOpen(p, answers)} done={!!p.done} />
                    <b>{p.tab}</b>
                  </button>
                ))}
              </div>
            </div>
          </div>
          <section key={`${point.id}:${moved}`} className={`rv-wrap rv-question${moved ? " is-new" : ""}`}>
            <h2>{point.ask}</h2>
            <div className="rv-sides">
              <div>
                {point.done ? (
                  <div className="rv-block rv-swap">
                    <span className="rv-was">{point.done.was ?? point.options[0].do}</span>
                    <span className="rv-now">{point.done.now}</span>
                  </div>
                ) : (
                  <>
                    {point.situation && <Line text={point.situation} className="rv-situation" {...lineProps} />}
                    {point.show ? (
                      <BlockView block={point.show} context={context} note={point.example} />
                    ) : (
                      point.example && <p className="rv-hint">{point.example}</p>
                    )}
                  </>
                )}
              </div>
              <div>{choices(point)}</div>
            </div>
            {point.done
              ? point.done.ref && (
                  <div className="rv-route">
                    <h3>The code now</h3>
                    <div className="rv-done-code">{code(point.done.ref)}</div>
                  </div>
                )
              : route(point)}
          </section>
        </>
      ) : (
        <div className="rv-wrap rv-calm">
          <Strip ids={[]} bends={[]} theme={theme} />
          <p>{r.fix.length ? "No questions, but what's broken above isn't fixed yet." : "Nothing here needs your opinion."}</p>
        </div>
      )}

      {shown.unmentioned.length > 0 && (
        <div className="rv-wrap">
          <p className="rv-problem">
            Changed, but this review doesn't say why: <Paths paths={shown.unmentioned} onOpen={onOpenFile} />
          </p>
        </div>
      )}
      {r.rest.length > 0 && (
        <div ref={rest} className="rv-wrap rv-rest">
          <button className="rv-rest-head" aria-expanded={restOpen} onClick={toggleRest}>
            <h2>Everything else</h2>
            <span>{restOpen ? "Hide" : `${plural(r.rest.length, "line")}, nothing to decide`}</span>
            <Key id="allFiles" />
          </button>
          {restOpen &&
            r.rest.map((line, n) => (
              <Line key={n} text={line.say} {...lineProps}>
                {line.paths.length > 0 && <Paths paths={line.paths} onOpen={onOpenFile} />}
              </Line>
            ))}
        </div>
      )}

      <footer className="rv-foot">
        <div className="rv-wrap">{foot()}</div>
      </footer>
      {copying !== null && (
        <Compare small onClose={() => setCopying(null)}>
          <h3>What the agent gets</h3>
          <textarea readOnly aria-label="Text for the agent" value={copying.text} />
          <div className="rv-acts">
            <button className="btn" onClick={() => setCopying(null)}>
              Close
            </button>
            <button className="btn is-ink" data-first onClick={copyNow}>
              Copy
            </button>
          </div>
        </Compare>
      )}
    </main>
  );

  function choices(p: Point) {
    const given = answerTo(p, answers);
    const back = sentBack(p, answers);
    const before = staleAnswer(p, answers);
    const write = own && (
      <div className="rv-own">
        <textarea
          autoFocus={typeHere.current}
          aria-label="Your answer"
          placeholder="Tell the agent what you want instead"
          value={drafts[p.id] ?? ""}
          onChange={(e) => setDrafts({ ...drafts, [p.id]: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Escape") stopWriting();
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submitOwn();
          }}
        />
        <button className="btn is-ink" onClick={submitOwn}>
          Use this
        </button>
      </div>
    );
    if (p.done)
      return (
        <>
          <h3>{given ? "Your answer" : "The agent's pick"}</h3>
          <p>{given?.text ?? p.options[p.pick ?? 0].do}</p>
          <p className="rv-settled">{back === null ? "The agent has done this." : `You sent it back: ${back}`}</p>
          {write || (
            <div className="rv-acts is-left">
              <button className="btn" onClick={openOwn}>
                {back === null ? "It's still not right" : "Change this"}
              </button>
              {back !== null && (
                <button className="btn" onClick={() => edit(withdraw(p))}>
                  It's fine after all
                </button>
              )}
            </div>
          )}
        </>
      );
    return (
      <>
        <h3>What do you want?</h3>
        <div className="rv-options">
          {p.options.map((option, n) => (
            <button key={n} className={`rv-option${p.pick === n ? " is-pick" : ""}`} aria-pressed={given?.option === n} onClick={() => answer(n)}>
              <kbd>{n}</kbd>
              <b>{option.do}</b>
              {p.pick === n && (
                <small className="rv-pick">
                  <em>Agent's pick.</em> {p.because}
                </small>
              )}
              {option.cost && <small>{option.cost}</small>}
            </button>
          ))}
          {write || (
            <button className="rv-option" aria-pressed={!!given?.own} onClick={openOwn}>
              <kbd>{p.options.length}</kbd>
              <b>{given?.own ? given.text : "Something else"}</b>
            </button>
          )}
        </div>
        {before && <p className="rv-hint">The agent changed this question. You had answered: {before}</p>}
        {!given && <p className="rv-hint">{p.pick === null ? "Skip it and it stays as it is." : "Skip it and the agent goes with its pick."}</p>}
      </>
    );
  }

  function route(p: Point) {
    if (!p.steps.length) return null;
    const now = Math.min(step, p.steps.length - 1);
    const at = p.steps[now].ref;
    return (
      <div className="rv-route">
        <h3>How it gets there</h3>
        <div className="rv-steps">
          <ol>
            {p.steps.map((s, n) => (
              <li key={n}>
                <button className="rv-step" aria-current={now === n ? "step" : undefined} onClick={() => setStep(n)}>
                  <i>{n + 1}</i>
                  <span>{s.say}</span>
                  {s.value && <em>{s.value}</em>}
                </button>
              </li>
            ))}
          </ol>
          <div>{at ? code(at) : <p className="rv-hint">The review doesn't point at code for this step.</p>}</div>
        </div>
      </div>
    );
  }

  function foot() {
    if (finished)
      return (
        <>
          <p role="status">
            {stage === "accepted" ? "Accepted." : "Copied."}{" "}
            <span>{stage === "accepted" ? "Moire tells you if these files change later." : "Paste it to the agent. This page updates when it's done."}</span>
          </p>
          <div className="rv-acts">
            <button className="btn" onClick={() => edit(reopen)}>
              Reopen
            </button>
          </div>
        </>
      );
    const total = r.points.length;
    const open = openCount(r, typed);
    const followed = r.points.some((p) => p.pick === null && isOpen(p, typed))
      ? "Open ones without a pick stay as they are."
      : "Open ones follow the agent's pick.";
    const marks = Object.keys(answers.marks).length;
    const undone = since ? notDone(r, answers) : 0;
    const tally = since?.fixes.length
      ? `The agent came back: ${since.fixes.length} fixed${undone ? `, ${undone} not done yet` : ""}`
      : !total
        ? r.fix.length
          ? knownBugs(r)
          : "Nothing to decide"
        : open === total
          ? `${plural(total, "question")} open`
          : open
            ? `${total - open} answered, ${open} open`
            : "All answered";
    return (
      <>
        <p role="status">
          {said ? `${said.point}: ${said.text}. ` : `${tally}${total && r.fix.length ? `, ${knownBugs(r)}` : ""}${marks ? `, ${marks} marked` : ""}. `}
          {since && !said ? (
            <button className="rv-link" onClick={() => page.current?.scrollTo({ top: 0 })}>
              See what changed
            </button>
          ) : (
            <span>{said ? (left ? `${left} still open.` : "That was the last one.") : open ? followed : ""}</span>
          )}
        </p>
        <div className="rv-acts">
          {past.length > 0 && (
            <button className="btn" data-tip={`Undo (${keyText(keymap, "undo")})`} onClick={undo}>
              Undo
            </button>
          )}
          <button className="btn is-ink" onClick={finish}>
            {needsAgent(r, typed) ? "Copy for the agent" : r.fix.length ? "Accept anyway" : "Accept"}
            <Key id="finish" />
          </button>
        </div>
      </>
    );
  }
});
