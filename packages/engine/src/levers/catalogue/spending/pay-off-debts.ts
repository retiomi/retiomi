// Pay off every debt other than a mortgage now from the first taxable account (else cash): the balances leave savings
// in the first month and the payments stop (Decision 75). Worth it when the debts cost more than the savings earn.

import { clonePlan, landingAccountId, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';

function owed(plan: Plan): number {
  return (plan.debts ?? []).reduce((s, d) => s + Math.max(0, d.balance), 0);
}

export const entry: LeverEntry = {
  id: 'spending.pay-off-debts',
  group: 'spending',
  label: 'Pay off the debts now',
  description: 'Clear every debt other than the mortgage from savings and stop the payments.',
  reversibility: 'one-time',
  effort: 'one-decision',
  applies: (plan) => {
    const live = (plan.debts ?? []).filter((d) => d.balance > 0);
    if (live.length === 0) return null;
    const costliest = live.reduce((a, b) => (b.ratePct > a.ratePct ? b : a));
    return `${live.length === 1 ? `"${costliest.label}" is` : `${live.length} debts are`} owed, ${Math.round(owed(plan)).toLocaleString('en-US')} in all, the costliest at ${costliest.ratePct}%`;
  },
  apply: (plan, ctx) => {
    const total = owed(plan);
    if (total <= 0) return plan;
    const out = clonePlan(plan);
    out.debts = [];
    out.oneTime.push({ id: 'lever:pay-off-debts', label: 'pay off the debts', amount: total, when: { year: ctx.startYear, month: 1 }, category: 'other', fromAccountId: landingAccountId(out) });
    return out;
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
