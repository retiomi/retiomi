// Buy an income annuity with 20% of liquid savings when the older person turns 70, at a stated payout rate (a
// documented constant for a joint-life immediate annuity at 70, nominal, no cost-of-living rise, fully taxable;
// the exclusion ratio is not modelled). The premium leaves the first taxable account (else cash).

import { clonePlan, landingAccountId, olderPerson, type CatalogueModule, type LeverContext, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';

export const ANNUITY_AGE = 70;
export const ANNUITY_SHARE = 0.2;
export const ANNUITY_PAYOUT_PCT = 7;

export function purchaseYear(plan: Plan, ctx: LeverContext): number | null {
  const y = olderPerson(plan).birth.year + ANNUITY_AGE;
  return y >= ctx.startYear && y < ctx.baseline.endYear ? y : null;
}

export const entry: LeverEntry = {
  id: 'income.annuity',
  group: 'income-and-insurance',
  label: 'An annuity from 20% of savings at 70',
  description: `At 70, a fifth of liquid savings buys a lifetime income paying ${ANNUITY_PAYOUT_PCT}% a year, fixed.`,
  reversibility: 'irreversible',
  effort: 'some-admin',
  applies: (plan, ctx) => {
    const y = purchaseYear(plan, ctx);
    if (y === null) return null;
    const row = ctx.baseline.years.find((r) => r.year === y - 1);
    return row && row.liquidEnd > 0 ? `liquid savings of ${Math.round(row.liquidEnd).toLocaleString('en-US')} at 70 (${y})` : null;
  },
  apply: (plan, ctx) => {
    const y = purchaseYear(plan, ctx);
    if (y === null) return plan;
    const row = ctx.baseline.years.find((r) => r.year === y - 1);
    const buying = ctx.baseline.years.find((r) => r.year === y);
    if (!row || !buying) return plan;
    const premium = row.liquidEnd * ANNUITY_SHARE; // future dollars at the start of year y
    const out = clonePlan(plan);
    const older = olderPerson(plan);
    // a one-time expense is today's dollars and is inflated to its own year: deflate by the purchase year's factor.
    // The income has no cost-of-living rise, so it is never inflated: it is the nominal payout as it stands.
    out.oneTime.push({ id: 'lever:annuity-premium', label: 'annuity premium', amount: premium / buying.deflator, when: { year: y, month: 1 }, category: 'other', fromAccountId: landingAccountId(out) });
    out.income.push({ id: 'lever:annuity-income', label: 'annuity income', ownerId: older.id, kind: 'annuity', amountPerYear: (premium * ANNUITY_PAYOUT_PCT) / 100, from: { year: y, month: 1 }, to: null, colaCategory: 'none', taxable: true, survivorPct: 100 });
    return out;
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
