// Retire two years earlier: the mirror of retire-later. Applies while someone is still working and the earlier
// date still falls after the start of the projection.

import { type CatalogueModule, type LeverEntry } from '../../index.js';
import { compareYearMonth } from '../../../time.js';
import { shiftRetirement, stillWorking } from './retire-later.js';

export const entry: LeverEntry = {
  id: 'time.retire-earlier',
  group: 'time-and-work',
  label: 'Retire two years earlier',
  description: 'Every retirement date moves in two years and work income stops two years sooner.',
  reversibility: 'reversible',
  effort: 'life-change',
  exclusiveGroup: 'retirement-date',
  applies: (plan, ctx) => {
    if (!stillWorking(plan, ctx.startYear)) return null;
    const ok = plan.household.people.every((p) => compareYearMonth(p.retirement, { year: ctx.startYear + 2, month: 1 }) >= 0);
    return ok ? 'someone is still working and could stop two years sooner' : null;
  },
  apply: (plan, ctx) => shiftRetirement(plan, -24, ctx.startYear),
};

export const module: CatalogueModule = { entries: () => [entry] };
