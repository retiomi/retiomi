// The dashboard panels (D6): net worth to longevity, income vs expenses, expenses by category, residence ribbon,
// healthcare with the pre-65 cliff, milestones. Each chart opens with one sentence that says what it shows
// (docs/design.md 4.15); the time axis is in person 1's ages (4.11).

import type { MonteCarloResult, Plan } from '@planner/engine';
import type { Entry } from '../analytics/provider.js';
import { LineChart } from '../charts/LineChart.js';
import { Ribbon } from '../charts/Ribbon.js';
import { StackedBars } from '../charts/StackedBars.js';
import { formatMoney } from '../format/money.js';
import { ownerLabel } from '../format/plan.js';
import { usePacks } from '../packs/context.js';
import type { RunResult } from '../worker/protocol.js';
import { ageAxis, ageIn, cliffRows, EVENT_KINDS, expensesByGroup, firstShortfallYear, incomeVsExpenses, largestGroup, netWorthSeries, ribbonMonths, type DeflatorName } from './viewmodel.js';

function atAge(plan: Plan, run: RunResult, year: number | null): string {
  const a = ageIn(plan, run.projection, year);
  return a ? `, when ${a.label} is ${a.age}` : '';
}

export function NetWorthPanel({ plan, run, mc, deflator }: { plan: Plan; run: RunResult; mc: Entry<MonteCarloResult>; deflator: DeflatorName }) {
  const s = netWorthSeries(run.projection, deflator);
  const bands = mc.status === 'ready' && mc.value.netWorthBandsByYear.length === s.years.length ? mc.value.netWorthBandsByYear : null;
  const start = run.projection.years[0]?.netWorthStart ?? 0;
  const end = s.today[s.today.length - 1] ?? 0;
  const endYear = s.years[s.years.length - 1] ?? run.summary.longevityYear;
  const peakIdx = s.today.reduce((best, v, i) => (v > (s.today[best] ?? -Infinity) ? i : best), 0);
  const trend = end >= start ? `grows from ${formatMoney(start, { compact: true })} now to ${formatMoney(end, { compact: true })} in ${endYear}` : `goes from ${formatMoney(start, { compact: true })} now to ${formatMoney(end, { compact: true })} in ${endYear}`;
  const peakNote = peakIdx < s.today.length - 1 && peakIdx > 0 ? `, peaking in ${s.years[peakIdx]}${atAge(plan, run, s.years[peakIdx] ?? null)}` : '';
  return (
    <section className="card panel-chart" data-testid="panel-net-worth" aria-labelledby="panel-net-worth-title">
      <h3 id="panel-net-worth-title">Net worth over time</h3>
      <p className="chart-summary" data-role="summary">
        In today&apos;s dollars, net worth {trend}
        {peakNote}.{bands ? ' The shaded range shows where 8 of 10 simulated futures land.' : ''}
      </p>
      <LineChart
        title="Net worth"
        axisTitle="Net worth, today's dollars"
        years={s.years}
        today={s.today}
        future={s.future}
        ages={ageAxis(plan, run.projection)}
        {...(bands ? { band: { low: bands.map((b) => b.p10), high: bands.map((b) => b.p90), label: '8 of 10 simulated futures fall inside it (today\'s dollars).' } } : {})}
        markers={run.projection.milestones.filter((m) => EVENT_KINDS.has(m.kind)).map((m) => ({ year: m.year, label: m.label }))}
      />
    </section>
  );
}

export function IncomeVsExpensesPanel({ plan, run, deflator }: { plan: Plan; run: RunResult; deflator: DeflatorName }) {
  const v = incomeVsExpenses(run.projection, deflator);
  const gap = firstShortfallYear(run.projection);
  return (
    <section className="card panel-chart" data-testid="panel-income-expenses" aria-labelledby="panel-ie-title">
      <h3 id="panel-ie-title">Income and spending each year</h3>
      <p className="chart-summary" data-role="summary">
        {gap === null
          ? 'Income covers spending in every year of the plan.'
          : gap === v.years[0]
            ? 'Spending is more than income from the first year; savings make up the difference.'
            : `Income covers spending until ${gap}${atAge(plan, run, gap)}; from then on savings make up the difference.`}
      </p>
      <StackedBars
        title="Spending with income"
        axisTitle="Per year, today's dollars"
        years={v.years}
        series={[
          { key: 'expenses', label: 'Spending', values: v.expenses },
          ...(v.debtPayments.some((x) => x > 0.5) ? [{ key: 'debts', label: 'Debt payments', values: v.debtPayments }] : []),
        ]}
        futureTotals={v.outFuture}
        overlay={{ label: 'Income', values: v.income, future: v.incomeFuture }}
        ages={ageAxis(plan, run.projection)}
      />
    </section>
  );
}

export function ExpensesPanel({ plan, run, deflator }: { plan: Plan; run: RunResult; deflator: DeflatorName }) {
  const v = expensesByGroup(run.projection, deflator);
  const biggest = largestGroup(v.series);
  const lifetime = deflator === 'lived' ? run.summary.lifetimeSpending.todayLived : run.summary.lifetimeSpending.today;
  return (
    <section className="card panel-chart" data-testid="panel-expenses" aria-labelledby="panel-expenses-title">
      <h3 id="panel-expenses-title">Spending by category</h3>
      <p className="chart-summary" data-role="summary" data-testid="lifetime-spending" data-value={Math.round(lifetime)}>
        Lifetime spending is {formatMoney(lifetime, { compact: true })} ({formatMoney(run.summary.lifetimeSpending.future, { compact: true })} in future dollars)
        {biggest ? `; ${biggest.toLowerCase()} is the largest part` : ''}.
      </p>
      <StackedBars title="Spending by category" axisTitle="Per year, today's dollars" years={v.years} series={v.series} futureTotals={v.futureTotals} ages={ageAxis(plan, run.projection)} />
    </section>
  );
}

export function RibbonPanel({ run }: { run: RunResult }) {
  const { packs } = usePacks();
  const names: Record<string, string> = {};
  for (const [id, p] of Object.entries(packs)) names[id] = p.meta.name;
  const months = ribbonMonths(run.projection);
  const places = [...new Set(months.map((m) => m.locationId))];
  const first = places[0];
  return (
    <section className="card panel-chart" data-testid="panel-ribbon" aria-labelledby="panel-ribbon-title">
      <h3 id="panel-ribbon-title">Where you live, by month</h3>
      {months.length === 0 ? (
        <p className="chart-summary">The monthly calendar is not available for this run.</p>
      ) : (
        <>
          <p className="chart-summary" data-role="summary">
            {places.length === 1 && first ? `${names[first] ?? first}, all year, every year of the plan.` : `${places.length} places over the plan; each row is a year, each cell a month.`}
          </p>
          <Ribbon title="Residence calendar" months={months} names={names} />
        </>
      )}
    </section>
  );
}

export function HealthcarePanel({ plan, run }: { plan: Plan; run: RunResult }) {
  const rows = cliffRows(run.projection);
  const label = (id: string) => ownerLabel(plan, id);
  const surcharges = run.projection.healthcare.filter((h) => h.surcharge > 0);
  const closest = rows.reduce<(typeof rows)[number] | null>((best, r) => (best === null || r.distance < best.distance ? r : best), null);
  return (
    <section className="card" data-testid="panel-healthcare" aria-labelledby="panel-health-title">
      <h3 id="panel-health-title">Healthcare</h3>
      <p className="chart-summary">
        Lifetime healthcare is {formatMoney(run.summary.lifetimeHealthcare.today, { compact: true })} ({formatMoney(run.summary.lifetimeHealthcare.future, { compact: true })} in future dollars).
        {rows.length > 0 &&
          (closest && closest.distance < 0
            ? ` Before 65, income is above the premium-credit limit in some years, so the credit is lost there.`
            : ` Before 65, income stays under the premium-credit limit every year.`)}
      </p>
      {rows.length === 0 ? (
        <p className="muted">No marketplace years before 65 in this plan.</p>
      ) : (
        <>
          <p className="muted small">The distance column is how far income sits below the limit; a minus sign means above it. Each year&apos;s own dollars.</p>
          <div className="table-scroll tall">
            <table className="data" data-testid="cliff-table">
              <caption className="visually-hidden">Premium-credit cliff by year, future dollars of each year</caption>
              <thead>
                <tr>
                  <th scope="col">Year</th>
                  <th scope="col">Person</th>
                  <th scope="col" className="num">
                    Net premium
                  </th>
                  <th scope="col" className="num">
                    Income limit
                  </th>
                  <th scope="col" className="num">
                    Credit starts at
                  </th>
                  <th scope="col" className="num">
                    Projected income
                  </th>
                  <th scope="col" className="num">
                    Distance to the limit
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.year}-${r.personId}`} data-year={r.year}>
                    <td>{r.year}</td>
                    <td>{label(r.personId)}</td>
                    <td className="num">{formatMoney(r.netPremium)}</td>
                    <td className="num">{formatMoney(r.thresholdIncome)}</td>
                    <td className="num" data-role="cliff-floor">
                      {r.floorIncome === undefined ? '' : formatMoney(r.floorIncome)}
                    </td>
                    <td className="num">{formatMoney(r.projectedIncome)}</td>
                    <td className="num" data-role="cliff-distance">
                      {formatMoney(r.distance, { signed: true })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {surcharges.length > 0 && (
        <p className="muted">
          After 65, income-related surcharges apply in {surcharges.length} person-years, {formatMoney(surcharges.reduce((s, h) => s + h.surcharge, 0), { compact: true })} in total (future dollars).
        </p>
      )}
    </section>
  );
}

export function MilestonesPanel({ plan, run }: { plan: Plan; run: RunResult }) {
  return (
    <section className="card" data-testid="panel-milestones" aria-labelledby="panel-milestones-title">
      <h3 id="panel-milestones-title">Milestones</h3>
      <ul className="milestones">
        {run.projection.milestones.map((m, i) => {
          const a = ageIn(plan, run.projection, m.year);
          return (
            <li key={`${m.year}-${i}`}>
              <span className="ms-year">{m.year}</span>
              <span className="ms-age">{a ? `${a.label}, ${a.age}` : ''}</span>
              <span>{m.label}</span>
            </li>
          );
        })}
      </ul>
      {run.projection.warnings.length > 0 && (
        <div className="banner alert">
          <ul>
            {run.projection.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
