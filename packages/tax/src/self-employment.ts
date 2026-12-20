// Self-employment tax (Decision 99). Per person: the net-earnings share of profit is taxed at the social security rate
// up to the year's wage base less that person's wages, and at the Medicare rate on all of it. Then the Additional
// Medicare Tax on the household's net earnings above the return's threshold less everyone's wages (the federal form
// works on the return, not the person). Half of the social security and Medicare parts comes off income before tax;
// the additional part does not. Not modelled: the floor below which no tax is due, and a loss offsetting a spouse's
// profit (a loss earns nothing here).

import type { FilingStatus, RetirementPlanLimits, TaxYear, TaxesFile } from '@planner/packs';

/** The self-employment law of one year, with the wage base already in that year's dollars. */
export interface SelfEmploymentRules {
  netEarningsPct: number;
  socialSecurityRatePct: number;
  medicareRatePct: number;
  wageBase: number;
  additionalRatePct: number;
  /** The Additional Medicare Tax threshold by filing status, fixed in law. */
  additionalThreshold: Record<FilingStatus, number>;
}

/** One person's year: net self-employment profit and wages. */
export interface PersonEarnings {
  profit: number;
  wages: number;
}

export interface SelfEmploymentTaxResult {
  socialSecurity: number;
  medicare: number;
  additional: number;
  tax: number;
  /** Half of the social security and Medicare parts, taken off income before tax. */
  deduction: number;
}

function compound(ratePct: number, years: number): number {
  return Math.pow(1 + ratePct / 100, years);
}

/** The latest table row at or before the year that carries the section, and the index factor from that row's year:
 *  general inflation after it when the file says its figures are indexed, else 1. Null when no row carries it. */
export function latestSection<K extends keyof TaxYear>(file: TaxesFile, year: number, generalInflationPct: number, key: K): { value: NonNullable<TaxYear[K]>; year: number; index: number } | null {
  let best: TaxYear | null = null;
  for (const row of file.years) if (row.year <= year && row[key] !== undefined && (best === null || row.year > best.year)) best = row;
  if (best === null) return null;
  const index = year > best.year && file.indexBracketsAfterLastYear ? compound(generalInflationPct, year - best.year) : 1;
  return { value: best[key] as NonNullable<TaxYear[K]>, year: best.year, index };
}

/** The year's self-employment rules from the national table; null when no row up to the year carries them. */
export function selectSelfEmploymentRules(file: TaxesFile, year: number, generalInflationPct: number): SelfEmploymentRules | null {
  const se = latestSection(file, year, generalInflationPct, 'selfEmploymentTax');
  const extra = latestSection(file, year, generalInflationPct, 'additionalMedicareTax');
  if (!se || !extra) return null;
  return {
    netEarningsPct: se.value.netEarningsPct,
    socialSecurityRatePct: se.value.socialSecurityRatePct,
    medicareRatePct: se.value.medicareRatePct,
    wageBase: se.value.wageBase * se.index,
    additionalRatePct: extra.value.rate,
    additionalThreshold: { ...extra.value.threshold },
  };
}

/** The year's 401(k) limits from the national table, in that year's dollars; null when no row up to it carries them. */
export function selectPlanLimits(file: TaxesFile, year: number, generalInflationPct: number): RetirementPlanLimits | null {
  const s = latestSection(file, year, generalInflationPct, 'retirementPlanLimits');
  if (!s) return null;
  const i = s.index;
  const v = s.value;
  return { ...v, electiveDeferral: v.electiveDeferral * i, catchUpAge50: v.catchUpAge50 * i, catchUpAge60To63: v.catchUpAge60To63 * i, definedContributionLimit: v.definedContributionLimit * i };
}

export function selfEmploymentTax(people: readonly PersonEarnings[], filing: FilingStatus, rules: SelfEmploymentRules): SelfEmploymentTaxResult {
  let socialSecurity = 0;
  let medicare = 0;
  let net = 0;
  let wages = 0;
  for (const p of people) {
    wages += Math.max(0, p.wages);
    const earnings = (Math.max(0, p.profit) * rules.netEarningsPct) / 100;
    if (earnings <= 0) continue;
    net += earnings;
    const room = Math.max(0, rules.wageBase - Math.max(0, p.wages));
    socialSecurity += (Math.min(earnings, room) * rules.socialSecurityRatePct) / 100;
    medicare += (earnings * rules.medicareRatePct) / 100;
  }
  const threshold = Math.max(0, rules.additionalThreshold[filing] - wages);
  const additional = (Math.max(0, net - threshold) * rules.additionalRatePct) / 100;
  return { socialSecurity, medicare, additional, tax: socialSecurity + medicare + additional, deduction: (socialSecurity + medicare) / 2 };
}
