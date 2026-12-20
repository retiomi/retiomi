// "With guardrails" (Decision 106, issue 167): the plan as set beside its counterpart (the same plan with guardrails
// added, or with its guardrails taken off) on the same simulated futures. A report, never advice and never a change to
// the plan: every figure is the engine's (exploreGuardrails); this panel formats them and says which plan is which.
// Using guardrails puts a card and changes nothing until the card is accepted.
import { withGuardrails, type GuardrailCounterpart, type GuardrailExploration, type GuardrailFigures, type Plan } from '@planner/engine';
import { useGuardrails } from '../analytics/provider.js';
import type { AgeAxis } from '../charts/axis.js';
import { LineChart } from '../charts/LineChart.js';
import { formatMoney, formatPct } from '../format/money.js';
import { useId } from 'react';
import { useStore } from '../state/hooks.js';
import type { RunResult } from '../worker/protocol.js';
import { ageAxis } from './viewmodel.js';

const money = (v: number) => formatMoney(v, { compact: true });

/** The counterpart in words: its short name, and what it is. */
export const COUNTERPART: Record<GuardrailCounterpart, { label: string; is: string; guarded: 'plan' | 'other' }> = {
  guardrailsAdded: {
    label: 'With guardrails',
    is: 'The same plan with guardrails on optional spending from retirement: optional spending is cut by a step after a year that draws savings down fast, and raised again after a year that does not.',
    guarded: 'other',
  },
  spendDownGuardrailAdded: {
    label: 'With a guardrail',
    is: 'The same plan with a guardrail on its spend-down: optional spending is cut by a step in a year savings fall short of what the spend-down needs, and stepped back up once they do not.',
    guarded: 'other',
  },
  guardrailsRemoved: {
    label: 'Without guardrails',
    is: 'The same plan with its guardrails taken off: optional spending is never cut, whatever the markets do.',
    guarded: 'plan',
  },
  spendDownGuardrailRemoved: {
    label: 'Without the guardrail',
    is: 'The same plan with the guardrail taken off its spend-down: the spend-down stays, and optional spending is never cut.',
    guarded: 'plan',
  },
};

export const WORKING = 'Working out the plan with and without guardrails on the simulated futures.';
export const NOTHING_TO_ACT_ON = 'Every budget line is marked essential, so guardrails have nothing to act on. Mark a line as optional to see what they would do.';
export const NO_RETIREMENT_YEARS = 'Nobody retires inside the plan, so there are no retirement years to report on.';
export const NO_CUT = 'no simulated future has a cut to optional spending';

export function GuardrailsPanel({ plan, run }: { plan: Plan; run: RunResult }) {
  const entry = useGuardrails(plan, plan.assumptions.forecastMode);
  const x = entry.status === 'ready' ? entry.value : null;
  // the section can be open in two places at once, so each instance labels itself
  const titleId = useId();
  return (
    <section className="card panel-chart" data-testid="panel-guardrails" aria-labelledby={titleId}>
      <h3 id={titleId}>With guardrails</h3>
      {entry.status === 'loading' && (
        <p className="muted" data-role="working">
          {WORKING}
        </p>
      )}
      {entry.status === 'error' && (
        <p className="error" role="alert">
          The guardrails report cannot be worked out: {entry.error}
        </p>
      )}
      {x?.reason === 'noOptionalSpending' && (
        <p className="muted" data-role="none">
          {NOTHING_TO_ACT_ON}
        </p>
      )}
      {x && x.counterpart && x.chances && <Body plan={plan} run={run} x={x} kind={x.counterpart} chances={x.chances} />}
    </section>
  );
}

function Body({ plan, run, x, kind, chances }: { plan: Plan; run: RunResult; x: GuardrailExploration; kind: GuardrailCounterpart; chances: { planPct: number; counterpartPct: number } }) {
  const store = useStore();
  const c = COUNTERPART[kind];
  const use = () => {
    // propose only: the card waits in the queue and the plan is unchanged until it is accepted (criterion 67)
    store.propose({ planId: plan.id, title: kind === 'spendDownGuardrailAdded' ? 'Strategy: a guardrail on the spend-down' : 'Strategy: guardrails on optional spending from retirement', changes: [{ path: 'strategy', label: 'strategy', old: plan.strategy, new: withGuardrails(plan).strategy }], source: { kind: 'form' }, impact: 'high' });
  };
  return (
    <>
      <p className="muted">
        Your plan as you set it, beside the same plan {c.guarded === 'other' ? 'with guardrails' : 'without them'}, on the same simulated futures. It does not change your plan and is not advice: your plan runs as you set it.
      </p>
      <p data-role="counterpart" data-kind={kind}>
        <strong>{c.label}.</strong> {c.is}
        {kind === 'guardrailsRemoved' && (plan.strategy?.spending ?? []).some((p) => p.policy.kind === 'target') && ' Its spend-down stays.'}
      </p>
      <dl className="benchmark-figures" data-testid="guardrails-figures">
        <dt>Chance savings last</dt>
        <dd data-field="chance" data-plan={chances.planPct} data-counterpart={chances.counterpartPct}>
          Your plan {formatPct(chances.planPct, 0)}. {c.label} {formatPct(chances.counterpartPct, 0)}, on the same {x.paths.toLocaleString('en-US')} simulated futures.
        </dd>
        {x.plan && x.other && x.lifetimeDifferenceToday !== null && (
          <>
            <dt>Cuts</dt>
            <dd data-field="cuts">{cutsWords(c.guarded === 'plan' ? 'In your plan' : c.label, c.guarded === 'plan' ? x.plan : x.other)}</dd>
            <dt>Spending over retirement</dt>
            <dd data-field="lifetime" data-difference={Math.round(x.lifetimeDifferenceToday)}>
              {lifetimeWords(c.label, x.plan.lifetimeSpendingToday, x.other.lifetimeSpendingToday, x.lifetimeDifferenceToday, x.retirementYear, x.endYear)}
            </dd>
          </>
        )}
      </dl>
      {x.reason === 'noRetirementYears' && (
        <p className="muted" data-role="no-retirement-years">
          {NO_RETIREMENT_YEARS}
        </p>
      )}
      {x.plan && x.other && <Charts plan={plan} run={run} x={x} mine={x.plan} theirs={x.other} label={c.label} />}
      {c.guarded === 'other' && (
        <button type="button" className="btn secondary" onClick={use} data-action="use-guardrails">
          Use guardrails from retirement
        </button>
      )}
    </>
  );
}

function cutsWords(who: string, f: GuardrailFigures): string {
  if (f.medianYearsCut === null || f.medianFirstCutYear === null || f.medianLowestPct === null || f.lowestPct === null) return `${who}, ${NO_CUT}.`;
  const years = f.medianYearsCut === 1 ? '1 year' : `${f.medianYearsCut} years`;
  const share = Math.round(f.cutSharePct) === 0 ? 'fewer than 1' : String(Math.round(f.cutSharePct));
  return `${who}, ${share} in 100 simulated futures see at least one year of optional spending below the budget. In those futures the cuts typically last ${years} in all, typically start in ${f.medianFirstCutYear}, and take optional spending typically as low as ${formatPct(f.medianLowestPct, 0)} of the budget, ${formatPct(f.lowestPct, 0)} at the lowest.`;
}

function lifetimeWords(label: string, mine: number, theirs: number, difference: number, from: number, to: number): string {
  const gap = Math.abs(difference) < 0.5 ? 'the same' : `${money(Math.abs(difference))} ${difference < 0 ? 'less' : 'more'}`;
  return `Your plan ${money(mine)} from ${from} to ${to} in the middle simulated future, in today's dollars. ${label} ${money(theirs)}: ${gap}, the difference between the two middle figures.`;
}

function Charts({ plan, run, x, mine, theirs, label }: { plan: Plan; run: RunResult; x: GuardrailExploration; mine: GuardrailFigures; theirs: GuardrailFigures; label: string }) {
  const all = ageAxis(plan, run.projection);
  const from = run.projection.years.findIndex((y) => y.year === x.retirementYear);
  const ages: AgeAxis | undefined = all && from >= 0 ? { label: all.label, ages: all.ages.slice(from), ...(all.others ? { others: all.others.map((o) => ({ label: o.label, ages: o.ages.slice(from) })) } : {}) } : undefined;
  const values = [...mine.spendingByYear, ...theirs.spendingByYear].flatMap((y) => [y.p10, y.p90]);
  const domain: [number, number] = [Math.min(...values), Math.max(...values)];
  const chart = (title: string, f: GuardrailFigures, testId: string) => (
    <LineChart
      title={title}
      axisTitle={`${title}, today's dollars`}
      years={f.spendingByYear.map((y) => y.year)}
      today={f.spendingByYear.map((y) => y.p50)}
      todayLabel="The middle future"
      band={{ low: f.spendingByYear.map((y) => y.p10), high: f.spendingByYear.map((y) => y.p90), label: '8 of 10 simulated futures', lowLabel: "Low end of the range (10th percentile, today's dollars)", highLabel: "High end of the range (90th percentile, today's dollars)" }}
      domain={domain}
      ages={ages}
      height={240}
      testId={testId}
    />
  );
  return (
    <div className="guardrails-charts" data-testid="guardrails-charts">
      {chart('Yearly spending, your plan', mine, 'guardrails-chart-plan')}
      {chart(`Yearly spending, ${label.toLowerCase()}`, theirs, 'guardrails-chart-other')}
    </div>
  );
}
