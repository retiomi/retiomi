// Up to four series over years on one value axis (docs/design.md 4.10): a 2px line each, the reference series dashed
// in the muted ink, each labelled at its line end and in a legend above, shaded year spans written in words, a
// crosshair with every series' value on hover or the arrow keys, and the hidden table carrying every number.

import { useState } from 'react';
import { formatMoney } from '../format/money.js';
import { ChartTip, yearTitle } from './ChartTip.js';
import { LINE_H, TimeAxis, timeAxisHeight, ValueAxis, valueAxisWidth, type AgeAxis } from './axis.js';
import { HiddenTable } from './HiddenTable.js';
import { pointer } from './Sankey.js';
import { extent, linePath, linearScale, niceTicks } from './scale.js';
import { CHART_TEXT, useWidth } from './useWidth.js';

export interface LineSeries {
  key: string;
  label: string;
  values: number[];
  stroke: string;
  /** The reference line: dashed and muted. */
  reference?: boolean;
}

export interface MultiLineProps {
  title: string;
  /** Must name the dollar basis ("Savings, today's dollars"). */
  axisTitle: string;
  years: number[];
  series: LineSeries[];
  /** Year spans shaded behind the lines, with what they mean in words. */
  shade?: { years: number[]; label: string };
  ages?: AgeAxis | undefined;
  height?: number;
  testId?: string;
}

const RIGHT_LABEL = 120;

/** End labels at least a line apart, kept in the order of their values. */
export function spreadLabels(ys: number[], gap: number): number[] {
  const order = ys.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const out = [...ys];
  let prev = -Infinity;
  for (const [v, i] of order) {
    const at = Math.max(v, prev + gap);
    out[i] = at;
    prev = at;
  }
  return out;
}

export function MultiLine({ title, axisTitle, years, series, shade, ages, height = 300, testId }: MultiLineProps) {
  const [ref, W] = useWidth<HTMLElement>();
  const [at, setAt] = useState<{ i: number; x: number; y: number } | null>(null);
  const [minY, maxY] = extent([0, ...series.flatMap((s) => s.values)]);
  const ticks = niceTicks(minY, maxY, 4);
  const PAD = { left: valueAxisWidth(ticks), right: RIGHT_LABEL, top: LINE_H + 12, bottom: timeAxisHeight(ages) };
  const y = linearScale([ticks[0]!, ticks[ticks.length - 1]!], [height - PAD.bottom, PAD.top]);
  const x = linearScale([0, Math.max(1, years.length - 1)], [PAD.left, W - PAD.right]);
  const xs = years.map((_, i) => x(i));
  const last = years.length - 1;
  const labelYs = spreadLabels(series.map((s) => y(s.values[last] ?? 0) + CHART_TEXT / 3), LINE_H);
  const idxOf = (px: number) => Math.max(0, Math.min(last, Math.round(((px - PAD.left) / Math.max(1, W - PAD.left - PAD.right)) * last)));
  const shaded = (shade?.years ?? []).map((yr) => years.indexOf(yr)).filter((i) => i >= 0);
  const step = years.length > 1 ? (W - PAD.left - PAD.right) / last : 0;
  const year = at ? years[at.i] : undefined;

  return (
    <figure className="chart chart-interactive" data-testid={testId ?? 'multi-line'} ref={ref} onMouseLeave={() => setAt(null)}>
      <figcaption className="visually-hidden">{title}</figcaption>
      <div className="legend" data-role="legend">
        {series.map((s) => (
          <span key={s.key} data-series={s.key}>
            <svg width="18" height="10" aria-hidden="true" className="swatch-svg">
              <line x1="0" x2="18" y1="5" y2="5" stroke={s.stroke} strokeWidth={2} strokeDasharray={s.reference ? '5 3' : undefined} />
            </svg>
            {s.label}
          </span>
        ))}
        {shade && shaded.length > 0 && (
          <span data-role="shade-label">
            <svg width="14" height="14" aria-hidden="true" className="swatch-svg">
              <rect width="14" height="14" rx="2" fill="var(--color-caution)" opacity={0.18} />
            </svg>
            {shade.label}
          </span>
        )}
      </div>
      <svg
        width={W}
        height={height}
        viewBox={`0 0 ${W} ${height}`}
        role="img"
        aria-label={`${title}. Use the left and right arrow keys to read each year.`}
        tabIndex={0}
        onMouseMove={(e) => {
          const p = pointer(e, ref.current);
          setAt({ i: idxOf(p.x), ...p });
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          const i = Math.max(0, Math.min(last, (at?.i ?? -1) + (e.key === 'ArrowRight' ? 1 : -1)));
          setAt({ i, x: x(i), y: PAD.top });
        }}
        onBlur={() => setAt(null)}
      >
        <text x={0} y={CHART_TEXT} fontSize={CHART_TEXT} fill="var(--color-muted)" className="axis-label">
          {axisTitle}
        </text>
        {shaded.map((i) => (
          <rect key={i} x={xs[i]! - step / 2} width={Math.max(2, step)} y={PAD.top} height={height - PAD.bottom - PAD.top} fill="var(--color-caution)" opacity={0.14} data-role="shade" />
        ))}
        <ValueAxis ticks={ticks} yOf={y} plotLeft={PAD.left} plotRight={W - PAD.right} />
        {series.map((s) => (
          <path key={s.key} d={linePath(xs, s.values.map((v) => y(v)))} fill="none" stroke={s.stroke} strokeWidth={2} strokeDasharray={s.reference ? '6 4' : undefined} strokeLinejoin="round" data-series={s.key} />
        ))}
        {series.map((s, k) => (
          <text key={`l-${s.key}`} x={W - PAD.right + 8} y={labelYs[k]} fontSize={CHART_TEXT} fill="var(--color-ink)" data-label={s.key}>
            {s.label.length > 18 ? `${s.label.slice(0, 17)}…` : s.label}
          </text>
        ))}
        {/* jscpd:ignore-start — the crosshair and readout every year chart draws, with its own series */}
        {at && <line x1={x(at.i)} x2={x(at.i)} y1={PAD.top} y2={height - PAD.bottom} stroke="var(--color-ink)" strokeWidth={1} data-role="crosshair" />}
        <TimeAxis years={years} xOf={(i) => xs[i]!} top={height - PAD.bottom + 4} plotLeft={PAD.left} plotRight={W - PAD.right} ages={ages} />
      </svg>
      {at && year !== undefined && (
        <ChartTip
          x={at.x}
          y={at.y}
          width={W}
          title={yearTitle(year, at.i, ages)}
          lines={series.map((s) => ({ label: s.label, value: formatMoney(s.values[at.i] ?? 0, { compact: true }), fill: s.stroke }))}
        />
      )}
        {/* jscpd:ignore-end */}
      <HiddenTable
        caption={`${title}: values by year`}
        columns={['Year', ...(ages ? [`${ages.label}'s age`] : []), ...series.map((s) => s.label)]}
        rows={years.map((yr, i) => [yr, ...(ages ? [ages.ages[i] ?? ''] : []), ...series.map((s) => formatMoney(s.values[i] ?? 0))])}
      />
    </figure>
  );
}
