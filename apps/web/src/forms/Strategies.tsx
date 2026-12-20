// Strategies (Decisions 67 to 69): which policy runs in the withdrawal and spending slots, each preset compared by
// the engine on the same market paths with its checks named in plain words, and one button to use a preset. The
// figures and the checks are the engine's; this view formats them and never ranks or recommends a preset. Choosing
// one goes through the same propose + commit path as every other edit.
import { useState } from 'react';
import { policyLabel, type Plan, type PhaseStart, type StrategyComparison, type StrategyPhase, type Strategy } from '@planner/engine';
import { useAnalytics } from '../analytics/provider.js';
import { formatMoney } from '../format/money.js';
import { personLabel } from '../format/plan.js';
import { useStore } from '../state/hooks.js';
import { StrategyPhases } from './StrategyPhases.js';

/** Market paths per preset: enough to read a pass mark, few enough to compare five presets in a few seconds. */
export const STRATEGY_PATHS = 300;

function startWords(start: PhaseStart, plan: Plan): string {
  const who = (id: string) => {
    const i = plan.household.people.findIndex((p) => p.id === id);
    return i >= 0 ? personLabel(plan.household.people[i]!, i) : 'someone no longer in the plan';
  };
  switch (start.kind) {
    case 'start':
      return 'from the start';
    case 'date':
      return `from ${start.at.year}`;
    case 'age':
      return `from ${who(start.personId)}'s age ${start.age}`;
    case 'retirement':
      return `from ${who(start.personId)}'s retirement`;
  }
}

function slotWords<P extends Parameters<typeof policyLabel>[0]>(phases: StrategyPhase<P>[] | undefined, fallback: string, plan: Plan): string {
  if (!phases || phases.length === 0) return fallback;
  const head = phases.some((p) => p.start.kind === 'start') ? '' : `${fallback} until a phase starts; then `;
  return head + phases.map((p) => `${policyLabel(p.policy)} ${startWords(p.start, plan)}`).join(', then ');
}

export function strategyWords(strategy: Strategy | undefined, plan: Plan): { withdrawal: string; spending: string } {
  return {
    withdrawal: slotWords(strategy?.withdrawal, 'Tax order', plan),
    spending: slotWords(strategy?.spending, 'Budget as written', plan),
  };
}

export function Strategies({ plan }: { plan: Plan }) {
  const store = useStore();
  const { client, startYear } = useAnalytics();
  const [result, setResult] = useState<StrategyComparison | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const words = strategyWords(plan.strategy, plan);

  const compare = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await client.compareStrategies(plan, plan.assumptions.forecastMode, startYear, STRATEGY_PATHS, plan.assumptions.monteCarloSeed);
      setResult(r.result);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const use = (id: string, label: string, strategy: Strategy) => {
    const empty = !strategy.withdrawal?.length && !strategy.spending?.length;
    const id2 = store.propose({ planId: plan.id, title: `Strategy: ${label}`, changes: [{ path: 'strategy', label: 'strategy', old: plan.strategy, new: empty ? undefined : strategy }], source: { kind: 'form' }, impact: 'high' });
    store.commit(id2);
    setResult((r) => (r ? { ...r, currentId: id } : r));
  };

  return (
    <section className="card" data-testid="strategies" aria-labelledby="strategies-title">
      <h3 id="strategies-title">Strategies</h3>
      <p className="muted">How savings are drawn and how spending answers the markets, year by year. A phase starts in the January after its trigger.</p>
      <dl className="strategy-now" data-testid="strategy-now">
        <dt>Withdrawals</dt>
        <dd data-slot="withdrawal">{words.withdrawal}</dd>
        <dt>Spending</dt>
        <dd data-slot="spending">{words.spending}</dd>
      </dl>
      {editing ? (
        <StrategyPhases
          plan={plan}
          onDone={() => {
            setEditing(false);
            setResult(null);
          }}
        />
      ) : (
        <button type="button" className="btn quiet" onClick={() => setEditing(true)} data-action="edit-phases">
          Change the phases
        </button>
      )}
      <button type="button" className="btn secondary" onClick={() => void compare()} disabled={busy} data-action="compare-strategies">
        {busy ? 'Comparing…' : result ? 'Compare again' : 'Compare strategies'}
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {result && (
        <div data-testid="strategy-results">
          <p className="muted">
            Each strategy runs on the same {result.paths} market paths. It passes when every check holds and savings last on at least {result.passMarkPct}% of paths. Figures are at the end of the plan in today&apos;s dollars.
          </p>
          <ul className="strategy-list">
            {result.results.map((r) => {
              const current = r.id === result.currentId;
              return (
                <li key={r.id} className="strategy-item" data-strategy={r.id} data-passes={r.passes ? 'yes' : 'no'}>
                  <h4>
                    {r.label}
                    {current && <span className="badge">In use</span>}
                  </h4>
                  <p className="muted">{r.summary}</p>
                  <dl className="strategy-figures">
                    <dt>Net worth at the end</dt>
                    <dd>{formatMoney(r.netWorth.today)}</dd>
                    <dt>Lifetime spending</dt>
                    <dd>{formatMoney(r.spending.today)}</dd>
                    <dt>Lifetime taxes</dt>
                    <dd>{formatMoney(r.taxes.today)}</dd>
                    <dt>Savings last</dt>
                    <dd>{Math.round(r.successRatePct)}% of paths</dd>
                    {r.yearsCut > 0 && (
                      <>
                        <dt>Optional spending cut</dt>
                        <dd>
                          in {r.yearsCut} {r.yearsCut === 1 ? 'year' : 'years'}, to {Math.round(r.lowestOptionalPct)}% at the lowest
                        </dd>
                      </>
                    )}
                  </dl>
                  <ul className="strategy-checks">
                    {r.checks.map((c, i) => (
                      <li key={i} data-passed={c.passed ? 'yes' : 'no'}>
                        <span aria-hidden="true">{c.passed ? '✓' : '✗'}</span> {c.check}
                        {/* a check that holds can still have something to say: the income ceiling's lift (Decision 107) */}
                        {c.detail ? <span className="muted">: {c.detail}</span> : null}
                        <span className="visually-hidden">{c.passed ? ' (holds)' : ' (fails)'}</span>
                      </li>
                    ))}
                  </ul>
                  {!current && (
                    <button type="button" className="btn secondary" onClick={() => use(r.id, r.label, r.strategy)} data-action="use-strategy">
                      Use this strategy
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
