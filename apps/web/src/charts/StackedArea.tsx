// How wealth builds up and is spent down (Decision 73): one band per kind of holding, stacked, by year in today's
// dollars, with the life events marked on the timeline (docs/design.md 4.13). Drawn with d3-shape's stack and area;
// a change of dollar basis eases (useTween). A crosshair follows the pointer or the arrow keys and lists every band
// for that year; the table holds every number.
import { area as d3area, curveMonotoneX, stack, stackOrderNone, type Series } from 'd3-shape';
import { useState } from 'react';
import { formatMoney } from '../format/money.js';
import { LINE_H, TimeAxis, timeAxisHeight, ValueAxis, valueAxisWidth, type AgeAxis } from './axis.js';
import { ChartTip, yearTitle } from './ChartTip.js';
import { HiddenTable } from './HiddenTable.js';
import { pointer } from './Sankey.js';
import { gappedPath, linearScale, niceTicks, type ReferenceLine } from './scale.js';
import { useTween } from './useTween.js';
import { CHART_TEXT, useWidth } from './useWidth.js';

export interface AreaSeries {
  key: string;
  label: string;
  /** Today's dollars per year. */
  values: number[];
  fill: string;
}

export interface StackedAreaProps {
  title: string;
  axisTitle: string;
  years: number[];
  series: AreaSeries[];
  /** The stack's total per year (the engine's figure), drawn as a line and listed in the tooltip. */
  total: { label: string; values: number[] };
  ages?: AgeAxis | undefined;
  markers?: { year: number; label: string }[];
  height?: number;
  testId?: string;
  /** The year chosen elsewhere; the arrow keys start from it. */
  selectedYear?: number | null;
  onYear?: (year: number) => void;
  /** A dashed reference line over the stack (the 4% rule's net worth); null where it does not apply. */
  reference?: ReferenceLine | undefined;
}

/**
 * d3's diverging offset, except that a zero sits on top of the positive stack below it rather than at the baseline:
 * a loan paid off (or an account emptied) then thins to a line where it was instead of plunging to zero.
 */
export function offsetDiverging(series: Series<Record<string, number>, string>[], order: Iterable<number>): void {
  const idx = [...order];
  const n = series[0]?.length ?? 0;
  for (let j = 0; j < n; j++) {
    let up = 0;
    let down = 0;
    for (const i of idx) {
      const d = series[i]![j]!;
      const dy = d[1] - d[0];
      // less than half a dollar either way is nothing: a cash balance that rounds to zero must not flip sides
      if (dy > 0.5) {
        d[0] = up;
        d[1] = up += dy;
      } else if (dy < -0.5) {
        d[1] = down;
        d[0] = down += dy;
      } else {
        d[0] = up;
        d[1] = up;
      }
    }
  }
}

export function StackedArea({ title, axisTitle, years, series, total, ages, markers = [], height = 320, testId, selectedYear, onYear, reference }: StackedAreaProps) {
  const [ref, W] = useWidth<HTMLElement>();
  const [at, setAt] = useState<{ i: number; x: number; y: number } | null>(null);
  const flat = useTween(series.flatMap((s) => s.values));
  const shown = series.map((s, k) => ({ ...s, values: flat.slice(k * years.length, (k + 1) * years.length) }));
  const totals = useTween(total.values);

  const rows = years.map((_, i) => Object.fromEntries(shown.map((s) => [s.key, s.values[i] ?? 0])));
  const stacked = stack<Record<string, number>>().keys(shown.map((s) => s.key)).order(stackOrderNone).offset(offsetDiverging)(rows);

  let lo = 0;
  let hi = 0;
  for (const layer of stacked) for (const [a, b] of layer) {
    lo = Math.min(lo, a, b);
    hi = Math.max(hi, a, b);
  }
  for (const v of reference?.values ?? []) if (v !== null) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const ticks = niceTicks(lo, hi, 4);
  const top = LINE_H + 12;
  const PAD = { left: valueAxisWidth(ticks), right: 16, top, bottom: timeAxisHeight(ages) };
  const x = linearScale([0, Math.max(1, years.length - 1)], [PAD.left, W - PAD.right]);
  const y = linearScale([ticks[0]!, ticks[ticks.length - 1]!], [height - PAD.bottom, PAD.top]);
  const shape = d3area<[number, number]>()
    .x((_, i) => x(i))
    .y0((d) => y(d[0]))
    .y1((d) => y(d[1]))
    .curve(curveMonotoneX);
  const idxOf = (px: number) => Math.max(0, Math.min(years.length - 1, Math.round(((px - PAD.left) / Math.max(1, W - PAD.left - PAD.right)) * (years.length - 1))));
  const year = at ? years[at.i] : undefined;

  return (
    <figure className="chart chart-interactive" data-testid={testId ?? 'stacked-area'} ref={ref} onMouseLeave={() => setAt(null)}>
      <figcaption className="visually-hidden">{title}</figcaption>
      <div className="legend" data-role="legend">
        {series.map((s) => (
          <span key={s.key}>
            <svg width="14" height="14" aria-hidden="true" className="swatch-svg">
              <rect width="14" height="14" rx="2" fill={s.fill} />
            </svg>
            {s.label}
          </span>
        ))}
        {reference && (
          <span data-series="reference">
            <svg width="18" height="10" aria-hidden="true" className="swatch-svg">
              <line x1="0" x2="18" y1="5" y2="5" stroke="var(--color-ink)" strokeWidth={2} strokeDasharray="5 3" />
            </svg>
            {reference.label}
          </span>
        )}
      </div>
      <svg
        width={W}
        height={height}
        viewBox={`0 0 ${W} ${height}`}
        role="img"
        aria-label={`${title} in today's dollars by year. Use the left and right arrow keys to read each year, Enter to choose it.`}
        tabIndex={0}
        onMouseMove={(e) => {
          const p = pointer(e, ref.current);
          setAt({ i: idxOf(p.x), ...p });
        }}
        onClick={() => at && onYear?.(years[at.i]!)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && at) {
            onYear?.(years[at.i]!);
            return;
          }
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          const start = at?.i ?? (selectedYear != null ? Math.max(0, years.indexOf(selectedYear)) : 0);
          const i = Math.max(0, Math.min(years.length - 1, start + (e.key === 'ArrowRight' ? 1 : -1)));
          setAt({ i, x: x(i), y: PAD.top });
        }}
        onBlur={() => setAt(null)}
      >
        <text x={0} y={CHART_TEXT} fontSize={CHART_TEXT} fill="var(--color-muted)" className="axis-label">
          {axisTitle}
        </text>
        <ValueAxis ticks={ticks} yOf={y} plotLeft={PAD.left} plotRight={W - PAD.right} />
        {stacked.map((layer, k) => (
          <path key={layer.key} d={shape(layer as unknown as [number, number][]) ?? ''} fill={shown[k]!.fill} stroke="var(--color-bg)" strokeWidth={1} data-series={layer.key} />
        ))}
        <path d={years.map((_, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(totals[i] ?? 0).toFixed(1)}`).join('')} fill="none" stroke="var(--color-ink)" strokeWidth={2} data-series="total" />
        {reference && <path d={gappedPath(reference.values, x, y)} fill="none" stroke="var(--color-ink)" strokeWidth={2} strokeDasharray="6 4" data-series="reference" />}
        {markers
          .filter((m) => years.includes(m.year))
          .map((m, k) => {
            const mx = x(years.indexOf(m.year));
            // near the right edge the label reads leftwards from its line, so it is never cut off
            const flip = mx > W - PAD.right - m.label.length * CHART_TEXT * 0.6;
            return (
              <g key={`${m.year}-${m.label}`} className="marker">
                <line x1={mx} x2={mx} y1={PAD.top} y2={height - PAD.bottom} stroke="var(--color-muted)" strokeDasharray="3 3" />
                <text x={flip ? mx - 4 : mx + 4} textAnchor={flip ? 'end' : 'start'} y={PAD.top + CHART_TEXT + (k % 3) * LINE_H} fontSize={CHART_TEXT} fill="var(--color-ink)">
                  {m.label}
                </text>
              </g>
            );
          })}
        {at && <line x1={x(at.i)} x2={x(at.i)} y1={PAD.top} y2={height - PAD.bottom} stroke="var(--color-ink)" strokeWidth={1} data-role="crosshair" />}
        <TimeAxis years={years} xOf={(i) => x(i)} top={height - PAD.bottom + 4} plotLeft={PAD.left} plotRight={W - PAD.right} ages={ages} />
      </svg>
      {at && year !== undefined && (
        <ChartTip
          x={at.x}
          y={at.y}
          width={W}
          title={yearTitle(year, at.i, ages)}
          lines={[...series.map((s) => ({ label: s.label, value: formatMoney(s.values[at.i] ?? 0, { compact: true }), fill: s.fill })), { label: total.label, value: formatMoney(total.values[at.i] ?? 0, { compact: true }) }, ...(reference && reference.values[at.i] != null ? [{ label: reference.label, value: formatMoney(reference.values[at.i]!, { compact: true }) }] : [])]}
        />
      )}
      <HiddenTable
        caption={`${title}: today's dollars at the end of each year`}
        columns={['Year', ...(ages ? [`${ages.label}'s age`] : []), ...series.map((s) => s.label), total.label, ...(reference ? [reference.label] : [])]}
        rows={years.map((yr, i) => [yr, ...(ages ? [ages.ages[i] ?? ''] : []), ...series.map((s) => formatMoney(s.values[i] ?? 0)), formatMoney(total.values[i] ?? 0), ...(reference ? [reference.values[i] == null ? '' : formatMoney(reference.values[i]!)] : [])])}
        testId={testId ? `${testId}-table` : 'stacked-area-table'}
      />
    </figure>
  );
}
