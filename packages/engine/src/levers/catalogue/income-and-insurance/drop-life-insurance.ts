// Drop life insurance once no one depends on the income: any insurance budget line labelled "life" ends at the
// later retirement date.

import { retirementYear } from '../../../time.js';
import { clonePlan, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';

export function lifeInsuranceLines(plan: Plan): Plan['budget'] {
  return plan.budget.filter((l) => l.category === 'insurance' && /\blife\b/i.test(l.label) && l.end === null);
}

export const entry: LeverEntry = {
  id: 'income.drop-life-insurance',
  group: 'income-and-insurance',
  label: 'Drop life insurance at retirement',
  description: 'Life insurance premiums stop at the later retirement date.',
  reversibility: 'reversible',
  effort: 'one-decision',
  applies: (plan) => {
    const l = lifeInsuranceLines(plan);
    return l.length > 0 ? `${l.map((x) => `"${x.label}"`).join(', ')} is a life insurance line` : null;
  },
  apply: (plan, ctx) => {
    const out = clonePlan(plan);
    const end = { year: retirementYear(plan, ctx.startYear), month: 1 };
    for (const l of out.budget) if (l.category === 'insurance' && /\blife\b/i.test(l.label) && l.end === null) l.end = end;
    return out;
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
