// Charitable giving from tax-deferred accounts after the qualifying age: a yearly gift paid straight from the
// tax-deferred account that is excluded from income and counts toward the required distribution. The engine
// recognises every tax-deferred outflow as taxable income and has no excluded-distribution seam, so the row is
// listed as unpriced rather than priced wrongly as a taxed withdrawal.

import { type CatalogueModule, type LeverEntry } from '../../index.js';

export const QUALIFYING_AGE = 70.5;
export const YEARLY_GIFT = 10_000;

export const entry: LeverEntry = {
  id: 'taxes.charitable-from-deferred',
  group: 'taxes',
  label: `Give ${YEARLY_GIFT.toLocaleString('en-US')} a year from tax-deferred after ${QUALIFYING_AGE}`,
  description: `A yearly ${YEARLY_GIFT.toLocaleString('en-US')} charitable gift paid from a tax-deferred account, excluded from income.`,
  reversibility: 'reversible',
  effort: 'some-admin',
  unpriced: 'the engine has no excluded (untaxed) distribution from a tax-deferred account; pricing it as a taxed withdrawal would mislead',
  applies: (plan, ctx) => {
    const hasDeferred = plan.accounts.some((a) => a.taxTreatment === 'taxDeferred');
    const reaches = plan.household.people.some((p) => p.birth.year + Math.ceil(QUALIFYING_AGE) <= ctx.baseline.endYear);
    return hasDeferred && reaches ? 'a tax-deferred account exists and someone reaches the qualifying age' : null;
  },
  apply: (plan) => plan,
};

export const module: CatalogueModule = { entries: () => [entry] };
