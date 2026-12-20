// Stacked bars by year in today's dollars, with each year's future-dollar total in the table (criterion 22: the
// future figure is offered beside the today's figure, never instead of it). Up to four series are named at the
// right end of the bars (docs/design.md 4.10); more than four get a legend. Bars start at zero (4.12). Pointing at,
// tapping or arrowing to a year outlines its bar and reads out its parts and totals (4.16, 6.7).

import { useId } from 'react';
import { formatMoney } from '../format/money.js';
import { ChartTip, yearTitle, type TipLine } from './ChartTip.js';
import { LINE_H, TimeAxis, timeAxisHeight, ValueAxis, valueAxisWidth, type AgeAxis } from './axis.js';
import { HiddenTable } from './HiddenTable.js';
import { useChartReadout } from './readout.js';
import { extent, linearScale, niceTicks, SERIES_FILLS, SERIES_PATTERNS } from './scale.js';
import { CHART_TEXT, useWidth } from './useWidth.js';

export interface StackedSeries {
  key: string;
  label: string;
  /** Today's dollars per year. */
  values: number[];
}

export interface StackedBarsProps {
  title: string;
  /** Value axis title; must name the dollar basis. */
  axisTitle?: string;
  years: number[];
  series: StackedSeries[];
  /** Future-dollar total per year, for the table. */
  futureTotals: number[];
  /** A second, unstacked line drawn over the bars (e.g. income over expenses), today's dollars. */
  overlay?: { label: string; values: number[]; future: number[] };
  ages?: AgeAxis | undefined;
  /** Columns shown in the table only, after the series and before the totals; today's dollars (issue 86). */
  tableColumns?: { label: string; values: number[] }[];
  height?: number;
  testId?: string;
}

/** A value the chart can draw: anything that is not a finite number is left out, never drawn on a broken scale (issue 63). */
const drawable = (v: number | undefined): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Spreads label baselines so no two sit closer than one line; keeps their order. */
export function spreadLabels(ys: number[], gap: number, min: number, max: number): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < order.length; k++) if (order[k]!.y - order[k - 1]!.y < gap) order[k]!.y = order[k - 1]!.y + gap;
  const overflow = order.length ? order[order.length - 1]!.y - max : 0;
  if (overflow > 0) for (const o of order) o.y -= overflow;
  for (const o of order) o.y = Math.max(min, o.y);
  const out: number[] = [];
  for (const o of order) out[o.i] = o.y;
  return out;
}

export function StackedBars({ title, axisTitle, years, series, futureTotals, overlay, ages, tableColumns = [], height = 280, testId }: StackedBarsProps) {
  const [ref, W] = useWidth<HTMLElement>();
  const clipId = `bars-${useId().replace(/:/g, '')}`;
  const labels = [...series.map((s) => s.label), ...(overlay ? [overlay.label] : [])];
  const top = LINE_H + 12;
  const bottom = timeAxisHeight(ages);
  // direct labels only when there are few enough and the plot is tall enough to stack them a line apart
  const direct = labels.length <= 4 && labels.length * LINE_H <= height - top - bottom;
  // room for a 10px colour key, a gap, and the longest label
  const RIGHT = direct ? Math.ceil(Math.max(...labels.map((l) => l.length)) * CHART_TEXT * 0.56) + 32 : 12;
  // positives stack up from zero and negatives down from it, so a negative part never overlaps the parts above
  const ups = years.map((_, i) => series.reduce((acc, s) => acc + Math.max(0, drawable(s.values[i])), 0));
  const downs = years.map((_, i) => series.reduce((acc, s) => acc + Math.min(0, drawable(s.values[i])), 0));
  const totals = years.map((_, i) => (ups[i] ?? 0) + (downs[i] ?? 0));
  const [minY, maxY] = extent([...ups, ...downs, 0, ...(overlay?.values ?? []).map(drawable)]);
  const ticks = niceTicks(minY, maxY, 4);
  const PAD = { left: valueAxisWidth(ticks), right: RIGHT, top, bottom };
  const H = height;
  const y = linearScale([ticks[0]!, ticks[ticks.length - 1]!], [H - PAD.bottom, PAD.top]);
  const slot = (W - PAD.left - PAD.right) / Math.max(1, years.length);
  const barW = Math.max(2, slot * 0.7);
  const centre = (i: number) => PAD.left + i * slot + slot / 2;
  const last = years.length - 1;
  // direct labels: each series at the middle of its slice of the last bar, the overlay at its line end
  let up = 0;
  let down = 0;
  const anchors = series.map((s) => {
    const v = drawable(s.values[last]);
    const base = v >= 0 ? up : down;
    const mid = y(base + v / 2);
    if (v >= 0) up += v;
    else down += v;
    return mid + CHART_TEXT / 3;
  });
  if (overlay) anchors.push(y(drawable(overlay.values[last])) + CHART_TEXT / 3);
  const labelYs = spreadLabels(anchors, LINE_H, PAD.top, H - PAD.bottom);
  const { at, svgProps } = useChartReadout({ count: years.length, indexAt: (px) => Math.floor((px - PAD.left) / Math.max(1, slot)), anchor: (i) => ({ x: centre(i), y: PAD.top }) });
  const money = (v: number | undefined) => formatMoney(v ?? 0, { compact: true });
  const tipLines = (i: number): TipLine[] => [
    ...series.flatMap((s, si) => (drawable(s.values[i]) === 0 ? [] : [{ label: s.label, value: money(s.values[i]), fill: fillFor(si) }])),
    ...(overlay ? [{ label: overlay.label, value: money(overlay.values[i]), fill: 'var(--color-ink)' }] : []),
    { label: 'Total', value: money(totals[i]) },
    { label: 'Future dollars', value: money(futureTotals[i]) },
  ];
  return (
    <figure className="chart chart-interactive" data-testid={testId ?? 'stacked-bars'} ref={ref}>
      <figcaption className="visually-hidden">{title}</figcaption>
      {!direct && (
        <div className="legend" data-role="legend">
          {series.map((s, si) => (
            <span key={s.key}>
              <svg width="14" height="14" aria-hidden="true" className="swatch-svg">
                <rect width="14" height="14" fill={fillFor(si)} />
              </svg>
              {s.label}
            </span>
          ))}
        </div>
      )}
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title} in today's dollars by year. Use the arrow keys to read each year.`} {...svgProps}>
        <Patterns />
        {/* the bars stay inside the plot area whatever the values, so none can paint over the page (issue 63) */}
        <clipPath id={clipId} data-role="plot-clip">
          <rect x={PAD.left} y={PAD.top} width={Math.max(0, W - PAD.left - PAD.right)} height={Math.max(0, H - PAD.top - PAD.bottom)} />
        </clipPath>
        <text x={0} y={CHART_TEXT} fontSize={CHART_TEXT} fill="var(--color-muted)" className="axis-label">
          {axisTitle ?? `${title}, today's dollars a year`}
        </text>
        <ValueAxis ticks={ticks} yOf={y} plotLeft={PAD.left} plotRight={W - PAD.right} />
        <g clipPath={`url(#${clipId})`} data-role="bars">
        {years.map((yr, i) => {
          let lvlUp = 0;
          let lvlDown = 0;
          const x0 = PAD.left + i * slot + (slot - barW) / 2;
          return (
            <g key={yr} data-year={yr}>
              {series.map((s, si) => {
                const raw = s.values[i];
                if (typeof raw === 'number' && !Number.isFinite(raw)) return null;
                const v = raw ?? 0;
                const base = v >= 0 ? lvlUp : lvlDown;
                const y0 = y(base + v);
                const y1 = y(base);
                if (v >= 0) lvlUp += v;
                else lvlDown += v;
                return <rect key={s.key} x={x0} y={Math.min(y0, y1)} width={barW} height={Math.abs(y1 - y0)} fill={fillFor(si)} data-series={s.key} />;
              })}
            </g>
          );
        })}
        {at && (
          <rect x={PAD.left + at.i * slot + (slot - barW) / 2 - 2} y={y(ups[at.i] ?? 0) - 2} width={barW + 4} height={Math.abs(y(downs[at.i] ?? 0) - y(ups[at.i] ?? 0)) + 4} fill="none" stroke="var(--color-ink)" strokeWidth={2} data-role="selected" />
        )}
        {overlay && <polyline points={years.map((_, i) => `${centre(i)},${y(drawable(overlay.values[i]))}`).join(' ')} fill="none" stroke="var(--color-ink)" strokeWidth={2.5} data-series="overlay" />}
        </g>
        <TimeAxis years={years} xOf={centre} top={H - PAD.bottom + 4} plotLeft={PAD.left} plotRight={W - PAD.right} ages={ages} />
        {direct &&
          labels.map((label, k) => {
            const isOverlay = overlay !== undefined && k === labels.length - 1;
            const ly = labelYs[k]!;
            return (
              <g key={label}>
                {isOverlay ? (
                  <line x1={W - PAD.right + 6} x2={W - PAD.right + 16} y1={ly - CHART_TEXT / 3} y2={ly - CHART_TEXT / 3} stroke="var(--color-ink)" strokeWidth={2.5} />
                ) : (
                  <rect x={W - PAD.right + 6} y={ly - CHART_TEXT / 3 - 5} width={10} height={10} rx={2} fill={fillFor(k)} data-key={label} />
                )}
                <text x={W - PAD.right + 22} y={ly} fontSize={CHART_TEXT} fill="var(--color-ink)" fontWeight={isOverlay ? 600 : 400} data-label={label}>
                  {label}
                </text>
              </g>
            );
          })}
      </svg>
      {at && years[at.i] !== undefined && <ChartTip x={at.x} y={at.y} width={W} title={yearTitle(years[at.i]!, at.i, ages)} lines={tipLines(at.i)} />}
      <HiddenTable
        caption={`${title}: today's dollars by year and category, with the future-dollar total`}
        columns={['Year', ...(ages ? [`${ages.label}'s age`] : []), ...series.map((s) => `${s.label} (today's dollars)`), ...(overlay ? [`${overlay.label} (today's dollars)`, `${overlay.label} (future dollars)`] : []), ...tableColumns.map((c) => `${c.label} (today's dollars)`), "Total (today's dollars)", 'Total (future dollars)']}
        rows={years.map((yr, i) => [
          yr,
          ...(ages ? [ages.ages[i] ?? ''] : []),
          ...series.map((s) => formatMoney(s.values[i] ?? 0)),
          ...(overlay ? [formatMoney(overlay.values[i] ?? 0), formatMoney(overlay.future[i] ?? 0)] : []),
          ...tableColumns.map((c) => formatMoney(c.values[i] ?? 0)),
          formatMoney(totals[i] ?? 0),
          formatMoney(futureTotals[i] ?? 0),
        ])}
      />
    </figure>
  );
}

/** Solid or hatched fill per series, so neighbours differ by pattern as well as shade (rule 2.15). */
export function fillFor(si: number): string {
  return SERIES_PATTERNS[si % SERIES_PATTERNS.length] || SERIES_FILLS[si % SERIES_FILLS.length]!;
}

function Patterns() {
  return (
    <defs>
      <pattern id="hatch-a" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="6" height="6" fill="var(--color-primary-500)" />
        <line x1="0" y1="0" x2="0" y2="6" stroke="var(--color-bg)" strokeWidth="2" />
      </pattern>
      <pattern id="hatch-b" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
        <rect width="6" height="6" fill="var(--color-muted)" />
        <line x1="0" y1="0" x2="0" y2="6" stroke="var(--color-bg)" strokeWidth="2" />
      </pattern>
    </defs>
  );
}
