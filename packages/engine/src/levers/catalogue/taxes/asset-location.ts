// Asset location: the dividend-paying holdings move into tax-deferred accounts, so the taxable account's dividend
// yield drops to 0.5% while its total return is unchanged (the band mean is the total return, dividends are a slice
// of it, so nothing else needs to move for the household's overall return to stay equal).

import { clonePlan, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';

export const TARGET_YIELD_PCT = 0.5;

export function highYield(plan: Plan): Plan['accounts'] {
  return plan.accounts.filter((a) => a.taxTreatment === 'taxable' && a.taxable !== undefined && a.taxable.dividendYieldPct > TARGET_YIELD_PCT);
}

export const entry: LeverEntry = {
  id: 'taxes.asset-location',
  group: 'taxes',
  label: 'Asset location: dividend payers into tax-deferred',
  description: 'Taxable accounts yield 0.5% in dividends instead of today\'s; total return unchanged.',
  reversibility: 'reversible',
  effort: 'some-admin',
  applies: (plan) => {
    if (!plan.accounts.some((a) => a.taxTreatment === 'taxDeferred')) return null;
    const a = highYield(plan);
    return a.length > 0 ? `${a.map((x) => `${x.label} yields ${x.taxable!.dividendYieldPct}%`).join(', ')}` : null;
  },
  apply: (plan) => {
    const out = clonePlan(plan);
    for (const a of out.accounts) if (a.taxTreatment === 'taxable' && a.taxable && a.taxable.dividendYieldPct > TARGET_YIELD_PCT) a.taxable.dividendYieldPct = TARGET_YIELD_PCT;
    return out;
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
