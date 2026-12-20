// Savings at the end of each year, stacked by tax treatment, today's dollars: the planner's "how much will we have"
// chart. The summary line names the figure at the first retirement and at the end of the plan.
import type { Plan } from '@planner/engine';
import { StackedBars } from '../charts/StackedBars.js';
import { ageAxis, savingsSeries, type DeflatorName } from '../dashboard/viewmodel.js';
import { formatMoney } from '../format/money.js';
import type { RunResult } from '../worker/protocol.js';

export function ProjectionBars({
  plan,
  run,
  height = 260,
  compact = false,
}: {
  plan: Plan;
  run: RunResult;
  height?: number;
  compact?: boolean;
}) {
  const deflator = plan.assumptions.deflator as DeflatorName;
  const s = savingsSeries(plan, run.projection, deflator);
  const retireYear = Math.min(...plan.household.people.map((p) => p.retirement.year));
  const at = (year: number) => {
    const i = s.years.indexOf(year);
    return i >= 0 ? s.todayTotals[i] : undefined;
  };
  const atRetire = at(retireYear);
  const lastYear = s.years[s.years.length - 1];
  const atEnd = s.todayTotals[s.todayTotals.length - 1];
  return (
    <section
      className={`card panel-chart projection-bars${compact ? ' compact' : ''}`}
      data-testid="projection-bars"
      aria-labelledby="projection-bars-title"
    >
      <h3 id="projection-bars-title">Savings each year</h3>
      <p className="chart-summary" data-role="summary">
        {atRetire !== undefined
          ? `${formatMoney(atRetire, { compact: true })} when work stops in ${retireYear}`
          : 'Savings by year'}
        {atEnd !== undefined && lastYear !== undefined
          ? `, ${formatMoney(atEnd, { compact: true })} in ${lastYear}`
          : ''}
        . Today&apos;s dollars.
      </p>
      <StackedBars
        title="Savings"
        axisTitle="Savings, today's dollars"
        years={s.years}
        series={s.series}
        futureTotals={s.futureTotals}
        tableColumns={s.flows}
        ages={ageAxis(plan, run.projection)}
        height={height}
        testId="projection-bars-chart"
      />
    </section>
  );
}
