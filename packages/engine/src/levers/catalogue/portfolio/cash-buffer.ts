// Cash buffer: hold two years of spending in cash, moved from the first taxable account (else the largest invested
// account) in the first month. Priced as drag on the expected path; the sequence protection shows in Monte Carlo.

import { annualBudget, clonePlan, firstAccount, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';

export const BUFFER_YEARS = 2;

function shortfall(plan: Plan): { amount: number; fromId: string; toId: string } | null {
  const cash = firstAccount(plan, 'cash');
  if (!cash) return null;
  const target = BUFFER_YEARS * annualBudget(plan);
  const amount = target - cash.balance;
  if (amount <= 0) return null;
  const source = firstAccount(plan, 'taxable') ?? [...plan.accounts].filter((a) => a.taxTreatment !== 'cash').sort((a, b) => b.balance - a.balance)[0];
  if (!source || source.balance < amount) return null;
  return { amount, fromId: source.id, toId: cash.id };
}

export const entry: LeverEntry = {
  id: 'portfolio.cash-buffer',
  group: 'portfolio',
  label: 'Hold two years of spending in cash',
  description: 'Move enough into cash to cover two years of the budget.',
  reversibility: 'reversible',
  effort: 'some-admin',
  monteCarlo: true,
  applies: (plan) => {
    const s = shortfall(plan);
    return s ? `cash is ${Math.round(s.amount).toLocaleString('en-US')} short of two years of spending` : null;
  },
  apply: (plan, ctx) => {
    const s = shortfall(plan);
    if (!s) return plan;
    const out = clonePlan(plan);
    out.transfers.push({ id: 'lever:cash-buffer', kind: 'transfer', fromAccountId: s.fromId, toAccountId: s.toId, amount: s.amount, when: { year: ctx.startYear, month: 1 }, label: 'cash buffer' });
    return out;
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
