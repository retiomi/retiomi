// Budget lines per month (D5 ledger rule, Decisions 5, 6, 17). A follows-me line is repriced by
// priceIndex(location) / priceIndex(home) for the month's location; home and everywhere lines are unchanged;
// an itinerary month suppresses follows-me lines and carries the legs' cost under "travel" instead.

import type { PriceCategory, Resolver, Basis } from '@planner/packs';
import type { BudgetCategory, BudgetLine, Itinerary, YearMonth } from './model.js';
import { inRange } from './time.js';

/** Which pack price index reprices each budget category when it follows the household. */
export const BUDGET_TO_PRICE: Record<BudgetCategory, PriceCategory> = {
  housing: 'housingRent2br',
  utilities: 'utilities',
  groceries: 'groceries',
  dining: 'dining',
  transport: 'localTransport',
  healthcare: 'healthcareOop',
  insurance: 'overall',
  leisure: 'leisure',
  travel: 'overall',
  education: 'overall',
  gifts: 'overall',
  subscriptions: 'overall',
  familySupport: 'overall',
  other: 'overall',
};

export const BUDGET_CATEGORIES: readonly BudgetCategory[] = [
  'housing',
  'utilities',
  'groceries',
  'dining',
  'transport',
  'healthcare',
  'insurance',
  'leisure',
  'travel',
  'education',
  'gifts',
  'subscriptions',
  'familySupport',
  'other',
];

export function emptyByCategory(): Record<BudgetCategory, number> {
  const out = {} as Record<BudgetCategory, number>;
  for (const c of BUDGET_CATEGORIES) out[c] = 0;
  return out;
}

/** Today's-dollar monthly amount of a line in a month, 0 outside its range. */
export function lineMonthlyAmount(line: BudgetLine, ym: YearMonth): number {
  if (!inRange(ym, line.start, line.end)) return 0;
  return line.frequency === 'monthly' ? line.amount : line.amount / 12;
}

/** priceIndex(location) / priceIndex(home) for every category; fails loudly when either index is missing. */
export function priceRatios(resolver: Resolver, locationId: string, homeLocationId: string, basisOut: Basis[]): Record<BudgetCategory, number> {
  const out = {} as Record<BudgetCategory, number>;
  for (const c of BUDGET_CATEGORIES) {
    const p = BUDGET_TO_PRICE[c];
    const there = resolver.require<number>(locationId, `prices.${p}`);
    const home = resolver.require<number>(homeLocationId, `prices.${p}`);
    basisOut.push(there.basis, home.basis);
    out[c] = there.value / home.value;
  }
  return out;
}

/** Whole-trip cost by category in today's dollars: lodging and transport under travel, daily spend by its category. */
export function itineraryCostByCategory(it: Itinerary): Record<BudgetCategory, number> {
  const out = emptyByCategory();
  for (const leg of it.legs) {
    out.travel += leg.nights * leg.lodgingPerNight + leg.transportToNext;
    for (const [cat, perDay] of Object.entries(leg.dailySpend) as [BudgetCategory, number][]) {
      out[cat] += perDay * leg.nights;
    }
  }
  return out;
}

export function itineraryTotalToday(it: Itinerary): number {
  let sum = 0;
  for (const v of Object.values(itineraryCostByCategory(it))) sum += v;
  return sum;
}
