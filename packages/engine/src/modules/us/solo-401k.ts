// The Solo 401(k) (Decision 99): each year's employee and employer amounts from that year's self-employment profit.
// The earnings base is profit less half the self-employment tax. The employer part is up to the self-employed rate of
// that base; the employee part up to the deferral limit plus the catch-up for the owner's age at the end of the year,
// and never more than what the base leaves after the employer part. The catch-up is employee money only: the employer
// part never exceeds the combined limit less the employee's regular deferral (the part up to the deferral limit before
// any catch-up), so the catch-up adds only what the employee actually defers above that limit. The compensation ceiling is not modelled: for one plan the combined limit
// always binds first.

import type { RetirementPlanLimits } from '@planner/packs';
import { selfEmploymentTax, type SelfEmploymentRules } from '@planner/tax';
import type { SoloPlan } from './plan.js';

export interface SoloAmountsInput {
  /** The year's profit from the income the plan names, in the year's dollars. */
  profit: number;
  /** The owner's wages in the year (they use up the self-employment tax's wage base). */
  wages: number;
  /** The owner's age at the end of the year. */
  age: number;
  /** "max", or a yearly amount already in the year's dollars. */
  deferral: SoloPlan['deferral'];
  employer: SoloPlan['employer'];
  limits: RetirementPlanLimits;
  selfEmployment: SelfEmploymentRules;
}

export interface SoloAmounts {
  employee: number;
  employer: number;
  /** The employee limit for the owner's age this year, catch-up included. */
  deferralLimit: number;
  /** A typed deferral was above deferralLimit and was cut to it. */
  cut: boolean;
}

export function catchUpFor(limits: RetirementPlanLimits, age: number): number {
  if (age >= 60 && age <= 63) return limits.catchUpAge60To63;
  return age >= 50 ? limits.catchUpAge50 : 0;
}

export function soloPlanAmounts(input: SoloAmountsInput): SoloAmounts {
  const { limits } = input;
  const catchUp = catchUpFor(limits, input.age);
  const deferralLimit = limits.electiveDeferral + catchUp;
  const wanted = input.deferral === 'max' ? deferralLimit : input.deferral;
  const cut = input.deferral !== 'max' && wanted > deferralLimit + 0.005;
  if (input.profit <= 0) return { employee: 0, employer: 0, deferralLimit, cut };
  // the filing status does not enter the half deduction, which is all the base needs
  const se = selfEmploymentTax([{ profit: input.profit, wages: input.wages }], 'single', input.selfEmployment);
  const base = Math.max(0, input.profit - se.deduction);
  let employer = input.employer === 'max' ? (base * limits.selfEmployedEmployerRatePct) / 100 : 0;
  const employee = Math.max(0, Math.min(wanted, deferralLimit, base - employer));
  const regular = Math.min(employee, limits.electiveDeferral);
  employer = Math.min(employer, Math.max(0, limits.definedContributionLimit - regular));
  return { employee, employer, deferralLimit, cut };
}
