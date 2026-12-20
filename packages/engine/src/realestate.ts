// Real estate, country-neutral part: mortgage amortisation and a planned sale with selling cost. The gain exclusion
// and the property-tax assessment rules are the country module's (modules/<country>/real-estate.ts); appreciation,
// insurance and maintenance are applied in the projection loop.

import type { RealEstate } from './model.js';

export interface MortgageStep {
  interest: number;
  principal: number;
  payment: number;
  balanceAfter: number;
}

export function mortgageStep(balance: number, ratePct: number, paymentMonthly: number): MortgageStep {
  if (balance <= 0) return { interest: 0, principal: 0, payment: 0, balanceAfter: 0 };
  const interest = (balance * ratePct) / 100 / 12;
  const principal = Math.min(balance, Math.max(0, paymentMonthly - interest));
  return { interest, principal, payment: interest + principal, balanceAfter: balance - principal };
}

export interface SaleResult {
  grossPrice: number;
  sellingCost: number;
  mortgagePaidOff: number;
  netProceeds: number;
  gain: number;
  taxableGain: number;
}

/** The purchase price when the household gave one as a real number above zero, else undefined (issue 90). A price of 0
 *  is the form's blank, never a price paid, so it counts as not given (issue 91). */
export function givenPurchasePrice(re: RealEstate): number | undefined {
  return typeof re.purchasePrice === 'number' && Number.isFinite(re.purchasePrice) && re.purchasePrice > 0 ? re.purchasePrice : undefined;
}

export function sellProperty(re: RealEstate, marketValue: number, mortgageBalance: number, sellingCostPct: number, exclusion: number): SaleResult {
  const sellingCost = (marketValue * sellingCostPct) / 100;
  const gain = marketValue - sellingCost - (givenPurchasePrice(re) ?? re.value);
  const taxableGain = Math.max(0, gain - (re.isPrimaryHome ? exclusion : 0));
  return {
    grossPrice: marketValue,
    sellingCost,
    mortgagePaidOff: mortgageBalance,
    netProceeds: marketValue - sellingCost - mortgageBalance,
    gain,
    taxableGain,
  };
}

/** The level monthly payment that repays `principal` over `termYears` at `ratePct` a year (Decision 87). */
export function loanPayment(principal: number, ratePct: number, termYears: number): number {
  const n = Math.round(termYears * 12);
  if (principal <= 0 || n <= 0) return 0;
  const r = ratePct / 100 / 12;
  return r === 0 ? principal / n : (principal * r) / (1 - Math.pow(1 + r, -n));
}
