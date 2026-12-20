// Chart geometry helpers: linear scales, round ticks, SVG path strings. Pure, tested.

export interface Scale {
  (value: number): number;
  domain: [number, number];
  range: [number, number];
}

export function linearScale(domain: [number, number], range: [number, number]): Scale {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const span = d1 - d0 === 0 ? 1 : d1 - d0;
  const f = ((value: number) => r0 + ((value - d0) / span) * (r1 - r0)) as Scale;
  f.domain = domain;
  f.range = range;
  return f;
}

/** Round tick values covering [min, max] with about `count` steps (1, 2, 2.5, 5 x 10^n). */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0];
  if (min === max) return [min];
  const raw = (max - min) / Math.max(1, count);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Math.abs(v) < step / 1e6 ? 0 : Number(v.toPrecision(12)));
  return ticks;
}

export function extent(values: readonly number[]): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (min === Infinity) return [0, 1];
  if (min > 0) min = 0;
  if (max < 0) max = 0;
  return [min, max];
}

export function linePath(xs: readonly number[], ys: readonly number[]): string {
  let d = '';
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i]!;
    const y = ys[i]!;
    if (!Number.isFinite(y)) continue;
    d += `${d === '' ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return d;
}

/** Collapses a per-month list of location ids into runs: [{ locationId, from, to }] with month indexes inclusive. */
export function runsOf<T>(items: readonly T[]): { value: T; from: number; to: number }[] {
  const runs: { value: T; from: number; to: number }[] = [];
  for (let i = 0; i < items.length; i++) {
    const v = items[i]!;
    const last = runs[runs.length - 1];
    if (last && last.value === v) last.to = i;
    else runs.push({ value: v, from: i, to: i });
  }
  return runs;
}

/** Waterfall steps from labelled signed parts: each bar starts where the previous ended. */
export function waterfallSteps(opening: number, parts: readonly { label: string; value: number }[]): { label: string; start: number; end: number; value: number }[] {
  const steps: { label: string; start: number; end: number; value: number }[] = [{ label: 'Opening', start: 0, end: opening, value: opening }];
  let level = opening;
  for (const p of parts) {
    steps.push({ label: p.label, start: level, end: level + p.value, value: p.value });
    level += p.value;
  }
  steps.push({ label: 'Closing', start: 0, end: level, value: level });
  return steps;
}

/** Stable colour per category key, taken from the theme's primary scale and tints. */
/** A line through the values that are present; a null breaks it (a reference that starts part-way). */
export function gappedPath(values: readonly (number | null)[], xOf: (i: number) => number, yOf: (v: number) => number): string {
  let d = '';
  let pen = false;
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) {
      pen = false;
      return;
    }
    d += `${pen ? 'L' : 'M'}${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`;
    pen = true;
  });
  return d;
}

/** A dashed reference line drawn over a chart, with its label for the legend, tooltip and table. */
export interface ReferenceLine {
  label: string;
  values: (number | null)[];
}

export const SERIES_FILLS = ['var(--color-chart-1)', 'var(--color-chart-2)', 'var(--color-chart-3)', 'var(--color-chart-4)', 'var(--color-muted)', 'var(--color-primary-500)'];
/** Colour does the separating now (a colour-blind-safe order checked to 3:1); the fifth and sixth series, past the
 *  four chart colours, keep a hatch so they still differ from their neighbours. */
export const SERIES_PATTERNS = ['', '', '', '', 'url(#hatch-b)', 'url(#hatch-a)'];
