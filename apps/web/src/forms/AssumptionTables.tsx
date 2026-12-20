// The two tables on the Assumptions page: inflation by category and the return profile per account key. Both write
// through the store like every other form; typing a rate under a preset switches the preset to custom on the same
// card so the record says what happened.
import { useState } from 'react';
import type { ForecastBand, Plan } from '@planner/engine';
import { tidyLabel, wordLabel } from '../format/plan.js';
import { useStore } from '../state/hooks.js';
import type { FactChange } from '../state/types.js';
import { PercentInput } from './controls.js';
import { INFLATION_CATEGORIES, type FieldDef } from './registry.js';
import { z } from 'zod';
import { deepClone } from '../state/clone.js';

const pct = z.number().min(-100).max(100);
const share = z.number().min(0).max(100);
const deviation = z.number().min(0).max(100);
const BANDS: readonly ForecastBand[] = ['pessimistic', 'expected', 'optimistic'];
const BAND_WORD: Record<ForecastBand, string> = { pessimistic: 'Pessimistic', expected: 'Expected', optimistic: 'Optimistic' };

export function presetNote(preset: 'lived' | 'official' | 'custom'): string {
  if (preset === 'lived') return 'Lived preset: each category from the location data for this household. Typing a rate switches to custom.';
  if (preset === 'official') return 'Official preset: the headline index from the location data applied to every category. Typing a rate switches to custom.';
  return 'Custom rates. Pick a preset above to refill them from the location data.';
}

export function InflationTable({ plan, id, field, value }: { plan: Plan; id: string; field: FieldDef; value?: unknown; onCommit?: (v: unknown) => void }) {
  const store = useStore();
  const profile = plan.assumptions.inflationProfile;
  const rates = (value && typeof value === 'object' ? value : profile.ratesPct) as Record<string, number>;
  const commit = (category: string, n: number | undefined) => {
    if (n === undefined) return;
    const next = { ...rates, [category]: n };
    const changes: FactChange[] = [store.changeFor(plan.id, 'assumptions.inflationProfile.ratesPct', field.label, next)];
    if (profile.preset !== 'custom') changes.push(store.changeFor(plan.id, 'assumptions.inflationProfile.preset', 'inflation rates', 'custom'));
    store.edit(plan.id, `Inflation: ${wordLabel(category)}`, changes);
  };
  return (
    <div id={id} data-testid="inflation-table">
      <p className="muted small" data-role="preset-note">
        {presetNote(profile.preset)}
      </p>
      <table className="data rates inflation">
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col" className="num">
              Rise a year
            </th>
          </tr>
        </thead>
        <tbody>
          {INFLATION_CATEGORIES.map((c) => (
            <tr key={c} className="rate-row" data-category={c}>
              <th scope="row">
                <label htmlFor={`${id}-${c}`}>{wordLabel(c)}</label>
              </th>
              <td className="num">
                <PercentInput id={`${id}-${c}`} label={`${wordLabel(c)} inflation`} value={rates[c]} schema={pct} onCommit={(n) => commit(c, n)} short />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ReturnTable({ plan, id }: { plan: Plan; id: string }) {
  const store = useStore();
  const profile = plan.assumptions.returnProfile;
  const reference = profile.preset === 'reference';
  const keys = Object.keys(profile.perAccount);
  const [newKey, setNewKey] = useState('');
  const accountsFor = (key: string) =>
    plan.accounts
      .filter((a) => (a.returnKey ?? a.id) === key)
      .map((a) => tidyLabel(a.label))
      .join(', ');
  const setShare = (key: string, n: number | undefined) => {
    if (n === undefined) return;
    const next = { ...(profile.equitySharePct ?? {}), [key]: n };
    store.edit(plan.id, `Equity share: ${tidyLabel(key)}`, [store.changeFor(plan.id, 'assumptions.returnProfile.equitySharePct', 'equity share', next)]);
  };
  const setBand = (key: string, band: ForecastBand, part: 'nominalMeanPct' | 'deviationPct', n: number | undefined) => {
    if (n === undefined) return;
    const next = deepClone(profile.perAccount);
    const row = next[key] ?? ({} as Record<ForecastBand, { nominalMeanPct: number; deviationPct: number }>);
    row[band] = { ...(row[band] ?? { nominalMeanPct: 0, deviationPct: 0 }), [part]: n };
    next[key] = row;
    const changes: FactChange[] = [store.changeFor(plan.id, 'assumptions.returnProfile.perAccount', 'returns by band', next)];
    if (reference && part === 'nominalMeanPct' && band === 'expected') changes.push(store.changeFor(plan.id, 'assumptions.returnProfile.preset', 'return rates', 'custom'));
    store.edit(plan.id, `${part === 'nominalMeanPct' ? 'Return' : 'Deviation'}: ${tidyLabel(key)}, ${BAND_WORD[band].toLowerCase()}`, changes);
  };
  const addKey = () => {
    const k = newKey.trim().toLowerCase().replace(/\s+/g, '-');
    if (!k || profile.perAccount[k]) return;
    const next = { ...profile.perAccount, [k]: { pessimistic: { nominalMeanPct: 5, deviationPct: 10 }, expected: { nominalMeanPct: 6, deviationPct: 10 }, optimistic: { nominalMeanPct: 7, deviationPct: 10 } } };
    store.edit(plan.id, `Add return row: ${tidyLabel(k)}`, [store.changeFor(plan.id, 'assumptions.returnProfile.perAccount', 'returns by band', next)]);
    setNewKey('');
  };
  return (
    <div id={id} data-testid="return-table">
      <div className="table-scroll">
        <table className="data rates">
          <thead>
            <tr>
              <th scope="col">Asset mix</th>
              <th scope="col" className="num">
                Equity share
              </th>
              {BANDS.map((b) => (
                <th key={b} scope="col" className="num">
                  {BAND_WORD[b]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {keys.map((key) => (
              <tr key={key} data-return-key={key}>
                <th scope="row">
                  <div>{tidyLabel(key)}</div>
                  <div className="muted small">{accountsFor(key) || 'No account uses this'}</div>
                </th>
                <td className="num">
                  <PercentInput id={`${id}-${key}-share`} label={`${tidyLabel(key)} equity share`} value={profile.equitySharePct?.[key]} schema={share} optional onCommit={(n) => setShare(key, n)} short />
                </td>
                {BANDS.map((b) => (
                  <td key={b} className="num">
                    <PercentInput id={`${id}-${key}-${b}`} label={`${tidyLabel(key)} ${BAND_WORD[b].toLowerCase()} return`} value={profile.perAccount[key]?.[b]?.nominalMeanPct} schema={pct} onCommit={(n) => setBand(key, b, 'nominalMeanPct', n)} short disabled={reference && b === 'expected'} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Rates are nominal, a year, before inflation. {reference ? 'The expected column comes from the reference table for each equity share; switch to custom to type it.' : ''}
      </p>
      <details className="advanced more-options">
        <summary>Deviation by band and more rows</summary>
        <div className="table-scroll">
          <table className="data rates">
            <thead>
              <tr>
                <th scope="col">Asset mix</th>
                {BANDS.map((b) => (
                  <th key={b} scope="col" className="num">
                    {BAND_WORD[b]} deviation
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {keys.map((key) => (
                <tr key={key}>
                  <th scope="row">{tidyLabel(key)}</th>
                  {BANDS.map((b) => (
                    <td key={b} className="num">
                      <PercentInput id={`${id}-${key}-${b}-dev`} label={`${tidyLabel(key)} ${BAND_WORD[b].toLowerCase()} deviation`} value={profile.perAccount[key]?.[b]?.deviationPct} schema={deviation} onCommit={(n) => setBand(key, b, 'deviationPct', n)} short />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">Deviation is the yearly swing the simulated paths draw from.</p>
        <div className="field w-text">
          <label htmlFor={`${id}-new-key`}>Name of a new asset mix</label>
          <div className="inline">
            <span className="control text">
              <input id={`${id}-new-key`} type="text" autoComplete="off" value={newKey} onChange={(e) => setNewKey(e.target.value)} />
            </span>
            <button type="button" className="btn secondary" onClick={addKey} disabled={newKey.trim() === ''}>
              Add a row
            </button>
          </div>
        </div>
      </details>
    </div>
  );
}
