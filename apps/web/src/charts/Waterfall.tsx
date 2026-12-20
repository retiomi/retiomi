// Attribution waterfall (D5, criterion 25 UI): opening, growth, income, spending, taxes, home equity, closing in
// future dollars, then the deflation line that brings closing to today's dollars. Drawn as horizontal steps so
// every label reads in full at 14 px, with the amount written at the end of each row. Pointing at, tapping or
// arrowing to a row outlines it and reads out its exact amount and the running total (4.16, 6.7).

import { formatMoney } from '../format/money.js';
import { ChartTip } from './ChartTip.js';
import { HiddenTable } from './HiddenTable.js';
import { useChartReadout } from './readout.js';
import { linearScale, niceTicks, waterfallSteps } from './scale.js';
import { CHART_TEXT, useWidth } from './useWidth.js';

export interface WaterfallProps {
  title: string;
  opening: number;
  parts: { label: string; value: number }[];
  closingToday: number;
  deflationToToday: number;
  height?: number;
  testId?: string;
}

const ROW = 30;
const VALUE_W = 84;

export function Waterfall({ title, opening, parts, closingToday, deflationToToday, testId }: WaterfallProps) {
  const [ref, W] = useWidth<HTMLElement>();
  const steps = waterfallSteps(opening, parts);
  steps.push({ label: 'Deflation to today', start: steps[steps.length - 1]!.end, end: closingToday, value: -deflationToToday });
  steps.push({ label: "Closing, today's dollars", start: 0, end: closingToday, value: closingToday });
  const LABEL_W = Math.min(220, Math.ceil(Math.max(...steps.map((s) => s.label.length)) * CHART_TEXT * 0.56) + 12);
  const all = steps.flatMap((s) => [s.start, s.end]);
  const ticks = niceTicks(Math.min(0, ...all), Math.max(0, ...all), 4);
  const x = linearScale([ticks[0]!, ticks[ticks.length - 1]!], [LABEL_W, Math.max(LABEL_W + 40, W - VALUE_W)]);
  const top = CHART_TEXT + 12;
  const H = top + steps.length * ROW + 4;
  const { at, svgProps } = useChartReadout({ count: steps.length, indexAt: (_px, py) => Math.floor((py - top) / ROW), anchor: (i) => ({ x: LABEL_W, y: top + (i + 1) * ROW }), vertical: 1 });
  const sel = at ? steps[at.i] : undefined;
  return (
    <figure className="chart chart-interactive" data-testid={testId ?? 'waterfall'} ref={ref}>
      <figcaption className="visually-hidden">{title}</figcaption>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: how the opening net worth became the closing net worth. Use the arrow keys to read each line.`} {...svgProps}>
        <text x={0} y={CHART_TEXT} fontSize={CHART_TEXT} fill="var(--color-muted)" className="axis-label">
          Future dollars; the last row in today&apos;s dollars
        </text>
        <line x1={x(0)} x2={x(0)} y1={top} y2={H - 4} stroke="var(--color-line)" />
        {steps.map((s, i) => {
          const total = i === 0 || i === steps.length - 3 || i === steps.length - 1;
          const fill = total ? 'var(--color-primary-900)' : s.value >= 0 ? 'var(--color-chart-1)' : 'var(--color-chart-3)';
          const y0 = top + i * ROW;
          return (
            <g key={s.label} data-step={s.label}>
              <text x={0} y={y0 + ROW / 2 + CHART_TEXT / 3} fontSize={CHART_TEXT} fill="var(--color-ink)">
                {s.label}
              </text>
              <rect x={Math.min(x(s.start), x(s.end))} y={y0 + 6} width={Math.max(1, Math.abs(x(s.end) - x(s.start)))} height={ROW - 12} fill={fill} />
              <text x={W} y={y0 + ROW / 2 + CHART_TEXT / 3} textAnchor="end" fontSize={CHART_TEXT} fill="var(--color-ink)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {formatMoney(s.value, { compact: true, signed: !total })}
              </text>
            </g>
          );
        })}
        {at && <rect x={1} y={top + at.i * ROW + 2} width={Math.max(0, W - 2)} height={ROW - 4} fill="none" stroke="var(--color-ink)" strokeWidth={2} rx={4} data-role="selected" />}
      </svg>
      {at && sel && (
        <ChartTip
          x={at.x}
          y={at.y}
          width={W}
          title={sel.label}
          lines={[
            { label: 'Amount', value: formatMoney(sel.value) },
            { label: 'Running total', value: formatMoney(sel.end) },
          ]}
        />
      )}
      <HiddenTable caption={`${title}: each line of the ledger identity`} columns={['Line', 'Amount', 'Running total']} rows={steps.map((s) => [s.label, formatMoney(s.value), formatMoney(s.end)])} testId="waterfall-table" />
    </figure>
  );
}
