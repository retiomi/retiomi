// The reports (Decision 73): the money flow, where the money goes, money in and out each year, net worth by kind of
// holding, taxes, required distributions and the year-by-year table, all from the engine's buildReport. One chosen
// year (or the whole plan) drives the flow and the rings; clicking a year in the yearly charts chooses it, and "Play"
// steps through the years when the household presses it (never on its own, docs/design.md 6.10). Every chart opens
// with one sentence of what it shows and carries its table (4.15).
import { buildReport, fourPercentReference, type Plan, type Report, type SpendingNode } from '@planner/engine';
import { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { DivergingBars, type BarSeries } from '../charts/DivergingBars.js';
import { Sankey, type FlowItem } from '../charts/Sankey.js';
import { StackedArea } from '../charts/StackedArea.js';
import { StackedBars } from '../charts/StackedBars.js';
import { Sunburst, type SunNode } from '../charts/Sunburst.js';
import { useRun } from '../analytics/provider.js';
import { ageAxis, ageIn } from '../dashboard/viewmodel.js';
import { afterHeirsTax, formatMoney } from '../format/money.js';
import type { RunResult } from '../worker/protocol.js';
import { familyStep, GROUP_TOKEN, SOURCE_FILL, SOURCE_LABEL, spendingLabel, TAX_LABEL, TREATMENT_FILL, TREATMENT_LABEL, USE_FILL, USE_LABEL } from './labels.js';
import { DebtPaydown, debtSummary } from './DebtPaydown.js';
import { YearTable } from './YearTable.js';

const EVENT_KINDS = new Set(['retirement', 'claim', 'relocation', 'sale', 'depletion']);
const PLAY_STEP_MS = 900;

export function Reports({ plan }: { plan: Plan }) {
  const run = useRun(plan, plan.assumptions.forecastMode, false);
  if (plan.household.people.length === 0) return <p data-testid="reports-empty">Reports appear once the plan has at least one person.</p>;
  if (run.status === 'loading') return <div className="card" aria-busy="true" data-testid="reports-loading">Running the projection for {plan.name}.</div>;
  if (run.status === 'error') return <div className="card banner alert" role="alert">The projection cannot be computed, so no report is shown: {run.error}</div>;
  return <ReportsBody plan={plan} run={run.value} />;
}

/** The year the reports open on: the first year after retirement, or the plan's first year without one. */
export function defaultReportYear(report: Report, run: RunResult): number {
  const retireYear = run.projection.milestones.find((m) => m.kind === 'retirement')?.year;
  return retireYear !== undefined && report.years.includes(retireYear + 1) ? retireYear + 1 : report.years[0]!;
}

function ReportsBody({ plan, run }: { plan: Plan; run: RunResult }) {
  const report = useMemo(() => buildReport(plan, run.projection, plan.assumptions.deflator), [plan, run.projection]);
  const years = report.years;
  const first = years[0]!;
  const [year, setYear] = useState<number | null>(() => defaultReportYear(report, run));
  const [playing, setPlaying] = useState(false);
  const [showRule, setShowRule] = useState(true);
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setYear((y) => {
        const i = y === null ? 0 : years.indexOf(y) + 1;
        if (i >= years.length) {
          setPlaying(false);
          return years[years.length - 1]!;
        }
        return years[i]!;
      });
    }, PLAY_STEP_MS);
    return () => clearInterval(id);
  }, [playing, years]);

  const age = ageIn(plan, run.projection, year);

  return (
    <div className="reports" data-testid="reports">
      <div className="reports-toolbar" role="group" aria-label="Which year the money flow and the spending rings show">
        <div className="segmented" role="radiogroup" aria-label="Scope">
          <button type="button" role="radio" aria-checked={year !== null} className={year !== null ? 'on' : ''} onClick={() => setYear((y) => y ?? first)} data-action="scope-year">
            One year
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={year === null}
            className={year === null ? 'on' : ''}
            onClick={() => {
              setPlaying(false);
              setYear(null);
            }}
            data-action="scope-lifetime"
          >
            Whole plan
          </button>
        </div>
        <label className="year-slider">
          <span>Year {year ?? '(whole plan)'}{year !== null && age ? `, ${age.label} ${age.age}` : ''}</span>
          <input
            type="range"
            min={first}
            max={years[years.length - 1]}
            step={1}
            value={year ?? first}
            disabled={year === null}
            onChange={(e) => {
              setPlaying(false);
              setYear(Number(e.target.value));
            }}
            data-testid="year-slider"
          />
        </label>
        <button
          type="button"
          className="btn quiet"
          onClick={() => {
            if (playing) return setPlaying(false);
            if (year === null || year === years[years.length - 1]) setYear(first);
            setPlaying(true);
          }}
          aria-pressed={playing}
          data-action="play-years"
        >
          {playing ? 'Pause' : 'Play through the years'}
        </button>
        <label className="reports-rule-toggle">
          <input type="checkbox" checked={showRule} onChange={(e) => setShowRule(e.target.checked)} data-action="toggle-rule" /> Show the 4% rule
        </label>
        <span className="reports-toolbar-end">
          <button type="button" className="btn secondary" onClick={() => printReports({ plan, run, report, year, showRule })} data-action="print-reports">
            Save as PDF
          </button>
        </span>
      </div>

      <ReportSections plan={plan} run={run} report={report} year={year} onYear={(y) => (setPlaying(false), setYear(y))} prefix="" showRule={showRule} />
    </div>
  );
}

interface SectionsProps {
  plan: Plan;
  run: RunResult;
  report: Report;
  year: number | null;
  onYear: (year: number) => void;
  /** "" on screen; "print-" for the copy printed on its own, so no id or test id repeats. */
  prefix: string;
  /** Draw the 4% rule as a dashed reference line on the money in and out and net worth charts (Decision 81). */
  showRule?: boolean;
}

function ReportSections({ plan, run, report, year, onYear, prefix, showRule = true }: SectionsProps) {
  const years = report.years;
  const first = years[0]!;
  const ages = ageAxis(plan, run.projection);
  const rule = useMemo(() => (showRule ? fourPercentReference(plan, run.projection, report, plan.assumptions.forecastMode) : null), [showRule, plan, run.projection, report]);
  const ruleNote = rule ? ` The rule draws ${formatMoney(rule.firstDrawToday, { compact: true })} a year from ${rule.retirementYear}, raised with inflation: a benchmark, not advice.` : '';
  const markers = run.projection.milestones.filter((m) => EVENT_KINDS.has(m.kind)).map((m) => ({ year: m.year, label: m.label }));
  const age = ageIn(plan, run.projection, year);
  const flow = year === null ? report.flows.lifetime : (report.flows.byYear[years.indexOf(year)] ?? report.flows.lifetime);
  const spending = year === null ? report.spending.lifetime : (report.spending.byYear[years.indexOf(year)] ?? report.spending.lifetime);
  const scopeLabel = year === null ? `over the plan (${first} to ${years[years.length - 1]})` : `in ${year}`;
  const scopeTitle = year === null ? 'over the whole plan' : `in ${year}${age ? `, when ${age.label} is ${age.age}` : ''}`;

  const sources: FlowItem[] = flow.sources.map((p) => ({ key: p.key, label: SOURCE_LABEL[p.key], value: p.value, future: p.future, fill: SOURCE_FILL[p.key] }));
  const uses: FlowItem[] = flow.uses.map((p) => ({ key: p.key, label: USE_LABEL[p.key], value: p.value, future: p.future, fill: USE_FILL[p.key] }));
  const drawn = flow.sources.find((p) => p.key === 'fromSavings')?.value ?? 0;
  const added = flow.uses.find((p) => p.key === 'toSavings')?.value ?? 0;
  const income = flow.sources.filter((p) => p.key !== 'fromSavings' && p.key !== 'homeSale').reduce((s, p) => s + p.value, 0);
  const biggestOut = [...uses].filter((u) => u.key !== 'toSavings').sort((a, b) => b.value - a.value)[0];

  const id = (s: string) => `${prefix}${s}`;
  return (
    <>
      <section className="card panel-chart report-section" aria-labelledby={id('report-flow-title')} data-testid={id('report-flow')}>
        <h3 id={id('report-flow-title')}>Where the money comes from and goes, {scopeTitle}</h3>
        <p className="chart-summary" data-role="summary">
          {biggestOut
            ? `${income > 0.5 ? `${formatMoney(income, { compact: true })} comes in as income` : 'No income comes in'}${drawn > 0.5 ? ` and ${formatMoney(drawn, { compact: true })} is drawn from savings` : ''}; ${biggestOut.label.toLowerCase()} take${biggestOut.label.endsWith('s') ? '' : 's'} the most (${formatMoney(biggestOut.value, { compact: true })}).${added > 0.5 ? ` ${formatMoney(added, { compact: true })} is added to savings.` : ''}`
            : 'No money moves in this period.'}{' '}
          Investment growth is not shown here: it stays inside the accounts.
        </p>
        <Sankey title="Money flow" sources={sources} uses={uses} hubLabel="Household cash" scopeLabel={scopeLabel} testId={id('sankey')} />
      </section>

      <section className="card panel-chart report-section" aria-labelledby={id('report-spending-title')} data-testid={id('report-spending')}>
        <h3 id={id('report-spending-title')}>Where the spending goes, {scopeTitle}</h3>
        <p className="chart-summary" data-role="summary">
          {spendingSummary(spending)} Choose a group to see what is inside it.
        </p>
        <Sunburst title="Spending by group and category" root={toSun(spending, year === null ? 'Lifetime spending' : `Spending in ${year}`)} scopeLabel={scopeLabel} testId={id('sunburst')} />
      </section>

      <section className="card panel-chart report-section" aria-labelledby={id('report-cashflow-title')} data-testid={id('report-cashflow')}>
        <h3 id={id('report-cashflow-title')}>Money in and out each year</h3>
        <p className="chart-summary" data-role="summary">
          Income stacks above the line and spending, taxes and savings below it. Choose a year to see its flow above.
          {rule && ' The dashed line is what would come in if savings gave what the 4% rule draws instead of what the plan draws.'}
          {ruleNote}
        </p>
        <DivergingBars title="Money in and out" axisTitle="Per year, today's dollars" years={years} ages={ages} selectedYear={year} onYear={onYear} upLabel="In" downLabel="Out" up={cashIn(report)} down={cashOut(report)} reference={rule ? { label: 'In, on the 4% rule', values: rule.byYear.map((y) => y.cashInToday) } : undefined} testId={id('cashflow-bars')} />
      </section>

      <section className="card panel-chart report-section" aria-labelledby={id('report-networth-title')} data-testid={id('report-networth')}>
        <h3 id={id('report-networth-title')}>What the household owns, by kind</h3>
        <p className="chart-summary" data-role="summary">
          {netWorthSummary(report, run, plan.assumptions.deflator)}
          {rule && ' The dashed line is net worth with savings drawn by the 4% rule instead of the plan, at ordinary returns; the home and debts stay as planned.'}
        </p>
        <StackedArea
          title="Net worth by kind of holding"
          axisTitle="End of year, today's dollars"
          years={years}
          ages={ages}
          markers={markers}
          series={report.netWorth.series.filter((s) => s.key !== 'debts' || s.values.some((v) => v < -0.5)).map((s) => ({ key: s.key, label: TREATMENT_LABEL[s.key], values: s.values, fill: TREATMENT_FILL[s.key] }))}
          total={{ label: 'Net worth', values: report.netWorth.total }}
          selectedYear={year}
          onYear={onYear}
          reference={rule ? { label: 'Net worth, on the 4% rule', values: rule.byYear.map((y) => y.netWorthToday) } : undefined}
          testId={id('networth-area')}
        />
      </section>

      <section className="card panel-chart report-section" aria-labelledby={id('report-taxes-title')} data-testid={id('report-taxes')}>
        <h3 id={id('report-taxes-title')}>Taxes each year</h3>
        <p className="chart-summary" data-role="summary">{taxSummary(report)}</p>
        <StackedBars
          title="Taxes"
          axisTitle="Per year, today's dollars"
          years={years}
          ages={ages}
          series={report.taxes.series.map((s) => ({ key: s.key, label: TAX_LABEL[s.key], values: s.values }))}
          futureTotals={report.table.map((r) => r.future.taxes)}
          testId={id('taxes-bars')}
        />
      </section>

      {report.debts.loans.length > 0 && (
        <section className="card panel-chart report-section" aria-labelledby={id('report-debts-title')} data-testid={id('report-debts')}>
          <h3 id={id('report-debts-title')}>Paying off debts</h3>
          <p className="chart-summary" data-role="summary">{debtSummary(report)}</p>
          <DebtPaydown report={report} ages={ages} selectedYear={year} onYear={onYear} testId={id('debt-paydown')} />
        </section>
      )}

      {report.rmd.startYear !== null && (
        <section className="card panel-chart report-section" aria-labelledby={id('report-rmd-title')} data-testid={id('report-rmd')}>
          <h3 id={id('report-rmd-title')}>Required withdrawals</h3>
          <p className="chart-summary" data-role="summary">
            The law requires withdrawals from pre-tax accounts from {report.rmd.startYear}
            {ageIn(plan, run.projection, report.rmd.startYear) ? `, when ${ageIn(plan, run.projection, report.rmd.startYear)!.label} is ${ageIn(plan, run.projection, report.rmd.startYear)!.age}` : ''}; they count as income in the year they are taken.
          </p>
          <StackedBars title="Required withdrawals" axisTitle="Per year, today's dollars" years={years} ages={ages} series={[{ key: 'rmd', label: 'Required withdrawal', values: report.rmd.values }]} futureTotals={report.rmd.future} testId={id('rmd-bars')} />
        </section>
      )}

      <section className="card report-section" aria-labelledby={id('report-table-title')} data-testid={id('report-table')}>
        <h3 id={id('report-table-title')}>Year by year</h3>
        <YearTable plan={plan} report={report} />
      </section>
    </>
  );
}

function toSun(n: SpendingNode, label: string): SunNode {
  return {
    key: 'root',
    label,
    value: n.value,
    future: n.future,
    fill: 'var(--color-bg)',
    children: (n.children ?? []).map((g) => {
      const token = GROUP_TOKEN[g.key] ?? 'muted';
      return {
        key: g.key,
        label: spendingLabel(g.key, 1),
        value: g.value,
        future: g.future,
        fill: familyStep(token, 0),
        children: (g.children ?? []).map((c, i) => ({ key: `${g.key}/${c.key}`, label: spendingLabel(c.key, 2), value: c.value, future: c.future, fill: familyStep(token, 1 + (i % 3)) })),
      };
    }),
  };
}

function spendingSummary(n: SpendingNode): string {
  const groups = (n.children ?? []).filter((g) => g.value > 0.5).sort((a, b) => b.value - a.value);
  const top = groups[0];
  if (!top || n.value <= 0) return 'No spending in this period.';
  return `${formatMoney(n.value, { compact: true })} in all; ${spendingLabel(top.key, 1).toLowerCase()} is the largest part at ${Math.round((top.value / n.value) * 100)}%.`;
}

function cashIn(r: Report): BarSeries[] {
  const keys = ['work', 'socialInsurance', 'pension', 'annuity', 'rental', 'passive', 'windfall', 'other', 'homeSale', 'fromSavings'] as const;
  return keys
    .map((k) => ({ key: k, label: SOURCE_LABEL[k], fill: SOURCE_FILL[k], values: r.flows.byYear.map((f) => f.sources.find((p) => p.key === k)?.value ?? 0) }))
    .filter((s) => s.values.some((v) => v > 0.5));
}

function cashOut(r: Report): BarSeries[] {
  const keys = ['living', 'housing', 'healthcare', 'travel', 'other', 'debtPayments', 'oneTime', 'homePurchase', 'incomeTax', 'capitalGainsTax', 'otherFederalTax', 'stateTax', 'contributions', 'toSavings'] as const;
  return keys
    .map((k) => ({ key: k, label: USE_LABEL[k], fill: USE_FILL[k], values: r.flows.byYear.map((f) => f.uses.find((p) => p.key === k)?.value ?? 0) }))
    .filter((s) => s.values.some((v) => v > 0.5));
}

function netWorthSummary(r: Report, run: RunResult, deflator: Plan['assumptions']['deflator']): string {
  const t = r.netWorth.total;
  const peak = t.reduce((b, v, i) => (v > (t[b] ?? -Infinity) ? i : b), 0);
  const start = t[0] ?? 0;
  const end = t[t.length - 1] ?? 0;
  const owes = r.netWorth.series.some((s) => s.key === 'debts' && s.values.some((v) => v < -0.5));
  return `Net worth is ${formatMoney(start, { compact: true })} at the end of ${r.years[0]}, peaks at ${formatMoney(t[peak] ?? 0, { compact: true })} in ${r.years[peak]} and ends at ${formatMoney(end, { compact: true })} in ${r.years[r.years.length - 1]}, or ${formatMoney(deflator === 'lived' ? run.summary.estateAfterTax.todayLived : run.summary.estateAfterTax.today, { compact: true })} ${afterHeirsTax(run.summary.heirsTaxRatePct)}. Each band is one kind of holding${owes ? '; debts other than the mortgage sit below the line' : ''}.`;
}

function taxSummary(r: Report): string {
  const t = r.taxes.total;
  const peak = t.reduce((b, v, i) => (v > (t[b] ?? -Infinity) ? i : b), 0);
  if ((t[peak] ?? 0) <= 0.5) return 'The plan pays no tax in any year.';
  return `The highest tax year is ${r.years[peak]} at ${formatMoney(t[peak] ?? 0, { compact: true })}, an effective rate of ${Math.round(r.taxes.effectiveRatePct[peak] ?? 0)}%.`;
}

/**
 * Prints the reports alone. The copy gets its own root at the top of the page, apart from the app's layout: a printed
 * page is narrower than the two-panel breakpoint, so the app switches to its one-panel layout while printing and the
 * reports inside it unmount. The copy is removed once the print dialog closes.
 */
let printing: { done: () => void } | null = null;

export function printReports(props: Omit<SectionsProps, 'onYear' | 'prefix'>): void {
  printing?.done();
  const host = document.createElement('div');
  host.className = 'print-root';
  host.dataset['testid'] = 'reports-print';
  document.body.appendChild(host);
  const root = createRoot(host);
  const html = document.documentElement;
  const done = () => {
    window.removeEventListener('afterprint', done);
    html.classList.remove('print-reports');
    root.unmount();
    host.remove();
    if (printing?.done === done) printing = null;
  };
  printing = { done };
  flushSync(() =>
    root.render(
      <>
        <h2>{props.plan.name}</h2>
        <ReportSections {...props} onYear={() => {}} prefix="print-" />
      </>,
    ),
  );
  html.classList.add('print-reports');
  window.addEventListener('afterprint', done);
  requestAnimationFrame(() => {
    try {
      window.print();
    } catch {
      done();
    }
  });
}
