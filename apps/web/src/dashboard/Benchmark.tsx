// "Compared with the 4% rule" (Decision 77, issue 4): the rule as a benchmark beside the plan, never a recommendation
// and never a change to the plan. Every figure is the engine's (fourPercentBenchmark); this panel formats them. The
// plan's own chance stays the headline; the rule's is labelled as the benchmark.
import type { FourPercentBenchmark, MonteCarloResult, Plan } from '@planner/engine';
import { useBenchmark, type Entry } from '../analytics/provider.js';
import { StackedBars } from '../charts/StackedBars.js';
import { formatMoney, formatPct } from '../format/money.js';
import type { RunResult } from '../worker/protocol.js';
import { ageAxis } from './viewmodel.js';

export function BenchmarkPanel({ plan, run, mc }: { plan: Plan; run: RunResult; mc: Entry<MonteCarloResult> }) {
  const entry = useBenchmark(plan, plan.assumptions.forecastMode, mc);
  const b = entry.status === 'ready' ? entry.value : null;
  return (
    <section className="card panel-chart" data-testid="panel-benchmark" aria-labelledby="panel-benchmark-title">
      <h3 id="panel-benchmark-title">Compared with the 4% rule</h3>
      {entry.status === 'loading' && <p className="muted">Setting the rule beside the plan once the simulated futures are in.</p>}
      {entry.status === 'error' && (
        <p className="error" role="alert">
          The benchmark cannot be worked out: {entry.error}
        </p>
      )}
      {entry.status === 'ready' && !b && <p className="muted" data-role="none">The plan has no savings at retirement to set the rule against.</p>}
      {b && <Body plan={plan} run={run} b={b} />}
    </section>
  );
}

function Body({ plan, run, b }: { plan: Plan; run: RunResult; b: FourPercentBenchmark }) {
  const four = b.rates[0]!;
  const low = b.rates[1];
  const money = (v: number) => formatMoney(v, { compact: true });
  const all = ageAxis(plan, run.projection);
  const from = run.projection.years.findIndex((y) => y.year === b.retirementYear);
  const ages = all && from >= 0 ? { label: all.label, ages: all.ages.slice(from), ...(all.others ? { others: all.others.map((o) => ({ label: o.label, ages: o.ages.slice(from) })) } : {}) } : undefined;
  return (
    <>
      <p className="muted">
        A common rule of thumb, set beside your plan the way a fund is set beside an index. It does not change your plan and is not advice: your plan runs as you set it.
      </p>
      <dl className="benchmark-figures" data-testid="benchmark-figures">
        <dt>Rule&apos;s savings target</dt>
        <dd data-field="fire-number" data-value={Math.round(b.fireNumberToday)}>
          {money(b.fireNumberToday)}: 25 times {money(b.firstYearSpendingToday)} of spending in {b.retirementYear}
        </dd>
        <dt>Your savings then</dt>
        <dd data-field="savings">
          {money(b.savingsAtRetirementToday)}, {b.gapToday >= 0 ? `${money(b.gapToday)} past the target` : `${money(-b.gapToday)} short of it`}
        </dd>
        <dt>Chance savings last</dt>
        <dd data-field="chance">
          Your plan {formatPct(b.planSuccessRatePct, 0)}. The 4% rule {formatPct(four.successRatePct, 0)}
          {low ? `, at ${low.ratePct}% ${formatPct(low.successRatePct, 0)}` : ''}, on the same {b.paths.toLocaleString('en-US')} simulated futures.
        </dd>
      </dl>
      {b.caveat && (
        <p className="benchmark-caveat" data-role="caveat">
          {b.caveat}
        </p>
      )}
      <StackedBars
        title="What your plan draws from savings, with the 4% rule"
        axisTitle="Drawn from savings per year, today's dollars"
        years={b.byYear.map((y) => y.year)}
        series={[{ key: 'plan', label: 'Your plan', values: b.byYear.map((y) => y.planToday) }]}
        futureTotals={b.byYear.map((y) => y.planFuture)}
        overlay={{ label: `4% rule (${money(four.withdrawalToday)})`, values: b.byYear.map((y) => y.ruleToday), future: b.byYear.map((y) => y.ruleFuture) }}
        ages={ages}
        testId="benchmark-chart"
      />
      <p className="muted small">
        The rule draws 4% of savings in the first retirement year and that amount raised with inflation every year after, whatever the markets do (Bengen, 1994: it lasted every 30-year retirement in US market history from 1926 with about half in stocks). Here it starts from your plan&apos;s savings at retirement, in your plan&apos;s mix of accounts.
      </p>
    </>
  );
}
