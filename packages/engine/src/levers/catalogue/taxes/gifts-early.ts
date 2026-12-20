// Gifts made earlier rather than at death: 100,000 given in the first January of retirement from the first taxable
// account (else cash). Net worth at longevity falls by the gift and its forgone growth; shown so the household can
// see the cost of giving now rather than leaving it in the estate.

import { retirementYear } from '../../../time.js';
import { clonePlan, landingAccountId, type CatalogueModule, type LeverEntry } from '../../index.js';

export const EARLY_GIFT = 100_000;

export const entry: LeverEntry = {
  id: 'taxes.gifts-early',
  group: 'taxes',
  label: 'Give 100,000 at retirement instead of at death',
  description: 'A one-time gift of 100,000 in the first January of retirement.',
  reversibility: 'irreversible',
  effort: 'one-decision',
  applies: (plan, ctx) => {
    const liquid = plan.accounts.reduce((s, a) => s + a.balance, 0);
    if (liquid < EARLY_GIFT * 5) return null;
    return retirementYear(plan, ctx.startYear) <= ctx.baseline.endYear ? `liquid savings of ${Math.round(liquid).toLocaleString('en-US')} can fund an early gift` : null;
  },
  apply: (plan, ctx) => {
    const out = clonePlan(plan);
    out.oneTime.push({ id: 'lever:gift-early', label: 'early gift', amount: EARLY_GIFT, when: { year: retirementYear(plan, ctx.startYear), month: 1 }, category: 'gifts', fromAccountId: landingAccountId(out) });
    return out;
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
