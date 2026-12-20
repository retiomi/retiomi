// Shared axis pieces: the time axis reads in ages with the calendar year beneath (docs/design.md 4.11), the value
// axis in compact dollars; every label at the 14 px floor.
import { formatMoney } from '../format/money.js';
import { CHART_TEXT, tickIndexes } from './useWidth.js';

/** Who the ages on the time axis belong to, and their age in each year (undefined once they have died). */
export interface AgeAxis {
  label: string;
  ages: (number | undefined)[];
  /** Each further person's label and ages, for the readout; the axis draws the first person's only. */
  others?: { label: string; ages: (number | undefined)[] }[];
}

/** Ages from birth years over a chart's years: `first` on the axis, every other person after it for the readout. */
export function birthAgeAxis<P extends { id: string; birth: { year: number } }>(people: readonly P[], firstId: string, years: readonly number[], labelOf: (p: P) => string): AgeAxis | undefined {
  const first = people.find((p) => p.id === firstId);
  if (!first) return undefined;
  const of = (p: P) => ({ label: labelOf(p), ages: years.map((yr) => yr - p.birth.year) });
  const rest = people.filter((p) => p !== first);
  return { ...of(first), ...(rest.length ? { others: rest.map(of) } : {}) };
}

export const LINE_H = CHART_TEXT + 4;

/** Bottom space the time axis needs: one line with years only, two with ages, plus its title. */
export function timeAxisHeight(ages: AgeAxis | undefined): number {
  return (ages ? 2 : 1) * LINE_H + LINE_H + 8;
}

export function TimeAxis({ years, xOf, top, plotLeft, plotRight, ages }: { years: number[]; xOf: (i: number) => number; top: number; plotLeft: number; plotRight: number; ages?: AgeAxis | undefined }) {
  const idx = tickIndexes(years.length, plotRight - plotLeft, ages ? 44 : 52);
  const lines = ages ? 2 : 1;
  return (
    <g className="time-axis">
      {idx.map((i) => {
        const age = ages?.ages[i];
        return (
          <text key={years[i]} x={xOf(i)} y={top + LINE_H - 2} textAnchor="middle" fontSize={CHART_TEXT}>
            {ages ? (
              <>
                <tspan x={xOf(i)} fill="var(--color-ink)">
                  {age ?? ''}
                </tspan>
                <tspan x={xOf(i)} dy={LINE_H} fill="var(--color-muted)">
                  {years[i]}
                </tspan>
              </>
            ) : (
              <tspan fill="var(--color-muted)">{years[i]}</tspan>
            )}
          </text>
        );
      })}
      <text x={plotLeft} y={top + (lines + 1) * LINE_H} fontSize={CHART_TEXT} fill="var(--color-muted)" className="axis-title">
        {ages ? `${ages.label}'s age, with the year beneath` : 'Year'}
      </text>
    </g>
  );
}

/** Left padding that fits the widest compact money tick. */
export function valueAxisWidth(ticks: number[]): number {
  const longest = Math.max(...ticks.map((t) => formatMoney(t, { compact: true }).length));
  return Math.ceil(longest * CHART_TEXT * 0.6) + 12;
}

export function ValueAxis({ ticks, yOf, plotLeft, plotRight }: { ticks: number[]; yOf: (v: number) => number; plotLeft: number; plotRight: number }) {
  return (
    <g className="value-axis">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={plotLeft} x2={plotRight} y1={yOf(t)} y2={yOf(t)} stroke="var(--color-line)" strokeWidth={1} />
          <text x={plotLeft - 8} y={yOf(t) + CHART_TEXT / 3} textAnchor="end" fontSize={CHART_TEXT} fill="var(--color-muted)">
            {formatMoney(t, { compact: true })}
          </text>
        </g>
      ))}
    </g>
  );
}
