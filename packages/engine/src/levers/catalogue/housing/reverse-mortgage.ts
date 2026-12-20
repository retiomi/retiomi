// Reverse mortgage or home-equity line at 75: a loan of 30% of the home equity in the older person's 75th year
// lands in cash; it accrues at a stated rate and is repaid from the estate in the last year, so net worth at
// longevity carries the debt. The loan rate is a documented constant, not a pack value.

import { clonePlan, firstAccount, olderPerson, type CatalogueModule, type LeverContext, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';
import { compound } from '../../../inflation.js';
import { primaryHome } from './downsize.js';

export const REVERSE_MORTGAGE_AGE = 75;
export const REVERSE_MORTGAGE_SHARE = 0.3;
export const REVERSE_MORTGAGE_RATE_PCT = 6.5;

export function loanYear(plan: Plan, ctx: LeverContext): number | null {
  const y = olderPerson(plan).birth.year + REVERSE_MORTGAGE_AGE;
  const last = ctx.baseline.endYear;
  if (y < ctx.startYear || y >= last) return null;
  return y;
}

export const entry: LeverEntry = {
  id: 'housing.reverse-mortgage',
  group: 'housing',
  label: 'Reverse mortgage at 75 (30% of equity)',
  description: 'Borrow 30% of the home equity at 75, spend it as cash, repay from the estate with interest.',
  reversibility: 'irreversible',
  effort: 'some-admin',
  exclusiveGroup: 'home',
  applies: (plan, ctx) => {
    if (!primaryHome(plan) || !firstAccount(plan, 'cash')) return null;
    const y = loanYear(plan, ctx);
    if (y === null) return null;
    const row = ctx.baseline.years.find((r) => r.year === y);
    return row && row.homeEquityEnd > 0 ? `home equity of ${Math.round(row.homeEquityEnd).toLocaleString('en-US')} at 75 (${y})` : null;
  },
  apply: (plan, ctx) => {
    const y = loanYear(plan, ctx);
    const cash = firstAccount(plan, 'cash');
    if (y === null || !cash) return plan;
    const row = ctx.baseline.years.find((r) => r.year === y);
    if (!row) return plan;
    const loan = row.homeEquityEnd * REVERSE_MORTGAGE_SHARE; // future dollars of year y
    const last = ctx.baseline.years[ctx.baseline.years.length - 1]!;
    const owed = loan * compound(REVERSE_MORTGAGE_RATE_PCT, last.year - y);
    const out = clonePlan(plan);
    // windfalls and one-time expenses are stored in today's dollars; divide by the deflators so the nominal amounts match
    out.income.push({ id: 'lever:reverse-mortgage', label: 'reverse mortgage advance', ownerId: 'joint', kind: 'windfall', amountPerYear: loan / row.deflator, from: { year: y, month: 1 }, to: { year: y, month: 1 }, colaCategory: 'general', taxable: false, toAccountId: cash.id });
    out.oneTime.push({ id: 'lever:reverse-mortgage:repay', label: 'reverse mortgage repaid from the estate', amount: owed / last.deflator, when: { year: last.year, month: 12 }, category: 'other', fromAccountId: cash.id });
    return out;
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
