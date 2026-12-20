// Downsize: sell the primary home now, buy a home at 60% of its value, bank the difference. Priced as if done in
// the first month, like every lever's standard move; a household that means to do it later writes the sale and a
// planned purchase (Decision 87) into the plan. Selling cost 6%; the new home keeps the old one's insurance and
// maintenance assumptions scaled to its value, and a property tax the household typed, scaled the same way (a
// location with no property tax rule has no other source for it). A home not bought yet (Decision 87) is not the
// primary home these levers sell.

import { clonePlan, landingAccountId, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Plan, RealEstate } from '../../../model.js';

export const DOWNSIZE_SHARE = 0.6;
export const SELLING_COST_PCT = 6;

export function primaryHome(plan: Plan): RealEstate | undefined {
  return plan.realEstate.find((r) => r.isPrimaryHome && !r.plannedSale && !r.plannedPurchase);
}

export const entry: LeverEntry = {
  id: 'housing.downsize',
  group: 'housing',
  label: 'Downsize to a home worth 60% of today\'s',
  description: 'Sell the home now, buy at 60% of its value, invest the difference.',
  reversibility: 'irreversible',
  effort: 'life-change',
  exclusiveGroup: 'home',
  applies: (plan) => {
    const h = primaryHome(plan);
    return h ? `primary home "${h.label}" is owned` : null;
  },
  apply: (plan, ctx) => {
    const h = primaryHome(plan);
    if (!h) return plan;
    const out = clonePlan(plan);
    const home = out.realEstate.find((r) => r.id === h.id) as RealEstate;
    const when = { year: ctx.startYear, month: 1 };
    const to = landingAccountId(out);
    home.plannedSale = { when, proceedsToAccountId: to, sellingCostPct: SELLING_COST_PCT };
    const price = h.value * DOWNSIZE_SHARE;
    const smaller: RealEstate = {
      id: `${h.id}:downsized`,
      label: `${h.label} (downsized)`,
      locationId: h.locationId,
      value: price,
      purchasePrice: price,
      purchaseDate: when,
      isPrimaryHome: true,
    };
    if (h.propertyTaxAnnual !== undefined) smaller.propertyTaxAnnual = h.propertyTaxAnnual * DOWNSIZE_SHARE;
    if (h.insuranceAnnual !== undefined) smaller.insuranceAnnual = h.insuranceAnnual * DOWNSIZE_SHARE;
    if (h.maintenancePctOfValue !== undefined) smaller.maintenancePctOfValue = h.maintenancePctOfValue;
    if (h.appreciationCategory !== undefined) smaller.appreciationCategory = h.appreciationCategory;
    out.realEstate.push(smaller);
    out.oneTime.push({ id: `lever:downsize:${h.id}`, label: 'buy the downsized home', amount: price, when, category: 'housing', fromAccountId: to });
    return out;
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
