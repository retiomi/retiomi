// Two series over years: today's dollars as the primary thick line, future dollars as the secondary dashed line,
// each labelled at its line end (docs/design.md 4.10), the value axis naming the dollar basis and the time axis in
// ages (4.11), life events written on the timeline (4.13), at most one labelled uncertainty band (4.6, 4.7), and a
// readout of the year at the pointer, a tap or the arrow keys (4.16, 6.7).

import { formatMoney } from '../format/money.js';
import { ChartTip, yearTitle } from './ChartTip.js';
import { LINE_H, TimeAxis, timeAxisHeight, ValueAxis, valueAxisWidth, type AgeAxis } from './axis.js';
import { HiddenTable } from './HiddenTable.js';
import { useChartReadout } from './readout.js';
import { extent, linePath, linearScale, niceTicks } from './scale.js';
import { CHART_TEXT, useWidth } from './useWidth.js';

export interface LineChartProps {
  title: string;
  /** Value axis title; must name the dollar basis ("Net worth, today's dollars"). */
  axisTitle?: string;
  years: number[];
  today: number[];
  /** The same series in future dollars, dashed; absent for a chart that has only today's dollars (Decision 106). */
  future?: number[];
  /** What the solid line is, when it is not simply the plan in today's dollars. */
  todayLabel?: string;
  /** Values the axis must cover, so two charts side by side share a scale. */
  domain?: [number, number];
  /** Optional shaded band in today's dollars: the middle 8 of 10 simulated futures; `label` says in words what it holds. */
  band?: { low: number[]; high: number[]; label: string; lowLabel?: string; highLabel?: string };
  markers?: { year: number; label: string }[];
  ages?: AgeAxis | undefined;
  height?: number;
  testId?: string;
}

const RIGHT_LABEL = 112;
const CHAR_W = CHART_TEXT * 0.56;

interface Placed {
  x: number;
  row: number;
  label: string;
}

/** Event labels in up to two rows above the plot; a label that fits in neither row is left to the table and list. */
export function placeMarkers(markers: { x: number; label: string }[], left: number, right: number, rows = 2): Placed[] {
  const ends = Array.from({ length: rows }, () => -Infinity);
  const out: Placed[] = [];
  for (const m of [...markers].sort((a, b) => a.x - b.x)) {
    const w = m.label.length * CHAR_W;
    const start = Math.max(left, Math.min(m.x + 4, right - w));
    const row = ends.findIndex((e) => start > e + 12);
    if (row === -1) continue;
    ends[row] = start + w;
    out.push({ x: start, row, label: m.label });
  }
  return out;
}

export function LineChart({ title, axisTitle, years, today, future, todayLabel = "Today's dollars", domain, band, markers, ages, height = 300, testId }: LineChartProps) {
  const [ref, W] = useWidth<HTMLElement>();
  const all = [...today, ...(future ?? []), ...(domain ?? []), ...(band ? [...band.low, ...band.high] : [])];
  const [minY, maxY] = extent(all);
  const ticks = niceTicks(minY, maxY, 4);
  const events = mergeMarkers(markers ?? []);
  const eventRows = events.length ? 2 : 0;
  const PAD = { left: valueAxisWidth(ticks), right: RIGHT_LABEL, top: LINE_H + 12 + eventRows * LINE_H, bottom: timeAxisHeight(ages) };
  const H = height + PAD.top;
  const y = linearScale([ticks[0]!, ticks[ticks.length - 1]!], [H - PAD.bottom, PAD.top]);
  const x = linearScale([years[0] ?? 0, years[years.length - 1] ?? 1], [PAD.left, W - PAD.right]);
  const xs = years.map((yr) => x(yr));
  const last = years.length - 1;
  const endToday = y(today[last] ?? 0);
  const endFuture = y((future ?? today)[last] ?? 0);
  // keep the two end labels apart when the lines end close together
  const gap = LINE_H;
  let labelToday = endToday + CHART_TEXT / 3;
  let labelFuture = endFuture + CHART_TEXT / 3;
  if (future && Math.abs(labelToday - labelFuture) < gap) {
    if (endFuture <= endToday) labelFuture = labelToday - gap;
    else labelFuture = labelToday + gap;
  }
  const placed = placeMarkers(
    events.map((m) => ({ x: x(m.year), label: m.label })),
    PAD.left,
    W - 8,
  );
  const span = Math.max(1, W - PAD.left - PAD.right);
  const { at, svgProps } = useChartReadout({
    count: years.length,
    indexAt: (px) => Math.round(((px - PAD.left) / span) * Math.max(1, last)),
    anchor: (i) => ({ x: xs[i] ?? 0, y: PAD.top }),
  });
  const money = (v: number | undefined) => formatMoney(v ?? 0, { compact: true });
  return (
    <figure className="chart chart-interactive" data-testid={testId ?? 'line-chart'} ref={ref}>
      <figcaption className="visually-hidden">{title}</figcaption>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}, ${future ? "today's dollars as the solid line and future dollars as the dashed line" : `${todayLabel} as the solid line`}. Use the arrow keys to read each year.`} {...svgProps}>
        <text x={0} y={CHART_TEXT} fontSize={CHART_TEXT} fill="var(--color-muted)" className="axis-label">
          {axisTitle ?? `${title}, today's dollars`}
        </text>
        <ValueAxis ticks={ticks} yOf={y} plotLeft={PAD.left} plotRight={W - PAD.right} />
        <TimeAxis years={years} xOf={(i) => xs[i]!} top={H - PAD.bottom + 4} plotLeft={PAD.left} plotRight={W - PAD.right} ages={ages} />
        {band && last === 0 && (
          // one year has no area to shade: the range is a bar at that year
          <line x1={xs[0]} x2={xs[0]} y1={y(band.high[0] ?? 0)} y2={y(band.low[0] ?? 0)} stroke="var(--color-accent-500)" strokeOpacity={0.45} strokeWidth={10} strokeLinecap="round" data-series="band" />
        )}
        {band && last > 0 && (
          <path
            d={`${linePath(xs, band.high.map((v) => y(v)))}${linePath([...xs].reverse(), [...band.low].reverse().map((v) => y(v))).replace(/^M/, 'L')}Z`}
            fill="var(--color-accent-500)"
            opacity={0.18}
            data-series="band"
          />
        )}
        <EventMarks lines={events.map((m) => ({ year: m.year, x: x(m.year) }))} placed={placed} top={PAD.top - 6} bottom={H - PAD.bottom} />
        {future && <path d={linePath(xs, future.map((v) => y(v)))} fill="none" stroke="var(--color-muted)" strokeWidth={2} strokeDasharray="6 4" data-series="future" />}
        {last > 0 && <path d={linePath(xs, today.map((v) => y(v)))} fill="none" stroke="var(--color-primary-700)" strokeWidth={3} data-series="today" />}
        {last === 0 && <circle cx={xs[0]} cy={endToday} r={5} fill="var(--color-primary-700)" data-series="today" />}
        <text x={W - PAD.right + 8} y={labelToday} fontSize={CHART_TEXT} fill="var(--color-primary-700)" fontWeight={600} data-label="today">
          {todayLabel}
        </text>
        {future && (
          <text x={W - PAD.right + 8} y={labelFuture} fontSize={CHART_TEXT} fill="var(--color-muted)" data-label="future">
            Future dollars
          </text>
        )}
        {at && <line x1={xs[at.i]} x2={xs[at.i]} y1={PAD.top} y2={H - PAD.bottom} stroke="var(--color-ink)" strokeWidth={1} data-role="crosshair" />}
      </svg>
      {at && years[at.i] !== undefined && (
        <ChartTip
          x={at.x}
          y={at.y}
          width={W}
          title={yearTitle(years[at.i]!, at.i, ages)}
          lines={[
            { label: todayLabel, value: money(today[at.i]), fill: 'var(--color-primary-700)' },
            ...(future ? [{ label: 'Future dollars', value: money(future[at.i]), fill: 'var(--color-muted)' }] : []),
            ...(band ? [{ label: '8 of 10 futures', value: `between ${money(band.low[at.i])} and ${money(band.high[at.i])}` }] : []),
          ]}
        />
      )}
      {band && (
        <p className="chart-note" data-role="band-label">
          <span className="swatch band" aria-hidden="true" />
          Shaded: {band.label}
        </p>
      )}
      <HiddenTable
        caption={`${title}: values by year`}
        columns={['Year', ...(ages ? [`${ages.label}'s age`] : []), todayLabel, ...(future ? ['Future dollars'] : []), ...(band ? [band.lowLabel ?? "Low end of the shaded range (today's dollars)", band.highLabel ?? "High end of the shaded range (today's dollars)"] : [])]}
        rows={years.map((yr, i) => [yr, ...(ages ? [ages.ages[i] ?? ''] : []), formatMoney(today[i] ?? 0), ...(future ? [formatMoney(future[i] ?? 0)] : []), ...(band ? [formatMoney(band.low[i] ?? 0), formatMoney(band.high[i] ?? 0)] : [])])}
      />
    </figure>
  );
}

/** Life events on a year chart: a dotted line at each event's year from `top` to `bottom`, and the placed labels above. */
export function EventMarks({ lines, placed, top, bottom }: { lines: { year: number; x: number }[]; placed: Placed[]; top: number; bottom: number }) {
  return (
    <>
      {lines.map((m) => (
        <line key={`l-${m.year}`} x1={m.x} x2={m.x} y1={top} y2={bottom} stroke="var(--color-muted)" strokeWidth={1} strokeDasharray="2 4" data-marker={m.year} />
      ))}
      {placed.map((p) => (
        <text key={`t-${p.x}-${p.label}`} x={p.x} y={CHART_TEXT + (p.row + 1) * LINE_H + 2} fontSize={CHART_TEXT} fill="var(--color-ink)" className="event-label" stroke="var(--color-bg)" strokeWidth={4} paintOrder="stroke">
          {p.label}
        </text>
      ))}
    </>
  );
}

/** One marker per year; labels of the same year joined ("Alex retires; Sam retires"). */
export function mergeMarkers(markers: { year: number; label: string }[]): { year: number; label: string }[] {
  const byYear = new Map<number, string[]>();
  for (const m of markers) byYear.set(m.year, [...(byYear.get(m.year) ?? []), m.label]);
  return [...byYear.entries()].sort((a, b) => a[0] - b[0]).map(([year, labels]) => ({ year, label: labels.join('; ') }));
}
