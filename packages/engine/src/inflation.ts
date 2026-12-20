// Per-category inflation compounding from the start year (D5: "Inflation compounds yearly per category").
// Preset resolution (D3, Decision 12): "official" applies the profile's headline general rate to every category,
// "lived" takes every category rate from the pack's livedPreset and fails loudly when one is missing,
// "custom" uses the typed table. The lived deflator always compounds at the pack's lived general rate so the two
// deflators can be shown side by side whatever preset the scenario runs on.

import type { Basis, InflationCategory, Resolver } from '@planner/packs';
import type { InflationProfile } from './model.js';

export const INFLATION_CATEGORIES: readonly InflationCategory[] = [
  'general',
  'housing',
  'healthcare',
  'food',
  'insurance',
  'utilities',
  'travel',
  'education',
  'leisure',
  'transport',
];

export interface InflationTable {
  preset: InflationProfile['preset'];
  /** Percent per year by category, the rates this scenario compounds with. */
  ratesPct: Record<InflationCategory, number>;
  /** The lived preset's general rate, for the second deflator (D5). */
  livedGeneralPct: number;
  basis: Basis[];
}

export class InflationPresetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InflationPresetError';
  }
}

export function resolveInflation(profile: InflationProfile, resolver: Resolver, homeLocationId: string): InflationTable {
  const basis: Basis[] = [];
  const lived = resolver.inflationLived(homeLocationId);
  if (!lived) {
    throw new InflationPresetError(`inflation.livedPreset missing for location "${homeLocationId}" (needed for the lived deflator)`);
  }
  basis.push(lived.basis);
  const livedGeneral = lived.value.general;
  if (livedGeneral === undefined) {
    throw new InflationPresetError(`inflation.livedPreset.general missing in pack "${lived.basis.packId}"`);
  }
  let ratesPct: Record<InflationCategory, number>;
  if (profile.preset === 'custom') {
    ratesPct = { ...profile.ratesPct };
  } else if (profile.preset === 'official') {
    const g = profile.ratesPct.general;
    ratesPct = Object.fromEntries(INFLATION_CATEGORIES.map((c) => [c, g])) as Record<InflationCategory, number>;
  } else {
    const rates: Partial<Record<InflationCategory, number>> = {};
    for (const c of INFLATION_CATEGORIES) {
      const r = lived.value[c];
      if (r === undefined) throw new InflationPresetError(`inflation.livedPreset.${c} missing in pack "${lived.basis.packId}"`);
      rates[c] = r;
    }
    ratesPct = rates as Record<InflationCategory, number>;
  }
  return { preset: profile.preset, ratesPct, livedGeneralPct: livedGeneral, basis };
}

/** (1 + r/100)^years */
export function compound(ratePct: number, years: number): number {
  return Math.pow(1 + ratePct / 100, years);
}

/** The monthly rate that compounds to an annual rate. */
export function monthlyRate(annualPct: number): number {
  return compound(annualPct, 1 / 12) - 1;
}

/** Factor for every category for a given year, computed once per year. */
export function yearFactors(table: InflationTable, startYear: number, year: number): Record<InflationCategory, number> {
  const years = year - startYear;
  const out = {} as Record<InflationCategory, number>;
  for (const c of INFLATION_CATEGORIES) out[c] = compound(table.ratesPct[c], years);
  return out;
}

/** General deflator for the year: today's dollars = future / deflator. */
export function generalDeflator(table: InflationTable, startYear: number, year: number): number {
  return compound(table.ratesPct.general, year - startYear);
}

export function livedDeflator(table: InflationTable, startYear: number, year: number): number {
  return compound(table.livedGeneralPct, year - startYear);
}
