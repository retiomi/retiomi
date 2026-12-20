// Taxable-account turnover to 2% (loss harvesting is phase 2): less gain realised each year, more carried unrealised
// to the estate. The carried gain shown beside the row is the lifetime realised gain the move avoids, read from the
// two ledgers (the projection does not expose the basis itself).

import { clonePlan, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';

export const TARGET_TURNOVER_PCT = 2;

export function highTurnover(plan: Plan): Plan['accounts'] {
  return plan.accounts.filter((a) => a.taxTreatment === 'taxable' && a.taxable !== undefined && a.taxable.turnoverPct > TARGET_TURNOVER_PCT);
}

export const entry: LeverEntry = {
  id: 'taxes.turnover',
  group: 'taxes',
  label: 'Taxable turnover down to 2%',
  description: 'Sell 2% of each taxable account a year instead of today\'s turnover; the unrealised gain carries to the estate.',
  reversibility: 'reversible',
  effort: 'one-decision',
  applies: (plan) => {
    const a = highTurnover(plan);
    return a.length > 0 ? `${a.map((x) => `${x.label} at ${x.taxable!.turnoverPct}%`).join(', ')}` : null;
  },
  apply: (plan) => {
    const out = clonePlan(plan);
    for (const a of out.accounts) if (a.taxTreatment === 'taxable' && a.taxable && a.taxable.turnoverPct > TARGET_TURNOVER_PCT) a.taxable.turnoverPct = TARGET_TURNOVER_PCT;
    return out;
  },
  extras: (before, after) => {
    const realised = (p: typeof before): number => p.years.reduce((s, y) => s + y.taxes.recognised.realisedGains, 0);
    return { carriedUnrealisedGain: realised(before) - realised(after) };
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
