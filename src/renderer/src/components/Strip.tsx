import { useEffect, useRef } from "react";
import { type Fold, foldFor } from "../model/silk";

interface Look {
  gap: number;
  line: number;
}

const FADE_STEPS = 160;

// Plate A stands still and plate B lies on it, except around an open question.
function draw(canvas: HTMLCanvasElement, ids: string[], bends: number[], { gap, line }: Look) {
  const [w, h] = [canvas.clientWidth, canvas.clientHeight];
  // Drawn by the CPU, because a canvas on the GPU can come back blank after the window is resized.
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!w || !g) return;
  const css = getComputedStyle(canvas);
  const scale = devicePixelRatio || 1;
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  g.setTransform(scale, 0, 0, scale, 0, 0);
  const each = w / Math.max(1, ids.length);
  const folds = ids.map((id, i) => foldsOf(canvas, id, i, each, h));
  const open = folds.map((fold, i) => ({ fold, amount: bends[i] })).filter(({ amount }) => amount);
  const bend = (x: number, y: number) =>
    open.reduce((sum, { fold, amount }) => (Math.abs(x - fold.centre) < fold.reach * 1.7 ? sum + amount * fold.shift(x, y) : sum), 0);
  g.strokeStyle = css.getPropertyValue("--a").trim();
  g.lineWidth = line;
  g.beginPath();
  for (let x = gap / 2; x < w; x += gap) {
    g.moveTo(x, 0);
    g.lineTo(x, h);
  }
  g.stroke();
  g.strokeStyle = css.getPropertyValue("--b").trim();
  g.lineWidth = line * 1.15;
  g.beginPath();
  const step = Math.min(3, h / 5);
  for (let x = gap / 2; x < w; x += gap) {
    g.moveTo(x + bend(x, 0), 0);
    for (let y = step; y < h + step; y += step) g.lineTo(x + bend(x, y), y);
  }
  g.stroke();

  const fade = g.createLinearGradient(0, 0, w, 0);
  for (let i = 0; i <= FADE_STEPS; i++) {
    const x = (i / FADE_STEPS) * w;
    const near = open.reduce((sum, { fold, amount }) => sum + Math.min(1, amount) * Math.exp(-(((x - fold.centre) / (fold.reach * 1.2)) ** 2)), 0.2);
    fade.addColorStop(i / FADE_STEPS, `rgb(0 0 0 / ${Math.min(1, near)})`);
  }
  g.globalCompositeOperation = "destination-in";
  g.fillStyle = fade;
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = "source-over";
}

const known = new WeakMap<HTMLCanvasElement, Map<string, Fold>>();
function foldsOf(canvas: HTMLCanvasElement, id: string, at: number, each: number, h: number): Fold {
  const folds = known.get(canvas) ?? new Map<string, Fold>();
  known.set(canvas, folds);
  const key = `${at}:${each}:${h}:${id}`;
  const fold = folds.get(key) ?? foldFor(id, at, each, h);
  if (folds.size > 100) folds.clear();
  folds.set(key, fold);
  return fold;
}

const BIG: Look = { gap: 4, line: 1.5 };
const SMALL: Look = { gap: 3.2, line: 1.1 };
const EASE = 0.14;
const CLOSE_ENOUGH = 0.004;

interface Props {
  ids: string[];
  bends: number[];
  theme: string;
  small?: boolean;
}

export function Strip({ ids, bends, theme, small }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const shown = useRef(bends);
  const wanted = JSON.stringify([ids, bends]);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const look = small ? SMALL : BIG;
    const [names, to] = JSON.parse(wanted) as [string[], number[]];
    if (small || shown.current.length !== to.length || matchMedia("(prefers-reduced-motion: reduce)").matches) shown.current = to;
    let frame = 0;
    const settle = () => {
      shown.current = shown.current.map((v, i) => (Math.abs(to[i] - v) < CLOSE_ENOUGH ? to[i] : v + (to[i] - v) * EASE));
      draw(canvas, names, shown.current, look);
      if (shown.current.some((v, i) => v !== to[i])) frame = requestAnimationFrame(settle);
    };
    settle();
    const resized = new ResizeObserver(() => draw(canvas, names, shown.current, look));
    resized.observe(canvas);
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
    };
  }, [wanted, theme, small]);
  return <canvas ref={ref} className={small ? "rv-mini" : "rv-strip"} aria-hidden="true" />;
}
