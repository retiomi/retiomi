// The levers panel (D5, Decision 36, criteria 32, 32b, 33 UI). Beliefs first, then choices in three tiers, each
// sorted by absolute dollar effect, largest first (docs/design.md 4.18). Each row states its effect in the headline's
// own units: net worth at the end from before to after, and the chance your money lasts where the engine priced it
// (4.17). Marks are plain words from the engine; no score, no model.

import { useState } from 'react';
import type { LeverRow, LeversResult, Plan } from '@planner/engine';
import { useAnalytics, type Entry } from '../analytics/provider.js';
import { formatMoney, formatPct } from '../format/money.js';
import { goalsForLever } from '../state/goals.js';
import { useStore } from '../state/hooks.js';

const CERTAINTY: Record<string, string> = { sure: 'Sure', likely: 'Likely', bet: 'A bet' };
const REVERSIBILITY: Record<string, string> = { reversible: 'Reversible', 'one-time': 'One time', irreversible: 'Hard to reverse' };
const EFFORT: Record<string, string> = { 'one-decision': 'One decision', 'some-admin': 'Some admin', 'life-change': 'A life change' };
const TIERS: { id: 'do-first' | 'trade-offs' | 'bets'; label: string; note: string }[] = [
  { id: 'do-first', label: 'Sure and reversible', note: 'A certain gain, and reversible or one time. Listed by size, not as a recommendation.' },
  { id: 'trade-offs', label: 'Trade-offs', note: 'Sure or likely, with a downside or a lasting commitment.' },
  { id: 'bets', label: 'Uncertain outcomes', note: 'The sign depends on a belief. Each shows its downside beside its size.' },
];

/** Rows each tier shows before "Show all"; the largest effects come first, so the cut keeps what matters most. */
const FIRST_ROWS = 4;

/** "Chance 72% to 85%", or "Chance stays at 100%" when the change does not move it. */
export function chanceWords(basePct: number, deltaPoints: number): string {
  const after = Math.min(100, Math.max(0, basePct + deltaPoints));
  if (Math.round(after) === Math.round(basePct)) return `Chance stays at ${formatPct(basePct, 0)}`;
  return `Chance ${formatPct(basePct, 0)} to ${formatPct(after, 0)}`;
}

function byAbsEffect(a: LeverRow, b: LeverRow): number {
  return Math.abs(b.effectOnNetWorthAtLongevity) - Math.abs(a.effectOnNetWorthAtLongevity);
}

/** The headline figures each row is measured against: net worth at the end (today's dollars) and the chance. */
export interface LeverBaseline {
  netWorthToday: number;
  chancePct: number | null;
}

/** Which tiers show every row. The dashboard holds it, since the panel unmounts while an edit re-runs the plan. */
export function useOpenTiers(): [Set<string>, (id: string) => void] {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return [expanded, toggle];
}

export function LeversPanel({ plan, levers, baseline, openTiers, onScenario }: { plan: Plan; levers: Entry<LeversResult> | undefined; baseline: LeverBaseline; openTiers: [Set<string>, (id: string) => void]; onScenario: (planId: string) => void }) {
  const [expanded, toggle] = openTiers;
  return (
    <section className="card" data-testid="panel-levers" aria-labelledby="levers-title">
      <h3 id="levers-title">What would change the result</h3>
      <p className="muted">
        Each row is one change, priced by running the plan with and without it. The figure on the right is what it adds to or takes from net worth at the end ({formatMoney(baseline.netWorthToday, { compact: true })}), in today&apos;s dollars, with the chance your money lasts where the change moves it. Largest first.
      </p>
      {(levers === undefined || levers.status === 'loading') && <p className="muted">Pricing every change with paired runs.</p>}
      {levers?.status === 'error' && (
        <p className="error" data-testid="levers-error">
          The changes cannot be priced: {levers.error}
        </p>
      )}
      {levers?.status === 'ready' && <LeversBody plan={plan} result={levers.value} baseline={baseline} expanded={expanded} onToggle={toggle} onScenario={onScenario} />}
    </section>
  );
}

function LeversBody({ plan, result, baseline, expanded, onToggle: toggle, onScenario }: { plan: Plan; result: LeversResult; baseline: LeverBaseline; expanded: Set<string>; onToggle: (id: string) => void; onScenario: (planId: string) => void }) {
  const excluded = new Set(plan.decisions.filter((d) => d.kind === 'exclusion' && d.leverId).map((d) => d.leverId!));
  const beliefs = [...result.beliefs].sort(byAbsEffect);
  const choices = result.choices.filter((c) => !excluded.has(c.leverId)).sort(byAbsEffect);
  return (
    <>
      <h4>Beliefs</h4>
      <p className="muted">Things you believe rather than choose. They show how much of the result is opinion.</p>
      <div data-testid="levers-beliefs">
        {beliefs.map((row) => (
          <Row key={row.leverId} plan={plan} row={row} baseline={baseline} onScenario={onScenario} />
        ))}
        {beliefs.length === 0 && <p className="muted">No beliefs priced.</p>}
      </div>
      <h4 className="levers-choices">Choices</h4>
      {TIERS.map((tier) => {
        const rows = choices.filter((c) => (c.tier ?? 'bets') === tier.id);
        const shown = expanded.has(tier.id) ? rows : rows.slice(0, FIRST_ROWS);
        return (
          <div key={tier.id} data-testid={`levers-tier-${tier.id}`}>
            <h5>{tier.label}</h5>
            <p className="muted">{tier.note}</p>
            {shown.map((row) => (
              <Row key={row.leverId} plan={plan} row={row} baseline={baseline} onScenario={onScenario} />
            ))}
            {rows.length > FIRST_ROWS && (
              <button type="button" className="btn quiet levers-more" aria-expanded={expanded.has(tier.id)} onClick={() => toggle(tier.id)} data-action="show-all-levers">
                {expanded.has(tier.id) ? `Show the first ${FIRST_ROWS} only` : `Show all ${rows.length} in ${tier.label.toLowerCase()}`}
              </button>
            )}
            {rows.length === 0 && <p className="muted">None in this tier.</p>}
            {tier.id === 'do-first' && result.combinedDoFirst && (
              <div className="lever-row" data-testid="levers-combined">
                <div>
                  <strong>All sure and reversible levers together</strong>
                  <div className="marks">One run with every lever in this group applied. Levers do not add: the rows above would sum to {formatMoney(result.combinedDoFirst.sumOfRows, { signed: true })}, which overstates them.</div>
                </div>
                <div className="size" data-role="size" data-value={Math.round(result.combinedDoFirst.effectOnNetWorthAtLongevity)} data-sign={Math.sign(Math.round(result.combinedDoFirst.effectOnNetWorthAtLongevity))}>
                  {formatMoney(result.combinedDoFirst.effectOnNetWorthAtLongevity, { signed: true, compact: true })}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

function Row({ plan, row, baseline, onScenario }: { plan: Plan; row: LeverRow; baseline: LeverBaseline; onScenario: (planId: string) => void }) {
  const store = useStore();
  const { client, startYear } = useAnalytics();
  const [reason, setReason] = useState('');
  const [excluding, setExcluding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const makeScenario = async () => {
    setBusy(null);
    try {
      const applied = await client.applyLever(plan, row.leverId, plan.assumptions.forecastMode, startYear);
      const id = store.forkScenario(plan.id, `${plan.name}: ${row.label}`);
      store.replacePlan(id, applied.result, `Lever: ${row.label}`, { kind: 'lever' });
      onScenario(id);
    } catch (error) {
      setBusy(error instanceof Error ? error.message : String(error));
    }
  };

  const notForUs = () => {
    store.recordDecision({ planId: plan.id, kind: 'exclusion', statement: `Not for us: ${row.label}`, rationale: reason, leverId: row.leverId, source: { kind: 'form' } });
    setExcluding(false);
  };

  const goals = goalsForLever(plan, row);
  return (
    <div className="lever-row" data-testid={`lever-${row.leverId}`} data-kind={row.kind} data-tier={row.tier ?? ''}>
      <div>
        <strong>{row.label}</strong>
        <div className="muted">{row.description}</div>
        {goals.length > 0 && (
          <div className="muted lever-goals" data-testid="lever-goals">
            bears on: {goals.map((g) => g.statement).join('; ')}
          </div>
        )}
        <div className="marks">
          {row.marks && (
            <>
              <span data-mark="certainty">{CERTAINTY[row.marks.certainty] ?? row.marks.certainty}</span>
              <span data-mark="downside">Downside {formatMoney(row.marks.downside, { signed: true, compact: true })}</span>
              <span data-mark="payoff">{row.marks.payoffYear === null ? 'No payoff year' : `Pays off from ${row.marks.payoffYear}`}</span>
              <span data-mark="reversibility">{REVERSIBILITY[row.marks.reversibility] ?? row.marks.reversibility}</span>
              <span data-mark="effort">{EFFORT[row.marks.effort] ?? row.marks.effort}</span>
            </>
          )}
          {row.extras &&
            Object.entries(row.extras).map(([k, v]) => (
              <span key={k} data-extra={k}>
                {k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()} {formatMoney(v, { compact: true })}
              </span>
            ))}
        </div>
        <div className="lever-actions">
          {row.kind === 'choice' && (
            <>
              <button type="button" className="btn secondary" onClick={() => void makeScenario()} data-action="make-scenario">
                Make a scenario
              </button>
              {!excluding && (
                <button type="button" className="btn quiet" onClick={() => setExcluding(true)} data-action="not-for-us">
                  Not for us
                </button>
              )}
            </>
          )}
          {excluding && (
            <span className="lever-exclude">
              <input type="text" aria-label={`Why ${row.label} is not for us`} placeholder="Why not" value={reason} onChange={(e) => setReason(e.target.value)} />
              <button type="button" className="btn" onClick={notForUs} disabled={reason.trim() === ''} data-action="confirm-not-for-us">
                Record the decision
              </button>
              <button type="button" className="btn quiet" onClick={() => setExcluding(false)}>
                Cancel
              </button>
            </span>
          )}
          {busy && <span className="error">{busy}</span>}
        </div>
      </div>
      <div className="lever-effect">
        <div className="size" data-role="size" data-value={Math.round(row.effectOnNetWorthAtLongevity)} data-sign={Math.sign(Math.round(row.effectOnNetWorthAtLongevity))}>
          {formatMoney(row.effectOnNetWorthAtLongevity, { signed: true, compact: true })}
        </div>
        <div className="effect-line">net worth at the end</div>
        {row.chanceOfSuccessDelta !== null && (
          <div className="effect-line" data-mark="chance" data-value={row.chanceOfSuccessDelta}>
            {baseline.chancePct !== null
              ? chanceWords(baseline.chancePct, row.chanceOfSuccessDelta)
              : `Chance ${row.chanceOfSuccessDelta >= 0 ? '+' : ''}${row.chanceOfSuccessDelta.toFixed(0)} points`}
          </div>
        )}
      </div>
    </div>
  );
}
