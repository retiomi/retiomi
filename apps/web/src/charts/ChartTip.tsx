// The hover and focus detail every report chart shares (docs/design.md 4.16: an extra, never the only place a number
// lives; the table carries all of it). Positioned inside the chart's figure, kept inside its width.
import type { AgeAxis } from './axis.js';

export interface TipLine {
  label: string;
  value: string;
  /** A colour key beside the label, for the series the line belongs to. */
  fill?: string;
}

export function ChartTip({ x, y, width, title, lines }: { x: number; y: number; width: number; title: string; lines: TipLine[] }) {
  const W = 240;
  const left = Math.max(0, Math.min(width - W, x + 12));
  return (
    <div className="chart-tip" role="status" aria-live="polite" style={{ left, top: Math.max(0, y + 12), width: W }} data-testid="chart-tip">
      <strong>{title}</strong>
      {lines.map((l) => (
        <span key={l.label} className="chart-tip-line">
          {l.fill && (
            <svg width="10" height="10" aria-hidden="true">
              <rect width="10" height="10" rx="2" fill={l.fill} />
            </svg>
          )}
          <span className="chart-tip-label">{l.label}</span>
          <span className="chart-tip-value">{l.value}</span>
        </span>
      ))}
    </div>
  );
}

/** A year chart's readout title: the year, then each person's age that year ("2031, Alex 67, Sam 65"). */
export function yearTitle(year: number, i: number, ages: AgeAxis | undefined): string {
  const people = ages ? [ages, ...(ages.others ?? [])] : [];
  return [String(year), ...people.flatMap((p) => (p.ages[i] === undefined ? [] : [`${p.label} ${p.ages[i]}`]))].join(', ');
}
