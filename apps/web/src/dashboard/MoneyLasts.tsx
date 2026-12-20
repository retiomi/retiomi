// "Does the money last" (issue 195): the evidence under the verdict. Placed right after the headline numbers on the
// Summary, open without a click: net worth by year above income and spending by year on one year axis, one sentence
// read from the figures, and a readout per year. Payoff years come from the engine's own report (buildReport).
import { useMemo } from 'react';
import { buildReport, type MonteCarloResult, type Plan } from '@planner/engine';
import type { Entry } from '../analytics/provider.js';
import { MoneyLastsChart } from '../charts/MoneyLastsChart.js';
import type { RunResult } from '../worker/protocol.js';
import { ageAxis, moneyLastsSummary, moneyLastsView, type DeflatorName } from './viewmodel.js';
import { currentYearMonth } from '../state/coverage.js';
import { verdictReadiness } from '../state/verdict.js';

export function MoneyLastsPanel({ plan, run, mc }: { plan: Plan; run: RunResult; mc: Entry<MonteCarloResult> }) {
  const deflator: DeflatorName = plan.assumptions.deflator;
  const loans = useMemo(() => buildReport(plan, run.projection, deflator).debts.loans, [plan, run.projection, deflator]);
  // a plan that cannot be judged yet (issue 206) keeps its charts, which help find the gap, but no verdict sentence and no
  // simulated range
  const readiness = useMemo(() => verdictReadiness(plan, run.projection, currentYearMonth()), [plan, run.projection]);
  const bands = readiness.ready && mc.status === 'ready' ? mc.value.netWorthBandsByYear : null;
  const view = useMemo(
    () => moneyLastsView(plan, run.projection, deflator, loans, bands ? { low: bands.map((b) => b.p10), high: bands.map((b) => b.p90) } : null),
    [plan, run.projection, deflator, loans, bands],
  );
  if (view.years.length === 0) return null;
  return (
    <section className="card panel-chart money-lasts" data-testid="panel-money-lasts" aria-labelledby="panel-money-lasts-title">
      <h3 id="panel-money-lasts-title">Does the money last</h3>
      <p className="chart-summary" data-role="summary">
        {readiness.ready ? moneyLastsSummary(view) : `Can't tell yet: the plan still needs ${readiness.missing.map((m) => m.label.toLowerCase()).join(', ')}.`} Point at a year, or tab to the chart and use the arrow keys, to read its figures.
      </p>
      <MoneyLastsChart view={view} ages={ageAxis(plan, run.projection)} />
    </section>
  );
}
