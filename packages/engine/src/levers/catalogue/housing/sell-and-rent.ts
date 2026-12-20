// Sell the primary home now and rent at the pack's median two-bedroom rent for the home location.

import { clonePlan, landingAccountId, type CatalogueModule, type LeverContext, type LeverEntry } from '../../index.js';
import type { Plan, RealEstate } from '../../../model.js';
import { primaryHome, SELLING_COST_PCT } from './downsize.js';

export function medianRent2br(plan: Plan, ctx: LeverContext): number | null {
  const housing = ctx.resolver.housing(plan.household.homeLocationId);
  const rent = housing?.value.medianRentByBedrooms?.['2']?.value;
  return rent === undefined ? null : rent;
}

export const entry: LeverEntry = {
  id: 'housing.sell-and-rent',
  group: 'housing',
  label: 'Sell the home and rent',
  description: 'Sell now, invest the proceeds, rent a two-bedroom home at the local median.',
  reversibility: 'irreversible',
  effort: 'life-change',
  exclusiveGroup: 'home',
  applies: (plan, ctx) => {
    const h = primaryHome(plan);
    if (!h) return null;
    return medianRent2br(plan, ctx) === null ? null : `primary home "${h.label}" is owned and the pack has a median rent`;
  },
  apply: (plan, ctx) => {
    const h = primaryHome(plan);
    const rent = medianRent2br(plan, ctx);
    if (!h || rent === null) return plan;
    const out = clonePlan(plan);
    const home = out.realEstate.find((r) => r.id === h.id) as RealEstate;
    const when = { year: ctx.startYear, month: 1 };
    home.plannedSale = { when, proceedsToAccountId: landingAccountId(out), sellingCostPct: SELLING_COST_PCT };
    out.budget.push({ id: 'lever:rent', category: 'housing', label: 'rent (median two-bedroom)', amount: rent, frequency: 'monthly', essential: true, deductible: false, start: when, end: null, scope: 'home' });
    return out;
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
