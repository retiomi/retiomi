// The residence-calendar ribbon: one strip per year, each month filled by where the household is (D6). Cells are
// too small to carry a name, so places are keyed above the strips by fill and pattern (never colour alone, 2.15).
// Pointing at, tapping or arrowing to a month outlines it and reads out the month and the place (4.16, 6.7).

import { ChartTip } from './ChartTip.js';

import { HiddenTable } from './HiddenTable.js';
import { useChartReadout } from './readout.js';
import { runsOf, SERIES_FILLS } from './scale.js';
import { CHART_TEXT, useWidth } from './useWidth.js';

export interface RibbonProps {
  title: string;
  months: { year: number; month: number; locationId: string }[];
  /** Pack names by location id, for labels. */
  names: Record<string, string>;
  testId?: string;
}

const ROW_H = 12;
const LABEL_W = 48;
const HEAD = CHART_TEXT + 8;
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const RIBBON_PATTERNS = ['', 'url(#ribbon-hatch)', 'url(#ribbon-dots)', '', 'url(#ribbon-hatch)', 'url(#ribbon-dots)'];

export function Ribbon({ title, months, names, testId }: RibbonProps) {
  const [ref, W] = useWidth<HTMLElement>();
  const years = [...new Set(months.map((m) => m.year))];
  const locations = [...new Set(months.map((m) => m.locationId))];
  const fill = (loc: string) => {
    const i = locations.indexOf(loc);
    return RIBBON_PATTERNS[i % RIBBON_PATTERNS.length] || SERIES_FILLS[i % SERIES_FILLS.length]!;
  };
  const cellW = (W - LABEL_W) / 12;
  const H = HEAD + years.length * ROW_H + 4;
  // one index per month cell, a year's twelve in a row: left and right step a month, up and down a year
  const { at, svgProps } = useChartReadout({
    count: years.length * 12,
    indexAt: (px, py) => Math.max(0, Math.min(years.length - 1, Math.floor((py - HEAD) / ROW_H))) * 12 + Math.max(0, Math.min(11, Math.floor((px - LABEL_W) / Math.max(1, cellW)))),
    anchor: (k) => ({ x: LABEL_W + (k % 12) * cellW, y: HEAD + Math.floor(k / 12) * ROW_H + ROW_H }),
    vertical: 12,
  });
  const sel = at ? { year: years[Math.floor(at.i / 12)]!, month: (at.i % 12) + 1 } : null;
  const place = sel && months.find((m) => m.year === sel.year && m.month === sel.month)?.locationId;
  return (
    <figure className="chart ribbon chart-interactive" data-testid={testId ?? 'ribbon'} ref={ref}>
      <figcaption className="visually-hidden">{title}</figcaption>
      <div className="legend" data-role="legend">
        {locations.map((loc) => (
          <span key={loc}>
            <svg width="14" height="14" aria-hidden="true" className="swatch-svg">
              <rect width="14" height="14" fill={fill(loc)} stroke="var(--color-muted)" strokeWidth="1" />
            </svg>
            {names[loc] ?? loc}
          </span>
        ))}
      </div>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: each row is a year, each cell a month filled by place. Use the arrow keys to read each month.`} {...svgProps}>
        <defs>
          <pattern id="ribbon-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="var(--color-primary-500)" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--color-bg)" strokeWidth="2" />
          </pattern>
          <pattern id="ribbon-dots" width="5" height="5" patternUnits="userSpaceOnUse">
            <rect width="5" height="5" fill="var(--color-line)" />
            <circle cx="2.5" cy="2.5" r="1.3" fill="var(--color-primary-900)" />
          </pattern>
        </defs>
        {MONTHS.map((m, i) => (
          <text key={i} x={LABEL_W + i * cellW + cellW / 2} y={CHART_TEXT} textAnchor="middle" fontSize={CHART_TEXT} fill="var(--color-muted)">
            {m}
          </text>
        ))}
        {years.map((yr, r) => {
          const row = months.filter((m) => m.year === yr).sort((a, b) => a.month - b.month);
          const top = HEAD + r * ROW_H;
          return (
            <g key={yr} data-year={yr}>
              {(r % 5 === 0 || r === years.length - 1) && (
                <text x={LABEL_W - 8} y={top + ROW_H / 2 + CHART_TEXT / 3} textAnchor="end" fontSize={CHART_TEXT} fill="var(--color-muted)">
                  {yr}
                </text>
              )}
              {runsOf(row.map((m) => m.locationId)).map((run) => (
                <rect
                  key={`${yr}-${run.from}`}
                  x={LABEL_W + run.from * cellW}
                  y={top + 1}
                  width={(run.to - run.from + 1) * cellW - 1}
                  height={ROW_H - 2}
                  fill={fill(run.value)}
                  data-location={run.value}
                  data-months={run.to - run.from + 1}
                />
              ))}
            </g>
          );
        })}
        {at && <rect x={LABEL_W + (at.i % 12) * cellW} y={HEAD + Math.floor(at.i / 12) * ROW_H} width={cellW - 1} height={ROW_H} fill="none" stroke="var(--color-ink)" strokeWidth={2} data-role="selected" />}
      </svg>
      {at && sel && <ChartTip x={at.x} y={at.y} width={W} title={`${MONTH_NAMES[sel.month - 1]} ${sel.year}`} lines={place ? [{ label: 'Place', value: names[place] ?? place, fill: fill(place) }] : []} />}
      <HiddenTable
        caption={`${title}: location by year and month`}
        columns={['Year', ...Array.from({ length: 12 }, (_, i) => `Month ${i + 1}`)]}
        rows={years.map((yr) => [yr, ...months.filter((m) => m.year === yr).sort((a, b) => a.month - b.month).map((m) => names[m.locationId] ?? m.locationId)])}
        testId="ribbon-table"
        numeric={false}
      />
    </figure>
  );
}
