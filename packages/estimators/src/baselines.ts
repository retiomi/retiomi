// Starting values for the cost-of-living and travel estimators.
//
// These are the project's own starting values, not a sourced dataset. They are round numbers for a two-adult
// household at the US national price level (index 1.00) and are always shown to the household as a draft to adjust;
// the pack price index and the household's own answers do the real work on top of them. If a sourced table from
// the licence allowlist replaces them later, it goes in a pack and the estimator cites its rows instead.

import type { BudgetCategory } from '@planner/engine';

/** Monthly spend by category, two adults, comfortable lifestyle, price index 1.00. Housing rent comes from the pack. */
export const BASELINE_MONTHLY_AT_INDEX_1: Record<Exclude<BudgetCategory, 'housing' | 'healthcare' | 'travel' | 'education' | 'familySupport'>, number> = {
  groceries: 900,
  dining: 450,
  utilities: 350,
  transport: 650,
  leisure: 450,
  insurance: 250,
  subscriptions: 90,
  gifts: 150,
  other: 200,
};

export const LIFESTYLE_MULTIPLIER = { modest: 0.8, comfortable: 1.0, generous: 1.35 } as const;
export type Lifestyle = keyof typeof LIFESTYLE_MULTIPLIER;

/** One person spends this share of the two-adult baseline. */
export const HOUSEHOLD_SIZE_FACTOR: Record<1 | 2, number> = { 1: 0.65, 2: 1 };

/** Per-night lodging for two people at rent index 1.00, by style. The style sets the baseline; no second multiplier. */
export const LODGING_PER_NIGHT_BASELINE = { hostel: 60, 'mid-range': 160, premium: 400 } as const;
export type TravelStyle = keyof typeof LODGING_PER_NIGHT_BASELINE;

/** Daily spend for two people away from home at price index 1.00, mid-range, before the style multiplier. */
export const TRAVEL_DAILY_BASELINE: Record<'groceries' | 'dining' | 'transport' | 'leisure', number> = {
  groceries: 20,
  dining: 70,
  transport: 20,
  leisure: 40,
};

/** Daily spend scales with style; lodging uses its own per-style baseline. */
export const STYLE_MULTIPLIER: Record<TravelStyle, number> = { hostel: 0.6, 'mid-range': 1.0, premium: 1.6 };

/** Cruise: cabin and meals folded into one per-night rate for two people, mid-range, times the style multiplier. */
export const CRUISE_PER_NIGHT_BASELINE = 350;

/** Days per month used to turn a monthly budget line into a daily travel figure. */
export const DAYS_PER_MONTH = 365 / 12;
