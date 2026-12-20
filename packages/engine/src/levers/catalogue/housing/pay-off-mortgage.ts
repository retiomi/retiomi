// Pay the mortgage off now from the first taxable account (else cash): the balance leaves savings, the payments stop.

import { clonePlan, landingAccountId, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Plan, RealEstate } from '../../../model.js';

export function mortgaged(plan: Plan): RealEstate | undefined {
  return plan.realEstate.find((r) => r.mortgage && r.mortgage.balance > 0 && !r.plannedSale);
}

export const entry: LeverEntry = {
  id: 'housing.pay-off-mortgage',
  group: 'housing',
  label: 'Pay the mortgage off now',
  description: 'Clear the mortgage balance from savings and stop the payments.',
  reversibility: 'one-time',
  effort: 'one-decision',
  exclusiveGroup: 'home',
  applies: (plan) => {
    const r = mortgaged(plan);
    return r ? `"${r.label}" carries a mortgage of ${Math.round(r.mortgage!.balance).toLocaleString('en-US')}` : null;
  },
  apply: (plan, ctx) => {
    const r = mortgaged(plan);
    if (!r) return plan;
    const out = clonePlan(plan);
    const re = out.realEstate.find((x) => x.id === r.id) as RealEstate;
    const balance = re.mortgage!.balance;
    delete re.mortgage;
    out.oneTime.push({ id: `lever:pay-off:${r.id}`, label: `pay off the mortgage on ${r.label}`, amount: balance, when: { year: ctx.startYear, month: 1 }, category: 'housing', fromAccountId: landingAccountId(out) });
    return out;
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
