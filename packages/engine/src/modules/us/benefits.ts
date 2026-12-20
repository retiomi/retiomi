// Social insurance benefits (D5): primary amount adjusted for the claim age by the pack's rules, cost-of-living
// adjustment, spousal top-up to the pack's share of the other person's primary amount where larger, survivor
// benefit at the first death. Modelling choices where the spec is silent: the COLA compounds from the start year
// (wage indexing before claiming is not modelled); the spousal top-up applies once both have claimed and is
// reduced by the claimant's own early-claim factor; the survivor benefit starts the later of the death and the
// survivor's own claim month and equals the pack's survivor share of the deceased's adjusted benefit.

import type { SocialInsuranceRules } from '@planner/packs';
import type { Person, YearMonth } from '../../model.js';
import type { UsBenefit } from './plan.js';
import { compareYearMonth, monthAtAge } from '../../time.js';

export function fullRetirementAgeMonths(rules: SocialInsuranceRules, birthYear: number): number {
  for (const row of rules.fullRetirementAge) {
    if (birthYear >= row.birthYearFrom && (row.birthYearTo === null || birthYear <= row.birthYearTo)) {
      return row.fraYears * 12 + row.fraMonths;
    }
  }
  throw new Error(`socialInsurance.fullRetirementAge has no row for birth year ${birthYear}`);
}

/** Multiplier on the primary insurance amount for claiming at `claimAge` (years, halves allowed). */
export function claimAdjustmentFactor(rules: SocialInsuranceRules, birthYear: number, claimAge: number): number {
  const fra = fullRetirementAgeMonths(rules, birthYear);
  const claim = Math.round(claimAge * 12);
  if (claim < Math.round(rules.earliestClaimAge * 12)) {
    throw new Error(`claimAge ${claimAge} is below the earliest claim age ${rules.earliestClaimAge}`);
  }
  const diff = claim - fra;
  if (diff < 0) {
    const early = -diff;
    const first = Math.min(36, early);
    const beyond = Math.max(0, early - 36);
    return 1 - (first * rules.earlyReductionPctPerMonthFirst36) / 100 - (beyond * rules.earlyReductionPctPerMonthBeyond36) / 100;
  }
  const maxCredit = Math.max(0, Math.round(rules.latestCreditAge * 12) - fra);
  return 1 + (Math.min(diff, maxCredit) * rules.delayedCreditPctPerMonth) / 100;
}

export interface BenefitEntitlement {
  personId: string;
  /** Own benefit per month in today's dollars after the claim-age adjustment. */
  ownMonthly: number;
  piaMonthly: number;
  /** The claim-age adjustment on the own benefit; the spousal top-up is reduced by it, never raised (capped at 1). */
  claimFactor: number;
  claimMonth: YearMonth;
}

export function entitlement(person: Person, si: UsBenefit | undefined, rules: SocialInsuranceRules): BenefitEntitlement | null {
  if (!si) return null;
  const factor = claimAdjustmentFactor(rules, person.birth.year, si.claimAge);
  return { personId: person.id, ownMonthly: si.piaMonthly * factor, piaMonthly: si.piaMonthly, claimFactor: factor, claimMonth: monthAtAge(person.birth, si.claimAge) };
}

export interface BenefitMonthInput {
  entitlements: (BenefitEntitlement | null)[];
  alive: boolean[];
  /** Month of death (the month after the last alive month) per person, or null while alive. */
  deathMonth: (YearMonth | null)[];
  ym: YearMonth;
  rules: SocialInsuranceRules;
}

/** Today's-dollar benefit per person for one month: own, spousal top-up, or survivor. Caller applies the COLA. */
export function benefitsForMonth(input: BenefitMonthInput): number[] {
  const { entitlements, alive, deathMonth, ym, rules } = input;
  const n = entitlements.length;
  const out: number[] = new Array<number>(n).fill(0);
  const claimed: boolean[] = entitlements.map((e) => e !== null && compareYearMonth(e.claimMonth, ym) <= 0);
  for (let i = 0; i < n; i++) {
    const e = entitlements[i] ?? null;
    if (!e || !(alive[i] ?? false) || !(claimed[i] ?? false)) continue;
    let amount = e.ownMonthly;
    const j = n === 2 ? 1 - i : -1;
    const other = j >= 0 ? (entitlements[j] ?? null) : null;
    if (other) {
      if (alive[j] ?? false) {
        if (claimed[j] ?? false) {
          const ownFactor = Math.min(1, e.claimFactor);
          const spousal = (rules.spousalMaxPctOfPrimary / 100) * other.piaMonthly * ownFactor;
          amount = Math.max(amount, spousal);
        }
      } else {
        const died = deathMonth[j] ?? null;
        if (died && compareYearMonth(died, ym) <= 0) {
          const survivor = (rules.survivorPctOfPrimary / 100) * other.ownMonthly;
          amount = Math.max(amount, survivor);
        }
      }
    }
    out[i] = amount;
  }
  return out;
}
