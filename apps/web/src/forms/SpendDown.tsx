// Spend down by an age (Decision 83): the household names whose age, the age and what to leave in savings; the
// engine runs the plan with the spend-down policy beside the plan as it stands and returns the extra each year may
// spend, savings over the years, and the policy's checks. This view formats the engine's figures and never says the
// household should spend more. Using the spend-down goes through the same propose + commit path as every other edit.
import { useState } from 'react';
import { DEFAULT_SPEND_DOWN_GUARDRAIL, type Plan, type SpendDownExploration, type SpendingPolicy } from '@planner/engine';
import { useAnalytics } from '../analytics/provider.js';
import { birthAgeAxis, type AgeAxis } from '../charts/axis.js';
import { MultiLine } from '../charts/MultiLine.js';
import { formatMoney, formatMoneyInput, parseMoneyInput } from '../format/money.js';
import { personLabel } from '../format/plan.js';
import { useStore } from '../state/hooks.js';

/** Market paths for the chance savings last, as the claiming and strategy views use. */
export const SPEND_DOWN_PATHS = 300;

const money = (v: number) => formatMoney(v, { compact: true });
const signed = (v: number) => formatMoney(v, { compact: true, signed: true });

type Target = Extract<SpendingPolicy, { kind: 'target' }>;

export function SpendDown({ plan }: { plan: Plan }) {
  const store = useStore();
  const { client, startYear } = useAnalytics();
  const people = plan.household.people;
  const current = (plan.strategy?.spending ?? []).map((ph) => ph.policy).find((p): p is Target => p.kind === 'target');
  const [personId, setPersonId] = useState(current?.personId ?? people[0]?.id ?? '');
  const [age, setAge] = useState(String(current?.age ?? Math.min(85, people[0]?.longevityAge ?? 85)));
  const [floor, setFloor] = useState(formatMoneyInput(String(current?.floorToday ?? 0)));
  // Decision 85: on by default when the plan already answers the markets with guardrails, so using it keeps them.
  const [guarded, setGuarded] = useState(current ? !!current.guardrail : (plan.strategy?.spending ?? []).some((ph) => ph.policy.kind === 'guardrails'));
  const [x, setX] = useState<SpendDownExploration | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    const a = Number(age);
    const f = parseMoneyInput(floor);
    if (!Number.isInteger(a) || a < 50 || a > 110) return setError('Enter a whole age from 50 to 110');
    if (f === undefined || Number.isNaN(f) || f < 0) return setError('Enter what to leave in savings, $0 or more');
    setBusy(true);
    setError(null);
    try {
      const r = await client.exploreSpendDown(plan, plan.assumptions.forecastMode, startYear, { personId, age: a, floorToday: f, ...(guarded ? { guardrail: current?.guardrail ?? { ...DEFAULT_SPEND_DOWN_GUARDRAIL } } : {}) }, SPEND_DOWN_PATHS, plan.assumptions.monteCarloSeed);
      setX(r.result);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const who = (id: string) => {
    const i = people.findIndex((p) => p.id === id);
    return i >= 0 ? personLabel(people[i]!, i) : 'someone';
  };

  const use = () => {
    if (!x) return;
    const title = `Strategy: spend down to ${money(x.target.floorToday)} by ${who(x.target.personId)}'s age ${x.target.age}${x.target.guardrail ? ', with guardrails' : ''}`;
    const id = store.propose({ planId: plan.id, title, changes: [{ path: 'strategy', label: 'strategy', old: plan.strategy, new: x.strategy }], source: { kind: 'form' }, impact: 'high' });
    store.commit(id);
    setX(undefined);
  };

  const inUse = !!current && !!x && current.personId === x.target.personId && current.age === x.target.age && current.floorToday === x.target.floorToday && !!current.guardrail === !!x.target.guardrail;
  const g = x?.target.guardrail;
  const ages: AgeAxis | undefined = x ? birthAgeAxis(people, x.target.personId, x.years, (p) => who(p.id)) : undefined;

  return (
    <section className="card" data-testid="spend-down" aria-labelledby="spend-down-title">
      <h3 id="spend-down-title">Spend down by an age</h3>
      <p className="muted">
        Raises optional spending each year so savings come down to what you choose to leave by an age, the extra level in today&apos;s dollars. Each January it looks again at what savings hold, so a bad market year lowers what follows. It never spends below the budget unless you add guardrails, and after that age the budget runs as written.
      </p>
      <div className="form field-stack">
        {people.length > 1 && (
          <div className="field w-select">
            <label htmlFor="sd-person">Whose age</label>
            <span className="control select">
              <select id="sd-person" value={personId} onChange={(e) => setPersonId(e.target.value)}>
                {people.map((p, i) => (
                  <option key={p.id} value={p.id}>
                    {personLabel(p, i)}
                  </option>
                ))}
              </select>
            </span>
          </div>
        )}
        <div className="field-pair">
          <div className="field w-short">
            <label htmlFor="sd-age">By age</label>
            <span className="control year">
              <input id="sd-age" type="text" inputMode="numeric" maxLength={3} autoComplete="off" value={age} onChange={(e) => setAge(e.target.value)} />
            </span>
          </div>
          <div className="field w-money">
            <label htmlFor="sd-floor">Leave in savings, today&apos;s dollars</label>
            <span className="control money" data-control="money">
              <span className="prefix" aria-hidden="true">
                $
              </span>
              <input id="sd-floor" type="text" inputMode="decimal" autoComplete="off" value={floor} onChange={(e) => setFloor(formatMoneyInput(e.target.value))} />
            </span>
          </div>
        </div>
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={guarded} onChange={(e) => setGuarded(e.target.checked)} data-field="spend-down-guardrail" />
            With guardrails: when savings fall more than {(current?.guardrail ?? DEFAULT_SPEND_DOWN_GUARDRAIL).triggerPct}% short of what the budget and the floor need, cut optional spending {(current?.guardrail ?? DEFAULT_SPEND_DOWN_GUARDRAIL).cutPct}% a year, never below {100 - (current?.guardrail ?? DEFAULT_SPEND_DOWN_GUARDRAIL).maxCutPct}% of the budget
          </label>
        </div>
      </div>
      <button type="button" className="btn secondary" onClick={() => void run()} disabled={busy || !personId} data-action="explore-spend-down">
        {busy ? 'Running the spend-down…' : x ? 'Run again' : 'Run the spend-down'}
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {x && (
        <div data-testid="spend-down-results">
          <p data-role="lead">
            {x.firstExtraToday > 0
              ? `${money(x.firstExtraToday)} a year more to spend from ${x.startYear}, in today's dollars, leaves savings of ${money(x.spendDown.savingsAtTargetToday)} at the end of ${x.targetYear}, when ${who(x.target.personId)} is ${x.target.age}.`
              : `Nothing extra to spend: the budget as written leaves savings of ${money(x.plan.savingsAtTargetToday)} at the end of ${x.targetYear}, ${x.plan.savingsAtTargetToday < x.target.floorToday ? 'below' : 'at'} what you chose to leave.`}
          </p>
          <MultiLine
            title={`Savings, spending down by ${who(x.target.personId)}'s age ${x.target.age}`}
            axisTitle="Savings at the end of each year, today's dollars"
            years={x.years}
            series={[
              { key: 'plan', label: 'Budget as written', values: x.plan.savingsToday, stroke: 'var(--color-muted)', reference: true },
              { key: 'spend-down', label: 'Spending down', values: x.spendDown.savingsToday, stroke: 'var(--color-chart-1)' },
            ]}
            shade={{ years: [x.targetYear], label: `${who(x.target.personId)} is ${x.target.age}` }}
            ages={ages}
            testId="spend-down-chart"
          />
          <dl className="strategy-figures" data-testid="spend-down-figures">
            <dt>Lifetime spending</dt>
            <dd data-field="spending">{signed(x.lifetimeSpendingVsPlanToday)} against the budget as written</dd>
            <dt>Net worth at the end</dt>
            <dd data-field="net-worth">
              {money(x.spendDown.netWorthEndToday)}, {signed(x.netWorthEndVsPlanToday)} against the budget as written
            </dd>
            <dt>Savings</dt>
            <dd data-field="depletion">{x.spendDown.depletionYear === null ? 'last the whole plan' : `run out in ${x.spendDown.depletionYear}`}</dd>
            <dt>Chance savings last</dt>
            <dd data-field="chance">
              {Math.round(x.spendDown.successRatePct)}% of {x.paths} simulated futures, against {Math.round(x.plan.successRatePct)}% with the budget as written
            </dd>
          </dl>
          <ul className="strategy-checks" data-testid="spend-down-checks">
            {x.checks.map((c, i) => (
              <li key={i} data-passed={c.passed ? 'yes' : 'no'}>
                <span aria-hidden="true">{c.passed ? '✓' : '✗'}</span> {c.check}
                {!c.passed && c.detail ? <span className="muted">: {c.detail}</span> : null}
                <span className="visually-hidden">{c.passed ? ' (holds)' : ' (fails)'}</span>
              </li>
            ))}
          </ul>
          {inUse ? (
            <p className="muted" data-role="in-use">
              This spend-down is in the plan.
            </p>
          ) : (
            x.firstExtraToday > 0 && (
              <button type="button" className="btn secondary" onClick={use} data-action="use-spend-down">
                Use this spend-down
              </button>
            )
          )}
          <p className="muted small">
            The extra goes to the optional budget lines in proportion.
            {g ? ` With guardrails, a short January cuts them ${g.cutPct}% and a recovered one steps back up by the same before any extra is spent.` : ''} Using it replaces the plan&apos;s spending strategy{plan.strategy?.spending?.length ? ' (guardrails or an earlier spend-down)' : ''}; withdrawals stay as they are.
          </p>
        </div>
      )}
    </section>
  );
}
