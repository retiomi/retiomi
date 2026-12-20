// Fund and adviser fees: 0.5 points of annual cost removed from every non-cash account, compounding over the horizon.
// The most under-noticed lever at any wealth level (D5), so it is priced as its own row.

import { shiftMeans, type CatalogueModule, type LeverEntry } from '../../index.js';

export const FEE_POINTS = 0.5;

export const entry: LeverEntry = {
  id: 'portfolio.fees',
  group: 'portfolio',
  label: 'Cut fees by 0.5 points',
  description: 'Half a point less in fund and adviser fees on every invested account, every year.',
  reversibility: 'reversible',
  effort: 'one-decision',
  applies: (plan) => (plan.accounts.some((a) => a.taxTreatment !== 'cash' && a.balance > 0) ? 'invested accounts carry fees' : null),
  apply: (plan) => shiftMeans(plan, FEE_POINTS),
};

export const module: CatalogueModule = { entries: () => [entry] };
