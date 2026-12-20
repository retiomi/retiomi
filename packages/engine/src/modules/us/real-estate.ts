// US real-estate rules (Decision 64): property tax by the pack rule, with assessment caps where a state has them,
// and the primary-home gain exclusion. Choices where the spec is silent: an explicit propertyTaxAnnual override is
// today's dollars and grows with general inflation; the gain exclusion comes from the national tax table when it
// carries one and otherwise from the constant below (US law since 1997, unindexed).

import type { FilingStatus, PropertyTaxRule, TaxYear } from '@planner/packs';
import type { RealEstate } from '../../model.js';
import type { PropertyTaxBasis } from '../../output.js';
import { compound } from '../../inflation.js';
import { givenPurchasePrice } from '../../realestate.js';

export const DEFAULT_PRIMARY_HOME_GAIN_EXCLUSION: Record<FilingStatus, number> = {
  marriedJoint: 500_000,
  single: 250_000,
  marriedSeparate: 250_000,
  headOfHousehold: 250_000,
};

/** Assessed value under the pack rule for a given year of ownership. */
export function assessedValue(re: RealEstate, rule: PropertyTaxRule, marketValue: number, year: number, capPct: number | undefined): number {
  const price = givenPurchasePrice(re);
  // no purchase price: the uncapped assessment, the cautious figure (issue 90)
  if (rule.assessment === 'market-value' || price === undefined) return marketValue;
  const years = re.purchaseDate ? Math.max(0, year - re.purchaseDate.year) : 0;
  const cap = capPct ?? 0;
  return Math.min(marketValue, price * compound(cap, years));
}

/** Which rule the figure comes from (issue 109). A price with no date is its own case: the arithmetic above treats the
 *  home as bought this year, which is right only for a recent purchase, so the household is asked for the date. */
export function propertyTaxBasisOf(re: RealEstate, rule: PropertyTaxRule): PropertyTaxBasis {
  if (re.propertyTaxAnnual !== undefined) return 'typed';
  if (rule.assessment === 'market-value') return 'market-value';
  if (givenPurchasePrice(re) === undefined) return 'uncapped-no-price';
  return re.purchaseDate ? 'capped' : 'price-without-date';
}

export function propertyTaxAnnual(re: RealEstate, rule: PropertyTaxRule | null, ratePct: number, capPct: number | undefined, marketValue: number, year: number, generalFactor: number): { amount: number; basis: PropertyTaxBasis } {
  if (re.propertyTaxAnnual !== undefined) return { amount: re.propertyTaxAnnual * generalFactor, basis: 'typed' };
  if (!rule) throw new Error(`realEstate.${re.id}: no propertyTaxAnnual and no housing.propertyTax rule for location "${re.locationId}"`);
  return { amount: (assessedValue(re, rule, marketValue, year, capPct) * ratePct) / 100, basis: propertyTaxBasisOf(re, rule) };
}

export function primaryHomeGainExclusion(filing: FilingStatus, federal: TaxYear): number {
  return federal.primaryHomeGainExclusion?.[filing] ?? DEFAULT_PRIMARY_HOME_GAIN_EXCLUSION[filing];
}
