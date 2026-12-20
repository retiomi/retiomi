// Money in above the line, money out below it, one bar per year (Decision 73): the income sources stack upwards from
// zero and the spending, taxes and savings stack downwards, so a year where the bars are uneven is a year the accounts
// covered or absorbed. One hue family per side (docs/design.md 4.14). Hovering or focusing a year lists its parts;
// clicking it chooses that year for the money flow and the spending rings beside it.
// jscpd:ignore-start — the chart modules' shared import list
import { useState } from 'react';
import { formatMoney } from '../format/money.js';
import { LINE_H, TimeAxis, timeAxisHeight, ValueAxis, valueAxisWidth, type AgeAxis } from './axis.js';
import { ChartTip, yearTitle } from './ChartTip.js';
import { HiddenTable } from './HiddenTable.js';
import { pointer } from './Sankey.js';
import { extent, gappedPath, linearScale, niceTicks, type ReferenceLine } from './scale.js';
import { useTween } from './useTween.js';
import { CHART_TEXT, useWidth } from './useWidth.js';
// jscpd:ignore-end

export interface BarSeries {
  key: string;
  label: string;
  /** Today's dollars per year, zero or more. */
  values: number[];
  fill: string;
}

export interface DivergingBarsProps {
  title: string;
  axisTitle: string;
  years: number[];
  up: BarSeries[];
  down: BarSeries[];
  upLabel: string;
  downLabel: string;
  ages?: AgeAxis | undefined;
  selectedYear?: number | null;
  onYear?: (year: number) => void;
  height?: number;
  testId?: string;
  /** A dashed reference line on the money-in side (the 4% rule's draw added to income); null where it does not apply. */
  reference?: ReferenceLine | undefined;
}

export function DivergingBars({ title, axisTitle, years, up, down, upLabel, downLabel, ages, selectedYear, onYear, height = 340, testId, reference }: DivergingBarsProps) {
  const [ref, W] = useWidth<HTMLElement>();
  const [at, setAt] = useState<{ i: number; x: number; y: number } | null>(null);
  const all = [...up, ...down];
  const flat = useTween(all.flatMap((s) => s.values));
  const val = (k: number, i: number) => flat[k * years.length + i] ?? 0;
  const upTot = years.map((_, i) => up.reduce((s, _x, k) => s + val(k, i), 0));
  const downTot = years.map((_, i) => down.reduce((s, _x, k) => s + val(up.length + k, i), 0));
  const [lo, hi] = extent([...upTot, ...downTot.map((v) => -v), ...(reference?.values.filter((v): v is number => v !== null) ?? [])]);
  const ticks = niceTicks(lo, hi, 5);
  const PAD = { left: valueAxisWidth(ticks), right: 12, top: LINE_H + 12, bottom: timeAxisHeight(ages) };
  const y = linearScale([ticks[0]!, ticks[ticks.length - 1]!], [height - PAD.bottom, PAD.top]);
  const slot = (W - PAD.left - PAD.right) / Math.max(1, years.length);
  const barW = Math.max(2, slot * 0.72);
  const centre = (i: number) => PAD.left + i * slot + slot / 2;
  const idxOf = (px: number) => Math.max(0, Math.min(years.length - 1, Math.floor((px - PAD.left) / slot)));

  return (
    <figure className="chart chart-interactive" data-testid={testId ?? 'diverging-bars'} ref={ref} onMouseLeave={() => setAt(null)}>
      <figcaption className="visually-hidden">{title}</figcaption>
      <div className="legend legend-two" data-role="legend">
        <span className="legend-group">{upLabel}:</span>
        {up.map((s) => (
          <span key={s.key}>
            <svg width="14" height="14" aria-hidden="true" className="swatch-svg">
              <rect width="14" height="14" rx="2" fill={s.fill} />
            </svg>
            {s.label}
          </span>
        ))}
        <span className="legend-break" />
        <span className="legend-group">{downLabel}:</span>
        {down.map((s) => (
          <span key={s.key}>
            <svg width="14" height="14" aria-hidden="true" className="swatch-svg">
              <rect width="14" height="14" rx="2" fill={s.fill} />
            </svg>
            {s.label}
          </span>
        ))}
        {reference && (
          <>
            <span className="legend-break" />
            <span data-series="reference">
              <svg width="18" height="10" aria-hidden="true" className="swatch-svg">
                <line x1="0" x2="18" y1="5" y2="5" stroke="var(--color-ink)" strokeWidth={2} strokeDasharray="5 3" />
              </svg>
              {reference.label}
            </span>
          </>
        )}
      </div>
      <svg
        width={W}
        height={height}
        viewBox={`0 0 ${W} ${height}`}
        role="img"
        tabIndex={0}
        aria-label={`${title} in today's dollars by year. Use the left and right arrow keys to read each year, Enter to choose it.`}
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
          setAt({ i, x: centre(i), y: PAD.top });
        }}
        onBlur={() => setAt(null)}
      >
        <text x={0} y={CHART_TEXT} fontSize={CHART_TEXT} fill="var(--color-muted)" className="axis-label">
          {axisTitle}
        </text>
        <ValueAxis ticks={ticks} yOf={y} plotLeft={PAD.left} plotRight={W - PAD.right} />
        {years.map((yr, i) => {
          const x0 = PAD.left + i * slot + (slot - barW) / 2;
          let upLvl = 0;
          let downLvl = 0;
          const dim = (at && at.i !== i) || (selectedYear != null && selectedYear !== yr && !at);
          return (
            <g key={yr} data-year={yr} opacity={dim ? 0.55 : 1}>
              {up.map((s, k) => {
                const v = val(k, i);
                const a = y(upLvl + v);
                const b = y(upLvl);
                upLvl += v;
                return v > 0 ? <rect key={s.key} x={x0} y={a} width={barW} height={Math.max(0, b - a)} fill={s.fill} stroke="var(--color-bg)" strokeWidth={barW > 6 ? 1 : 0} data-series={s.key} /> : null;
              })}
              {down.map((s, k) => {
                const v = val(up.length + k, i);
                const a = y(-downLvl);
                const b = y(-downLvl - v);
                downLvl += v;
                return v > 0 ? <rect key={s.key} x={x0} y={a} width={barW} height={Math.max(0, b - a)} fill={s.fill} stroke="var(--color-bg)" strokeWidth={barW > 6 ? 1 : 0} data-series={s.key} /> : null;
              })}
              {selectedYear === yr && <rect x={x0 - 2} y={y(upTot[i] ?? 0) - 2} width={barW + 4} height={Math.max(0, y(-(downTot[i] ?? 0)) - y(upTot[i] ?? 0)) + 4} fill="none" stroke="var(--color-ink)" strokeWidth={2} rx={2} data-role="selected-year" />}
            </g>
          );
        })}
        <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} stroke="var(--color-ink)" strokeWidth={1.5} />
        {reference && <path d={gappedPath(reference.values, centre, y)} fill="none" stroke="var(--color-ink)" strokeWidth={2} strokeDasharray="6 4" data-series="reference" />}
        <TimeAxis years={years} xOf={centre} top={height - PAD.bottom + 4} plotLeft={PAD.left} plotRight={W - PAD.right} ages={ages} />
      </svg>
      {at && (
        <ChartTip
          x={at.x}
          y={at.y}
          width={W}
          title={yearTitle(years[at.i]!, at.i, ages)}
          lines={[
            ...up.filter((s) => (s.values[at.i] ?? 0) > 0.5).map((s) => ({ label: s.label, value: formatMoney(s.values[at.i] ?? 0, { compact: true }), fill: s.fill })),
            ...down.filter((s) => (s.values[at.i] ?? 0) > 0.5).map((s) => ({ label: s.label, value: `-${formatMoney(s.values[at.i] ?? 0, { compact: true })}`, fill: s.fill })),
            ...(reference && reference.values[at.i] != null ? [{ label: reference.label, value: formatMoney(reference.values[at.i]!, { compact: true }) }] : []),
          ]}
        />
      )}
      <HiddenTable
        caption={`${title}: today's dollars by year, money in and money out`}
        columns={['Year', ...(ages ? [`${ages.label}'s age`] : []), ...up.map((s) => `${s.label} (in)`), ...down.map((s) => `${s.label} (out)`), ...(reference ? [reference.label] : [])]}
        rows={years.map((yr, i) => [yr, ...(ages ? [ages.ages[i] ?? ''] : []), ...all.map((s) => formatMoney(s.values[i] ?? 0)), ...(reference ? [reference.values[i] == null ? '' : formatMoney(reference.values[i]!)] : [])])}
        testId={testId ? `${testId}-table` : 'diverging-bars-table'}
      />
    </figure>
  );
}
