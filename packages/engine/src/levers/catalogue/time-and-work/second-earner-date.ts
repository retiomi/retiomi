// The second earner (the lower work income) works two years longer while the first retires as planned.

import { type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';
import { shiftRetirement, workToRetireFrom } from './retire-later.js';

export function secondEarner(plan: Plan, startYear: number): Plan['household']['people'][number] | null {
  if (plan.household.people.length < 2) return null;
  const totals = plan.household.people.map((p) => ({
    p,
    total: workToRetireFrom(plan, startYear, p.id).reduce((s, w) => s + w.amountPerYear, 0),
  }));
  const working = totals.filter((t) => t.total > 0);
  if (working.length < 2) return null;
  working.sort((a, b) => a.total - b.total);
  return working[0]!.p;
}

export const entry: LeverEntry = {
  id: 'time.second-earner-date',
  group: 'time-and-work',
  label: 'Second earner works two years longer',
  description: 'The person with the lower work income retires two years later; the other as planned.',
  reversibility: 'reversible',
  effort: 'life-change',
  exclusiveGroup: 'retirement-date',
  applies: (plan, ctx) => {
    const p = secondEarner(plan, ctx.startYear);
    return p ? `${p.label} is the second earner` : null;
  },
  apply: (plan, ctx) => {
    const p = secondEarner(plan, ctx.startYear);
    if (!p) return plan;
    return shiftRetirement(plan, 24, ctx.startYear, p.id);
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
