// The claiming explorer (Decision 79): every claiming age still open, run by the engine, shown as a grid (a couple)
// or a row (one person) coloured by the difference from the plan's current ages, with the break-even age and one
// button to use the chosen ages through a card. Figures are the engine's; the grid never calls a choice better.
import { useState } from 'react';
import { benefitFor, benefitPath, type ClaimingCell, type ClaimingExploration, type Plan } from '@planner/engine';
import { useAnalytics } from '../analytics/provider.js';
import { formatMoney } from '../format/money.js';
import { useStore } from '../state/hooks.js';

/** Market paths for the chances shown: the current choice and the two highest. */
export const CLAIMING_PATHS = 300;

type Measure = 'netWorth' | 'benefits';

const diffOf = (c: ClaimingCell, m: Measure) => (m === 'netWorth' ? c.netWorthVsCurrentToday : c.benefitsVsCurrentToday);

function fill(diff: number, max: number): string {
  if (max <= 0 || Math.abs(diff) < 0.5) return 'var(--color-bg-tint)';
  const pct = Math.round(15 + 60 * Math.min(1, Math.abs(diff) / max));
  return `color-mix(in srgb, ${diff > 0 ? 'var(--color-positive)' : 'var(--color-caution)'} ${pct}%, var(--color-bg))`;
}

export function Claiming({ plan }: { plan: Plan }) {
  const store = useStore();
  const { client, startYear } = useAnalytics();
  const [x, setX] = useState<ClaimingExploration | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [measure, setMeasure] = useState<Measure>('netWorth');
  const [selected, setSelected] = useState<string | null>(null);
  const withBenefit = plan.household.people.filter((p) => benefitFor(plan, p.id));

  const explore = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await client.exploreClaiming(plan, plan.assumptions.forecastMode, startYear, CLAIMING_PATHS, plan.assumptions.monteCarloSeed);
      setX(r.result);
      setSelected(r.result?.currentKey ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const use = (cell: ClaimingCell) => {
    if (!x) return;
    const changes = x.people.map((p, i) => {
      return { path: `${benefitPath(plan, p.id)}.claimAge`, label: `${p.label} claims at`, old: p.current, new: cell.ages[i] };
    }).filter((c) => c.old !== c.new);
    if (changes.length === 0) return;
    const id = store.propose({ planId: plan.id, title: `Claiming ages: ${x.people.map((p, i) => `${p.label} at ${cell.ages[i]}`).join(', ')}`, changes, source: { kind: 'form' }, impact: 'high' });
    store.commit(id);
    setX(undefined);
    setSelected(null);
  };

  return (
    <section className="card" data-testid="claiming" aria-labelledby="claiming-title">
      <h3 id="claiming-title">When to claim retirement benefits</h3>
      {withBenefit.length === 0 ? (
        <p className="muted">Add a benefit estimate for someone in the household to explore when to claim it.</p>
      ) : (
        <>
          <p className="muted">Runs the plan at every claiming age from 62 to 70 for each person, against the ages in the plan now. Claiming is a one-time decision: once claimed, the age cannot be undone.</p>
          <button type="button" className="btn secondary" onClick={() => void explore()} disabled={busy} data-action="explore-claiming">
            {busy ? 'Running every age…' : x ? 'Run again' : 'Explore claiming ages'}
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {x === null && <p className="muted" data-role="none">Everyone with a benefit has already claimed it, so there is no age left to choose.</p>}
      {x && <Explorer x={x} measure={measure} setMeasure={setMeasure} selected={selected} setSelected={setSelected} onUse={use} />}
    </section>
  );
}

function Explorer({ x, measure, setMeasure, selected, setSelected, onUse }: { x: ClaimingExploration; measure: Measure; setMeasure: (m: Measure) => void; selected: string | null; setSelected: (k: string) => void; onUse: (c: ClaimingCell) => void }) {
  const byKey = new Map(x.cells.map((c) => [c.key, c]));
  const max = Math.max(...x.cells.map((c) => Math.abs(diffOf(c, measure))));
  const cell = (selected && byKey.get(selected)) || byKey.get(x.currentKey)!;
  const chance = x.chances.find((c) => c.key === cell.key);
  const agesText = (c: ClaimingCell) => x.people.map((p, i) => `${p.label} at ${c.ages[i]}`).join(', ');
  const [rowP, colP] = x.people;
  const rows = rowP!.ages;
  const cols = colP ? colP.ages : [null];
  const keyFor = (r: number, c: number | null) => (c === null ? `${r}` : `${r}|${c}`);
  const measureLabel = measure === 'netWorth' ? 'net worth at the end' : 'lifetime benefits';

  return (
    <div data-testid="claiming-results">
      <fieldset className="claim-measure" aria-label="Colour the grid by">
        <label>
          <input type="radio" name="claim-measure" checked={measure === 'netWorth'} onChange={() => setMeasure('netWorth')} /> Net worth at the end
        </label>
        <label>
          <input type="radio" name="claim-measure" checked={measure === 'benefits'} onChange={() => setMeasure('benefits')} /> Lifetime benefits
        </label>
      </fieldset>
      <p className="muted">
        Each square is the {measureLabel} against the ages in the plan now ({agesText(byKey.get(x.currentKey)!)}), in today&apos;s dollars. Green is more, amber is less.
      </p>
      <div className="claim-grid-wrap">
        <table className="claim-grid" data-testid="claim-grid">
          <caption className="visually-hidden">Claiming ages: {measureLabel} against the plan&apos;s current ages</caption>
          {colP && (
            <thead>
              <tr>
                <th scope="col" className="corner" />
                <th scope="colgroup" colSpan={cols.length} className="axis">
                  {colP.label} claims at
                </th>
              </tr>
              <tr>
                <th scope="col" className="corner axis">
                  {rowP!.label}
                </th>
                {cols.map((c) => (
                  <th key={String(c)} scope="col">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {rows.map((r) => (
              <tr key={r}>
                <th scope="row">{colP ? r : `${rowP!.label} at ${r}`}</th>
                {cols.map((c) => {
                  const k = keyFor(r, c);
                  const cl = byKey.get(k)!;
                  const d = diffOf(cl, measure);
                  const isCurrent = k === x.currentKey;
                  return (
                    <td key={k}>
                      <button
                        type="button"
                        className="claim-cell"
                        style={{ background: fill(d, max) }}
                        data-key={k}
                        data-current={isCurrent ? 'yes' : undefined}
                        aria-pressed={k === cell.key}
                        aria-label={`${agesText(cl)}: ${isCurrent ? 'the plan now' : `${formatMoney(d, { compact: true, signed: true })} ${measureLabel}`}`}
                        onClick={() => setSelected(k)}
                      >
                        {isCurrent ? 'now' : formatMoney(d, { compact: true, signed: true })}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="claim-notes" data-testid="claim-notes">
        <li>
          Highest net worth at the end: {agesText(byKey.get(x.highestNetWorthKey)!)}.
        </li>
        <li>
          Highest lifetime benefits: {agesText(byKey.get(x.highestBenefitsKey)!)}.
        </li>
        {x.breakEven.map((b) => {
          const p = x.people.find((q) => q.id === b.personId)!;
          return (
            <li key={b.personId} data-role="break-even">
              {b.age !== null
                ? `${p.label} claiming at ${b.late} instead of ${b.early} pays the household more in total from age ${b.age} (${b.year}).`
                : `${p.label} claiming at ${b.late} instead of ${b.early} does not pay more in total within the plan.`}
            </li>
          );
        })}
      </ul>
      <div className="claim-detail" data-testid="claim-detail" data-key={cell.key}>
        <h4>{agesText(cell)}{cell.key === x.currentKey ? ' (the plan now)' : ''}</h4>
        <dl className="strategy-figures">
          <dt>Net worth at the end</dt>
          <dd>{formatMoney(cell.netWorthToday, { compact: true })}</dd>
          <dt>Lifetime benefits</dt>
          <dd>{formatMoney(cell.benefitsToday, { compact: true })}</dd>
          <dt>Lifetime taxes</dt>
          <dd>{formatMoney(cell.taxesToday, { compact: true })}</dd>
          <dt>Savings</dt>
          <dd>{cell.depletionYear === null ? 'last the whole plan' : `run out in ${cell.depletionYear}`}</dd>
          {chance && (
            <>
              <dt>Chance savings last</dt>
              <dd>
                {Math.round(chance.successRatePct)}% of {x.paths} simulated futures
              </dd>
            </>
          )}
        </dl>
        {cell.key !== x.currentKey && (
          <button type="button" className="btn secondary" onClick={() => onUse(cell)} data-action="use-claiming">
            Use these claiming ages
          </button>
        )}
      </div>
    </div>
  );
}
