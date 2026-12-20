// Market downturns (Decision 80): the plan run through a few named bad sequences of market years, each beside the plan
// as projected, and with guardrails on optional spending when the plan does not already use them. Every figure is the
// engine's (exploreDownturns); this view formats them and never calls a scenario likely or a response right. Using
// guardrails goes through the same propose + commit path as every other edit.
import { useState } from 'react';
import { withGuardrails, type DownturnExploration, type DownturnRun, type DownturnScenario, type Plan } from '@planner/engine';
import { useAnalytics } from '../analytics/provider.js';
import { birthAgeAxis, type AgeAxis } from '../charts/axis.js';
import { MultiLine, type LineSeries } from '../charts/MultiLine.js';
import { formatMoney, formatPct } from '../format/money.js';
import { useStore } from '../state/hooks.js';

const money = (v: number) => formatMoney(v, { compact: true });
const signed = (v: number) => formatMoney(v, { compact: true, signed: true });

function lasts(r: DownturnRun): string {
  return r.depletionYear === null ? 'Savings last the whole plan' : `Savings run out in ${r.depletionYear}`;
}

function spanWords(years: number[]): string {
  if (years.length === 1) return String(years[0]);
  return `${years[0]} to ${years[years.length - 1]}`;
}

export function Downturns({ plan }: { plan: Plan }) {
  const store = useStore();
  const { client, startYear } = useAnalytics();
  const [x, setX] = useState<DownturnExploration | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await client.exploreDownturns(plan, plan.assumptions.forecastMode, startYear);
      setX(r.result);
      setPick((p) => (r.result?.scenarios.some((s) => s.id === p) ? p : (r.result?.scenarios[0]?.id ?? null)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const useGuardrails = () => {
    const id = store.propose({ planId: plan.id, title: 'Strategy: guardrails on optional spending from retirement', changes: [{ path: 'strategy', label: 'strategy', old: plan.strategy, new: withGuardrails(plan).strategy }], source: { kind: 'form' }, impact: 'high' });
    store.commit(id);
    setX(undefined);
  };

  const scenario = x?.scenarios.find((s) => s.id === pick) ?? x?.scenarios[0];
  const people = plan.household.people;
  const ages: AgeAxis | undefined = x && people[0] ? birthAgeAxis(people, people[0].id, x.years, (p) => p.label) : undefined;

  return (
    <section className="card" data-testid="downturns" aria-labelledby="downturns-title">
      <h3 id="downturns-title">If markets fall</h3>
      <p className="muted">
        Runs the plan through a few bad stretches of market years, set beside the plan as projected. Every other year earns the plan&apos;s ordinary return. These are tests, not forecasts: nobody knows when a fall comes.
      </p>
      <button type="button" className="btn secondary" onClick={() => void run()} disabled={busy} data-action="explore-downturns">
        {busy ? 'Running the downturns…' : x ? 'Run again' : 'Run market downturns'}
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {x === null && <p className="muted" data-role="none">The plan has no retirement year inside its horizon to test.</p>}
      {x && scenario && (
        <div data-testid="downturn-results">
          <fieldset className="downturn-pick" aria-label="Downturn">
            {x.scenarios.map((s) => (
              <label key={s.id} data-scenario={s.id}>
                <input type="radio" name="downturn" checked={s.id === scenario.id} onChange={() => setPick(s.id)} />
                <span>
                  <strong>{s.label}</strong>
                  <span className="muted small">
                    {' '}
                    {s.plan.depletionYear === null ? `${money(Math.abs(s.plan.netWorthEndVsPlanToday))} ${s.plan.netWorthEndVsPlanToday < 0 ? 'less' : 'more'} at the end` : `savings run out in ${s.plan.depletionYear}`}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          <Scenario x={x} s={scenario} ages={ages} />
          {!x.usesGuardrails && (
            <button type="button" className="btn secondary" onClick={useGuardrails} data-action="use-guardrails">
              Use guardrails from retirement
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function Scenario({ x, s, ages }: { x: DownturnExploration; s: DownturnScenario; ages: AgeAxis | undefined }) {
  const series: LineSeries[] = [
    { key: 'plan', label: 'Plan as projected', values: x.plan.savingsToday, stroke: 'var(--color-muted)', reference: true },
    { key: 'downturn', label: 'With the downturn', values: s.plan.savingsToday, stroke: 'var(--color-chart-1)' },
    ...(s.guardrails ? [{ key: 'guardrails', label: 'With guardrails', values: s.guardrails.savingsToday, stroke: 'var(--color-chart-3)' }] : []),
  ];
  const moved = s.returns.filter((r) => Math.abs(r.worstPct - r.meanPct) >= 1);
  const g = s.guardrails;
  return (
    <div className="downturn-detail" data-testid="downturn-detail" data-scenario={s.id}>
      <p>
        {s.summary} Bad years: {spanWords(s.shockYears)}.
      </p>
      {moved.length > 0 && (
        <ul className="downturn-returns" data-testid="downturn-returns">
          {moved.map((r) => (
            <li key={r.key}>
              {r.accounts.join(', ')}: {formatPct(r.worstPct)} in the worst of those years, against {formatPct(r.meanPct)} in an ordinary year
            </li>
          ))}
        </ul>
      )}
      <MultiLine
        title={`Savings through ${s.label.toLowerCase()}`}
        axisTitle="Savings at the end of each year, today's dollars"
        years={x.years}
        series={series}
        shade={{ years: s.shockYears, label: 'Bad market years' }}
        ages={ages}
        testId="downturn-chart"
      />
      <dl className="strategy-figures" data-testid="downturn-figures">
        <dt>The plan as set</dt>
        <dd data-field="plan">
          {lasts(s.plan)}. Net worth at the end {money(s.plan.netWorthEndToday)}, {signed(s.plan.netWorthEndVsPlanToday)} against the plan as projected.
        </dd>
        {g && (
          <>
            <dt>With guardrails</dt>
            <dd data-field="guardrails">
              {lasts(g)}. Optional spending {g.yearsCut > 0 ? `cut in ${g.yearsCut} ${g.yearsCut === 1 ? 'year' : 'years'}, to ${Math.round(g.lowestOptionalPct)}% at the lowest` : 'never cut'}; lifetime spending {signed(g.spendingVsPlanToday)} and net worth at the end {signed(g.netWorthEndVsPlanToday)} against the plan as projected.
            </dd>
          </>
        )}
        {g && x.guardrailsPlan && (
          <>
            <dt>Guardrails, no downturn</dt>
            <dd data-field="guardrails-alone">
              {x.guardrailsPlan.yearsCut > 0 ? `Cut in ${x.guardrailsPlan.yearsCut} ${x.guardrailsPlan.yearsCut === 1 ? 'year' : 'years'} even with ordinary markets` : 'Never cut with ordinary markets'}; lifetime spending {signed(x.guardrailsPlan.spendingVsPlanToday)}.
            </dd>
          </>
        )}
        {x.usesGuardrails && (
          <>
            <dt>Guardrails</dt>
            <dd>Already in the plan, so the downturn line includes them.</dd>
          </>
        )}
      </dl>
      <p className="muted small">
        Guardrails cut optional spending 10% after a year that draws savings down faster than at the start of retirement, and raise it 10% after one that draws them down slower, within 30% below and 20% above the budget.
      </p>
    </div>
  );
}
