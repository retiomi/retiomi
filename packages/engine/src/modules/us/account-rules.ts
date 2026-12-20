// US account rules (Decision 64): required minimum distributions from the uniform lifetime table and the start age
// by birth year, both read from the social-insurance pack. Early-withdrawal timing is in index.ts.

import type { SocialInsuranceRules } from '@planner/packs';

export function rmdStartAge(rules: SocialInsuranceRules, birthYear: number): number {
  for (const row of rules.rmdStartAge) {
    if (birthYear >= row.birthYearFrom && (row.birthYearTo === null || birthYear <= row.birthYearTo)) return row.age;
  }
  throw new Error(`socialInsurance.rmdStartAge has no row for birth year ${birthYear}`);
}

/** Uniform lifetime divisor for the age; beyond the table's last age the last divisor applies. */
export function rmdDivisor(rules: SocialInsuranceRules, age: number): number {
  const exact = rules.rmdDivisor.find((d) => d.age === age);
  if (exact) return exact.divisor;
  const last = rules.rmdDivisor.reduce((a, b) => (a.age > b.age ? a : b));
  if (age > last.age) return last.divisor;
  throw new Error(`socialInsurance.rmdDivisor has no row for age ${age}`);
}

export function requiredDistribution(rules: SocialInsuranceRules, birthYear: number, ageThisYear: number, priorYearEndBalance: number): number {
  if (ageThisYear < rmdStartAge(rules, birthYear)) return 0;
  return priorYearEndBalance / rmdDivisor(rules, ageThisYear);
}
