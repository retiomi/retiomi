// Scenario comparison (D6, Decision 32, criterion 27 UI): every column under one band and deflator by default,
// the label visible, and a per-column "own rates" toggle that uses the scenario's own band and deflator.

import { useState } from 'react';
import type { ForecastBand, Plan } from '@planner/engine';
import { useMonteCarlo, useRun } from '../analytics/provider.js';
import { afterHeirsTax, bandWord, formatMoney, formatPct } from '../format/money.js';
import { useStore, useStoreState } from '../state/hooks.js';
import type { DeflatorName } from './viewmodel.js';

export function Comparison() {
  const store = useStore();
  const plans = useStoreState((s) => s.plans);
  const comparisonIds = useStoreState((s) => s.comparisonIds);
  const activeId = useStoreState((s) => s.activePlanId);
  const [band, setBand] = useState<ForecastBand>('expected');
  const [deflator, setDeflator] = useState<DeflatorName>('general');
  const [ownRates, setOwnRates] = useState<Record<string, boolean>>({});
  const columns = comparisonIds.map((id) => plans[id]).filter((p): p is Plan => p !== undefined);
  const all = Object.values(plans);

  return (
    <section className="card" data-testid="comparison" aria-labelledby="comparison-title">
      <h2 id="comparison-title">Scenarios side by side</h2>
      <div className="inline">
        <label htmlFor="comparison-band">Every column under the</label>
        <select id="comparison-band" value={band} onChange={(e) => setBand(e.target.value as ForecastBand)} data-testid="comparison-band">
          <option value="pessimistic">Pessimistic</option>
          <option value="expected">Expected</option>
          <option value="optimistic">Optimistic</option>
        </select>
        <span>band, deflated at the</span>
        <select id="comparison-deflator" aria-label="Deflator" value={deflator} onChange={(e) => setDeflator(e.target.value as DeflatorName)} data-testid="comparison-deflator">
          <option value="general">general</option>
          <option value="lived">lived</option>
        </select>
        <span>rate</span>
      </div>
      <p className="muted" data-testid="comparison-label">
        All columns are shown under the {bandWord(band)} band with the {deflator} deflator unless a column says own rates.
      </p>
      <div className="inline" style={{ marginBottom: 8 }}>
        <span className="muted">Compare:</span>
        {all.map((p) => (
          <label key={p.id} className="pill">
            <input type="checkbox" checked={comparisonIds.includes(p.id)} onChange={(e) => store.setComparison(e.target.checked ? [...comparisonIds, p.id] : comparisonIds.filter((x) => x !== p.id))} /> {p.name}
          </label>
        ))}
      </div>
      <div className="grid-cards" data-testid="comparison-columns">
        {columns.map((p) => (
          <ScenarioColumn
            key={p.id}
            plan={p}
            active={p.id === activeId}
            band={ownRates[p.id] ? p.assumptions.forecastMode : band}
            deflator={ownRates[p.id] ? p.assumptions.deflator : deflator}
            own={ownRates[p.id] ?? false}
            onOwn={(on) => setOwnRates({ ...ownRates, [p.id]: on })}
            onActivate={() => store.setActivePlan(p.id)}
          />
        ))}
      </div>
    </section>
  );
}

function ScenarioColumn({ plan, active, band, deflator, own, onOwn, onActivate }: { plan: Plan; active: boolean; band: ForecastBand; deflator: DeflatorName; own: boolean; onOwn: (on: boolean) => void; onActivate: () => void }) {
  const run = useRun(plan, band, true);
  const mc = useMonteCarlo(plan, band);
  const today = (f: { today: number; todayLived: number }) => (deflator === 'lived' ? f.todayLived : f.today);
  return (
    <article className="card tint" data-testid="scenario-column" data-plan={plan.id} aria-labelledby={`col-${plan.id}`}>
      <h3 id={`col-${plan.id}`}>
        {plan.name}
        {plan.parentId === null && <span className="pill"> baseline</span>}
        {active && <span className="pill ok"> active</span>}
      </h3>
      <p className="muted" data-role="column-label">
        Under the {bandWord(band)} band, {deflator} deflator{own ? ' (own rates)' : ''}
      </p>
      <label className="inline" style={{ fontWeight: 400, fontSize: '0.85rem' }}>
        <input type="checkbox" checked={own} onChange={(e) => onOwn(e.target.checked)} data-action="own-rates" /> own rates
      </label>
      {run.status === 'loading' && <p className="muted">Running.</p>}
      {run.status === 'error' && <p className="error">Cannot compute: {run.error}</p>}
      {run.status === 'ready' && (
        <dl>
          <dt>Net worth at longevity (today&apos;s dollars)</dt>
          <dd data-role="net-worth-today">{formatMoney(today(run.value.summary.netWorth))}</dd>
          <dt>Net worth at longevity (future dollars)</dt>
          <dd data-role="net-worth-future">
            {formatMoney(run.value.summary.netWorth.future)} in {run.value.summary.longevityYear} dollars
          </dd>
          <dt>Estate {afterHeirsTax(run.value.summary.heirsTaxRatePct)} (today&apos;s dollars)</dt>
          <dd data-role="estate-after-tax-today">{formatMoney(today(run.value.summary.estateAfterTax))}</dd>
          <dt>Estate {afterHeirsTax(run.value.summary.heirsTaxRatePct)} (future dollars)</dt>
          <dd data-role="estate-after-tax-future">
            {formatMoney(run.value.summary.estateAfterTax.future)} in {run.value.summary.longevityYear} dollars
          </dd>
          <dt>Lifetime spending (today&apos;s dollars)</dt>
          <dd>{formatMoney(today(run.value.summary.lifetimeSpending))}</dd>
          <dt>Lifetime taxes (today&apos;s dollars)</dt>
          <dd>{formatMoney(today(run.value.summary.lifetimeTaxes))}</dd>
          <dt>Lifetime healthcare (today&apos;s dollars)</dt>
          <dd>{formatMoney(today(run.value.summary.lifetimeHealthcare))}</dd>
          <dt>Chance of success</dt>
          <dd data-role="chance">{mc.status === 'ready' ? formatPct(mc.value.successRatePct, 0) : mc.status === 'error' ? 'cannot compute' : '...'}</dd>
          <dt>Depletion year</dt>
          <dd>{run.value.projection.headline.depletionYear === null ? 'none' : run.value.projection.headline.depletionYear}</dd>
          <dt>Real return</dt>
          <dd>{formatPct(run.value.projection.sanity.realReturnPct)}</dd>
        </dl>
      )}
      {!active && (
        <button type="button" className="btn secondary" onClick={onActivate} data-action="activate">
          Work on this scenario
        </button>
      )}
    </article>
  );
}
