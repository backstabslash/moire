export interface Fold {
  centre: number;
  reach: number;
  shift(x: number, y: number): number;
}

const WAVES = 4;
const MAX_SHIFT = 16;
// Lines closer together than this share of their gap run into a solid band.
const CLOSEST = 0.56;
const WIDEST = 380;

function seeded(text: string): () => number {
  let s = 2166136261;
  for (let i = 0; i < text.length; i++) s = Math.imul(s ^ text.charCodeAt(i), 16777619);
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

// Watered silk: each question folds the cloth its own way, the same every time it's drawn.
export function foldFor(id: string, at: number, each: number, height: number): Fold {
  const random = seeded(id);
  const either = () => (random() < 0.5 ? -1 : 1);
  const width = Math.min(each, WIDEST);
  const centre = (at + 0.5) * each + (random() - 0.5) * 0.24 * width;
  const reach = width * (0.32 + random() * 0.13);
  const lean = (random() - 0.5) * 0.9;
  const [across, down] = [9 / width, 4.2 / height];
  const waves = Array.from({ length: WAVES }, (_, i) => ({
    x: (0.35 + random()) * across * either(),
    y: (0.5 + random()) * down * either(),
    phase: random() * Math.PI * 2,
    size: 1 / (1 + i * 0.35),
  }));
  const raw = (x: number, y: number) => {
    const u = (x - centre) / reach;
    const wave = waves.reduce((sum, w) => sum + w.size * Math.sin(w.x * (x - centre) + w.y * (y - height / 2) + w.phase + lean * Math.sin(u * 2)), 0);
    return wave * Math.exp(-0.9 * u ** 4 - 0.35 * u * u);
  };

  let size = MAX_SHIFT;
  for (let x = centre - reach * 1.6; x <= centre + reach * 1.6; x += reach / 30) {
    for (let y = 0; y <= height; y += height / 10) {
      const [dx, dy] = [(raw(x + 0.5, y) - raw(x - 0.5, y)) * size, (raw(x, y + 0.5) - raw(x, y - 0.5)) * size];
      size = Math.min(size, MAX_SHIFT / Math.max(1, Math.abs(raw(x, y))));
      if ((1 + dx) / Math.hypot(1, dy) < CLOSEST) size *= roomFor(dx, dy);
    }
  }
  return { centre, reach, shift: (x, y) => size * raw(x, y) };
}

function roomFor(dx: number, dy: number): number {
  let [low, high] = [0, 1];
  for (let i = 0; i < 12; i++) {
    const mid = (low + high) / 2;
    if ((1 + dx * mid) / Math.hypot(1, dy * mid) < CLOSEST) high = mid;
    else low = mid;
  }
  return low;
}
