import { type ReactNode, useEffect, useRef, useState } from "react";
import plex from "@fontsource/ibm-plex-sans-condensed/files/ibm-plex-sans-condensed-latin-400-normal.woff2?inline";
import type { Block } from "../../../shared/types";
import { amount, inTheme, tickCounts } from "../model/review";
import { mediaUrl } from "./Enlarged";

type Side = "a" | "b";
type Of<T extends Block["type"]> = Extract<Block, { type: T }>;
const NAMES = { a: "Before", b: "After" };
const LANE = 600;

export const Tag = ({ side }: { side: Side }) => <span className={`plate-tag tag-${side}`}>{side.toUpperCase()}</span>;

function Ticks({ all, solid, off }: { all: number; solid: number; off?: { from: number; to: number } }) {
  const step = LANE / all;
  const width = Math.max(1.2, Math.min(7, step * 0.42));
  return (
    <svg className="rv-lane" viewBox={`0 0 ${LANE} 32`} preserveAspectRatio="none" aria-hidden="true">
      {Array.from({ length: all }, (_, i) => {
        const bad = off && i >= off.from && i < off.to;
        const kind = bad ? "is-bad" : i < solid ? "" : "is-off";
        const x = (i + 0.5) * step;
        return <line key={i} className={`rv-tick ${kind}`} x1={x} x2={x} y1={bad ? 16 : 2} y2={bad ? 32 : 30} strokeWidth={width} />;
      })}
    </svg>
  );
}

const Head = ({ side, value, unit, more, bad }: { side: Side; value?: string; unit?: string; more?: string; bad?: boolean }) => (
  <div className="rv-lane-head">
    <Tag side={side} />
    <span>{NAMES[side]}</span>
    {value !== undefined && <strong>{value}</strong>}
    {unit && <span>{unit}</span>}
    {more && <em className={bad ? "is-bad" : undefined}>{more}</em>}
  </div>
);

function Slider({ block: b }: { block: Of<"slider"> }) {
  const [at, setAt] = useState(b.start);
  const i = Math.min(at, b.stops.length - 1);
  const [n, max] = [b.stops[i], b.stops.at(-1)!];
  const lane = (side: Side, ok: number) => {
    const [all, solid, sent] = tickCounts(max, ok, n);
    return (
      <div>
        <Head side={side} value={amount(ok)} unit={b.ok} more={n > ok ? `${amount(n - ok)} ${b.bad}` : undefined} bad />
        <Ticks all={all} solid={solid} off={{ from: solid, to: sent }} />
      </div>
    );
  };
  return (
    <div className="rv-block">
      {lane("a", b.before[i])}
      {lane("b", b.after[i])}
      <label className="rv-dial">
        {b.label}
        <input
          type="range"
          min={0}
          max={b.stops.length - 1}
          value={i}
          aria-valuetext={amount(n)}
          style={{ "--stops": b.stops.length - 1 } as React.CSSProperties}
          onChange={(e) => setAt(Number(e.target.value))}
        />
        <strong>{amount(n)}</strong>
      </label>
    </div>
  );
}

function Count({ block: b }: { block: Of<"count"> }) {
  const [all, before, after] = tickCounts(Math.max(b.before, b.after), b.before, b.after);
  const gap = b.after - b.before;
  return (
    <div className="rv-block">
      <Head side="a" value={amount(b.before)} unit={b.unit} />
      <Ticks all={all} solid={before} />
      <Head side="b" value={amount(b.after)} unit={b.unit} more={gap ? `${amount(Math.abs(gap))} ${gap > 0 ? "more" : "fewer"}` : undefined} />
      <Ticks all={all} solid={after} />
    </div>
  );
}

const TIME_HEIGHT = 120;

function Time({ block: b }: { block: Of<"time"> }) {
  const top = Math.max(...b.before, ...b.after) || 1;
  const y = (v: number) => TIME_HEIGHT - 4 - (v / top) * (TIME_HEIGHT - 8);
  const step = LANE / b.after.length;
  const before = b.before.length > 1 ? b.before : [b.before[0], b.before[0]];
  return (
    <div className="rv-block rv-time">
      <Head side="a" unit={b.beforeSay} />
      <Head side="b" unit={b.afterSay} />
      <svg viewBox={`0 0 ${LANE} ${TIME_HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={`${b.unit}. Before: ${b.beforeSay}. After: ${b.afterSay}.`}>
        <path
          className="rv-after"
          strokeWidth={Math.min(5, step * 0.4)}
          d={b.after.map((v, i) => `M${(i + 0.5) * step} ${TIME_HEIGHT - 3}V${y(v)}`).join("")}
        />
        <path className="rv-before" vectorEffect="non-scaling-stroke" d={`M${before.map((v, i) => `${(i * LANE) / (before.length - 1)} ${y(v)}`).join("L")}`} />
      </svg>
      <div className="rv-axis">
        <span>{b.from}</span>
        <span>{b.unit}</span>
        <span>{b.to}</span>
      </div>
    </div>
  );
}

const sideOf = (head: string): Side | null => (/^before$/i.test(head.trim()) ? "a" : /^after$/i.test(head.trim()) ? "b" : null);

const Table = ({ block: b }: { block: Of<"table"> }) => (
  <div className="rv-block rv-table">
    <table>
      {b.head.some(Boolean) && (
        <thead>
          <tr>
            {b.head.map((h, i) => (
              <th key={i}>
                {sideOf(h) && <Tag side={sideOf(h)!} />}
                {h}
              </th>
            ))}
          </tr>
        </thead>
      )}
      <tbody>
        {b.rows.map((row, i) => (
          <tr key={i}>
            {row.map((cell, j) => (
              <td key={j}>{j ? cell : <code>{cell}</code>}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const Text = ({ block: b }: { block: Of<"text"> }) => (
  <div className="rv-block rv-text">
    {(["a", "b"] as const).map((side) => {
      const text = side === "a" ? b.before : b.after;
      return (
        text && (
          <div key={side}>
            <Head side={side} />
            <pre>{text}</pre>
          </div>
        )
      );
    })}
  </div>
);

function Pictures({ block: b, root, versions }: { block: Of<"pictures">; root: string; versions: Record<string, number> }) {
  const [open, setOpen] = useState<number | null>(null);
  const both = !!b.before && !!b.after;
  const pics = [
    { side: "a" as const, file: b.before },
    { side: "b" as const, file: b.after },
  ].flatMap(({ side, file }) => (file ? [{ side, file, src: versions[file] ? mediaUrl(root, file, versions[file]) : null }] : []));
  const shown = open === null ? null : pics[open];
  return (
    <div className={`rv-pics${both ? " is-pair" : ""}`}>
      {pics.map(({ side, file, src }, i) =>
        src ? (
          <button key={side} aria-label={`Enlarge ${both ? NAMES[side].toLowerCase() : "the picture"}`} onClick={() => setOpen(i)}>
            <img src={src} alt={b.caption ?? NAMES[side]} />
            {both && (
              <span>
                <Tag side={side} />
                {NAMES[side]}
              </span>
            )}
          </button>
        ) : (
          <p key={side} className="rv-problem">
            Picture not found: {file}
          </p>
        ),
      )}
      {shown?.src && (
        <Compare onClose={() => setOpen(null)}>
          <h3>{both ? NAMES[shown.side] : (b.caption ?? "Picture")}</h3>
          <img src={shown.src} alt={b.caption ?? NAMES[shown.side]} />
          <div className="rv-acts">
            {both && pics.every((p) => p.src) && (
              <button className="btn" data-first onClick={() => setOpen(1 - open!)}>
                Switch
              </button>
            )}
            <button className="btn" onClick={() => setOpen(null)}>
              Close
            </button>
          </div>
        </Compare>
      )}
    </div>
  );
}

export function Compare({ children, small, onClose }: { children: ReactNode; small?: boolean; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    // Opening a dialog focuses its first control, whatever React focused before.
    ref.current?.querySelector<HTMLElement>("[data-first]")?.focus();
  }, []);
  return (
    <dialog ref={ref} className={`rv-dialog${small ? " is-small" : ""}`} onClose={onClose} onKeyDown={(e) => e.stopPropagation()}>
      {children}
    </dialog>
  );
}

const FACE = `<style>@font-face{font-family:Plex;src:url(${plex})}svg{font-family:Plex,sans-serif}</style>`;

// Shown as an image, so nothing the agent wrote in it can run or load anything.
function Drawing({ block: b, theme }: { block: Of<"drawing">; theme: string }) {
  const [src, setSrc] = useState<string | null>();
  // An effect, because the theme's colours reach the page only after the render that changes them.
  useEffect(() => {
    const css = getComputedStyle(document.documentElement);
    const svg = inTheme(b.svg, (name) => css.getPropertyValue(name).trim());
    setSrc(svg && `data:image/svg+xml,${encodeURIComponent(svg.replace(/(<svg[^>]*>)/, `$1${FACE}`))}`);
  }, [b.svg, theme]);
  if (src === undefined) return null;
  return src ? (
    <div className="rv-block rv-drawing">
      <img src={src} alt={b.alt} />
    </div>
  ) : (
    <p className="rv-problem">Moire can't show this drawing: it isn't valid SVG with a viewBox. It shows: {b.alt}</p>
  );
}

export interface BlockContext {
  root: string;
  theme: string;
  pictures: Record<string, number>;
}

function body(block: Block, { root, theme, pictures }: BlockContext): ReactNode {
  switch (block.type) {
    case "slider":
      return <Slider block={block} />;
    case "count":
      return <Count block={block} />;
    case "time":
      return <Time block={block} />;
    case "table":
      return <Table block={block} />;
    case "text":
      return <Text block={block} />;
    case "pictures":
      return <Pictures block={block} root={root} versions={pictures} />;
    case "drawing":
      return <Drawing block={block} theme={theme} />;
    case "problem":
      return <p className="rv-problem">{block.why}</p>;
  }
}

export function BlockView({ block, context, note }: { block: Block; context: BlockContext; note?: string }) {
  const caption = [block.caption, note].filter(Boolean).join(" ");
  return (
    <figure className="rv-figure">
      {body(block, context)}
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}
