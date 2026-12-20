// Does the money last (issue 195): net worth by year above income and spending by year, in one figure on one year
// axis, so a year sits at the same x in both plots and one readout covers both (docs/design.md 4.16, 6.7). Two plots,
// not one with two scales: net worth is in millions and a year's cash flow in hundreds of thousands, so on one scale
// the bars would flatten. Each year's gap between income and spending is drawn between the two, shortfall and surplus
// in different colours; debt payoffs, spending lines ending and life events are marked across both plots.

import { formatMoney } from '../format/money.js';
import type { MoneyLastsView } from '../dashboard/viewmodel.js';
import { ChartTip, yearTitle } from './ChartTip.js';
import { LINE_H, TimeAxis, timeAxisHeight, ValueAxis, valueAxisWidth, type AgeAxis } from './axis.js';
import { HiddenTable } from './HiddenTable.js';
import { EventMarks, mergeMarkers, placeMarkers } from './LineChart.js';
import { useChartReadout } from './readout.js';
import { extent, linePath, linearScale, niceTicks } from './scale.js';
import { CHART_TEXT, useWidth } from './useWidth.js';

const TOP_H = 200;
const BOTTOM_H = 170;
const GAP_H = LINE_H * 3;
const RIGHT = 12;
const EVENT_ROWS = 3;
const SPENDING = 'var(--color-muted)';

export function MoneyLastsChart({ view, ages }: { view: MoneyLastsView; ages: AgeAxis | undefined }) {
  const [ref, W] = useWidth<HTMLElement>();
  const { years, netWorth, income, spending, gap, band } = view;
  const n = years.length;
  const events = mergeMarkers(view.markers);
  const eventRows = events.length ? EVENT_ROWS : 0;
  const nwTicks = niceTicks(...extent([...netWorth.today, ...(band ? [...band.low, ...band.high] : []), 0]), 4);
  const cfTicks = niceTicks(...extent([...income.today, ...spending.today, 0]), 3);
  const left = Math.max(valueAxisWidth(nwTicks), valueAxisWidth(cfTicks));
  const right = W - RIGHT;
  // the plots, top to bottom: event labels, net worth, a title line for the cash flow, cash flow, the year axis
  const nwTop = LINE_H + 12 + eventRows * LINE_H;
  const nwBottom = nwTop + TOP_H;
  const cfTop = nwBottom + GAP_H;
  const cfBottom = cfTop + BOTTOM_H;
  const H = cfBottom + timeAxisHeight(ages);
  const yNw = linearScale([nwTicks[0]!, nwTicks[nwTicks.length - 1]!], [nwBottom, nwTop]);
  const yCf = linearScale([cfTicks[0]!, cfTicks[cfTicks.length - 1]!], [cfBottom, cfTop]);
  // one slot per year, shared by both plots: the line's point and the bar sit at the slot's centre
  const slot = (right - left) / Math.max(1, n);
  const xOf = (i: number) => left + i * slot + slot / 2;
  const xs = years.map((_, i) => xOf(i));
  const barW = Math.max(2, slot * 0.6);
  // the gap sits as a narrow column at the bar's right edge, beside the spending, not over it
  const gapW = Math.max(2, Math.min(8, barW * 0.3));
  const placed = placeMarkers(
    events.flatMap((m) => (years.includes(m.year) ? [{ x: xOf(years.indexOf(m.year)), label: m.label }] : [])),
    left,
    W - 8,
    EVENT_ROWS,
  );
  const eventIn = (i: number) => events.find((m) => m.year === years[i])?.label;
  const { at, svgProps } = useChartReadout({ count: n, indexAt: (px) => Math.floor((px - left) / Math.max(1, slot)), anchor: (i) => ({ x: xOf(i), y: nwTop }) });
  const money = (v: number | undefined) => formatMoney(v ?? 0, { compact: true });
  const tip = (i: number) => {
    const g = gap.today[i] ?? 0;
    const gf = gap.future[i] ?? 0;
    return [
      { label: 'Income', value: money(income.today[i]), fill: 'var(--color-ink)' },
      { label: 'Spending', value: money(spending.today[i]), fill: SPENDING },
      g < 0 ? { label: 'Shortfall', value: money(-g), fill: 'var(--color-negative)' } : { label: 'Surplus', value: money(g), fill: 'var(--color-positive)' },
      { label: 'Net worth at year end', value: money(netWorth.today[i]), fill: 'var(--color-primary-700)' },
      ...(eventIn(i) ? [{ label: 'This year', value: eventIn(i)! }] : []),
      { label: 'Future dollars', value: `income ${money(income.future[i])}, spending ${money(spending.future[i])}, ${gf < 0 ? 'shortfall' : 'surplus'} ${money(Math.abs(gf))}, net worth ${money(netWorth.future[i])}` },
    ];
  };
  return (
    <figure className="chart chart-interactive money-lasts-chart" data-testid="money-lasts-chart" ref={ref}>
      <figcaption className="visually-hidden">Net worth, income and spending by year</figcaption>
      <Key />
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Net worth by year above income and spending by year, today's dollars, on one year axis. Use the arrow keys to read each year." {...svgProps}>
        <text x={0} y={CHART_TEXT} fontSize={CHART_TEXT} fill="var(--color-muted)" className="axis-label">
          Net worth at year end, today&apos;s dollars
        </text>
        <ValueAxis ticks={nwTicks} yOf={yNw} plotLeft={left} plotRight={right} />
        {band && n === 1 && (
          // one year has no area to shade: the range is a bar at that year, as LineChart draws it
          <line x1={xs[0]} x2={xs[0]} y1={yNw(band.high[0] ?? 0)} y2={yNw(band.low[0] ?? 0)} stroke="var(--color-accent-500)" strokeOpacity={0.45} strokeWidth={10} strokeLinecap="round" data-series="band" />
        )}
        {band && n > 1 && (
          <path d={`${linePath(xs, band.high.map((v) => yNw(v)))}${linePath([...xs].reverse(), [...band.low].reverse().map((v) => yNw(v))).replace(/^M/, 'L')}Z`} fill="var(--color-accent-500)" opacity={0.18} data-series="band" />
        )}
        {n > 1 && <path d={linePath(xs, netWorth.today.map((v) => yNw(v)))} fill="none" stroke="var(--color-primary-700)" strokeWidth={3} data-series="net-worth" />}
        {years.map((yr, i) => (
          <circle key={yr} cx={xs[i]} cy={yNw(netWorth.today[i] ?? 0)} r={n > 1 ? 0 : 5} fill="var(--color-primary-700)" data-role="net-worth-point" data-year={yr} />
        ))}

        <text x={0} y={cfTop - LINE_H + 2} fontSize={CHART_TEXT} fill="var(--color-muted)" className="axis-label">
          Income and spending each year, today&apos;s dollars
        </text>
        <ValueAxis ticks={cfTicks} yOf={yCf} plotLeft={left} plotRight={right} />
        {years.map((yr, i) => {
          const out = spending.today[i] ?? 0;
          const inc = income.today[i] ?? 0;
          const g = gap.today[i] ?? 0;
          const x = xs[i]!;
          return (
            <g key={yr} data-role="cash-year" data-year={yr} data-x={x}>
              <rect x={x - barW / 2} y={Math.min(yCf(out), yCf(0))} width={Math.max(1, barW - gapW - 1)} height={Math.abs(yCf(0) - yCf(out))} fill={SPENDING} data-series="spending" />
              <rect x={x + barW / 2 - gapW} y={Math.min(yCf(inc), yCf(out))} width={gapW} height={Math.max(1, Math.abs(yCf(inc) - yCf(out)))} fill={g < 0 ? 'var(--color-negative)' : 'var(--color-positive)'} data-role="gap" data-year={yr} data-gap={g < 0 ? 'shortfall' : 'surplus'} />
            </g>
          );
        })}
        <polyline points={xs.map((x, i) => `${x},${yCf(income.today[i] ?? 0)}`).join(' ')} fill="none" stroke="var(--color-ink)" strokeWidth={2.5} data-series="income" />

        <EventMarks lines={events.flatMap((m) => (years.includes(m.year) ? [{ year: m.year, x: xOf(years.indexOf(m.year)) }] : []))} placed={placed} top={nwTop - 6} bottom={cfBottom} />
        <TimeAxis years={years} xOf={xOf} top={cfBottom + 4} plotLeft={left} plotRight={right} ages={ages} />
        {at && <line x1={xOf(at.i)} x2={xOf(at.i)} y1={nwTop} y2={cfBottom} stroke="var(--color-ink)" strokeWidth={1} data-role="crosshair" />}
      </svg>
      {at && years[at.i] !== undefined && <ChartTip x={at.x} y={at.y} width={W} title={yearTitle(years[at.i]!, at.i, ages)} lines={tip(at.i)} />}
      {band && (
        <p className="chart-note" data-role="band-label">
          <span className="swatch band" aria-hidden="true" />
          Shaded: where 8 of 10 simulated futures put net worth (today&apos;s dollars).
        </p>
      )}
      {events.length > 0 && (
        <p className="chart-note" data-role="events">
          Marked: {events.map((m) => `${m.year} ${m.label}`).join(' · ')}
        </p>
      )}
      <HiddenTable
        caption="Net worth, income and spending by year, with the gap between income and spending"
        columns={['Year', ...(ages ? [`${ages.label}'s age`] : []), "Income (today's dollars)", "Spending (today's dollars)", "Income less spending (today's dollars)", "Net worth at year end (today's dollars)", 'Income (future dollars)', 'Spending (future dollars)', 'Net worth (future dollars)']}
        rows={years.map((yr, i) => [yr, ...(ages ? [ages.ages[i] ?? ''] : []), formatMoney(income.today[i] ?? 0), formatMoney(spending.today[i] ?? 0), formatMoney(gap.today[i] ?? 0), formatMoney(netWorth.today[i] ?? 0), formatMoney(income.future[i] ?? 0), formatMoney(spending.future[i] ?? 0), formatMoney(netWorth.future[i] ?? 0)])}
      />
    </figure>
  );
}

/** The key above the plots: what the line, the bars and the two gap colours are. */
function Key() {
  const rows: [string, string, 'bar' | 'line'][] = [
    ['Net worth', 'var(--color-primary-700)', 'line'],
    ['Income', 'var(--color-ink)', 'line'],
    ['Spending', SPENDING, 'bar'],
    ['Shortfall', 'var(--color-negative)', 'bar'],
    ['Surplus', 'var(--color-positive)', 'bar'],
  ];
  return (
    <div className="legend" data-role="legend">
      {rows.map(([label, fill, kind]) => (
        <span key={label}>
          <svg width="14" height="14" aria-hidden="true" className="swatch-svg">
            {kind === 'line' ? <line x1="0" x2="14" y1="7" y2="7" stroke={fill} strokeWidth="3" /> : <rect width="14" height="14" rx="2" fill={fill} />}
          </svg>
          {label}
        </span>
      ))}
    </div>
  );
}
