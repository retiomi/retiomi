// The employee's payroll tax on wages (Decision 101). Per person: the social security rate on wages up to the year's
// wage base, and the Medicare rate on all wages. The wage base is the one social security uses for self-employment too;
// a shipped-pack test holds the two sections' bases equal. Not deductible; pre-tax contributions
// do not lower the wages it reads. Not modelled: the employer's share, state payroll taxes, and the refund when two
// employers together withhold past the base (one person's wages are one employer's).

import type { TaxesFile } from '@planner/packs';
import { latestSection } from './self-employment.js';

/** The payroll law of one year, with the wage base already in that year's dollars. */
export interface PayrollRules {
  socialSecurityRatePct: number;
  medicareRatePct: number;
  wageBase: number;
}

export interface PayrollTaxResult {
  socialSecurity: number;
  medicare: number;
  tax: number;
}

/** The year's payroll rules from the national table; null when no row up to the year carries the section. */
export function selectPayrollRules(file: TaxesFile, year: number, generalInflationPct: number): PayrollRules | null {
  const p = latestSection(file, year, generalInflationPct, 'payrollTax');
  if (!p) return null;
  return { socialSecurityRatePct: p.value.socialSecurityRatePct, medicareRatePct: p.value.medicareRatePct, wageBase: p.value.wageBase * p.index };
}

/** Each person's wages in `byPerson`; any of `total` they do not account for is taxed as one more person's. */
export function payrollTax(total: number, byPerson: readonly number[], rules: PayrollRules): PayrollTaxResult {
  const people = byPerson.map((w) => Math.max(0, w));
  const rest = Math.max(0, total - people.reduce((s, w) => s + w, 0));
  if (rest > 0) people.push(rest);
  let socialSecurity = 0;
  let medicare = 0;
  for (const w of people) {
    socialSecurity += (Math.min(w, rules.wageBase) * rules.socialSecurityRatePct) / 100;
    medicare += (w * rules.medicareRatePct) / 100;
  }
  return { socialSecurity, medicare, tax: socialSecurity + medicare };
}
