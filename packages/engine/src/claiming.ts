// The claiming explorer (Decision 79): the plan run at every whole claiming age from the earliest the household can
// still choose to 70 for each person with a benefit, alone or as a couple's grid, with each combination's estate,
// lifetime benefits and lifetime taxes in today's dollars, each person's break-even age between claiming earliest and
// latest, and the chance of lasting for the current choice and the two highest combinations. The engine computes and
// names the highest by each measure; it never calls a combination better, and choosing one is the household's edit.

import type { Pack } from '@planner/packs';
import { planModules, type CountryModule } from './country.js';
import { lifetimeFigures } from './lifetime.js';
import type { ForecastBand, Id, Plan } from './model.js';
import { COUNTRY_MODULES } from './modules/index.js';
import { runMonteCarlo } from './monte-carlo.js';
import type { Projection } from './output.js';
import { checkPlan, runProjection } from './projection.js';
import { compareYearMonth, monthAtAge } from './time.js';

export const EARLIEST_CLAIM_AGE = 62;
export const LATEST_CLAIM_AGE = 70;

export interface ClaimingPerson {
  id: Id;
  label: string;
  /** The ages offered, ascending: whole years from the earliest still open to 70, plus the plan's own age if between. */
  ages: number[];
  current: number;
}

export interface ClaimingCell {
  /** Claim age per person, in the order of `people`. */
  ages: number[];
  key: string;
  netWorthToday: number;
  benefitsToday: number;
  taxesToday: number;
  depletionYear: number | null;
  /** Estate and lifetime benefits against the plan's current ages, today's dollars (zero for the current cell). */
  netWorthVsCurrentToday: number;
  benefitsVsCurrentToday: number;
  /** The same four in future dollars: estate in the plan's last year's dollars, lifetime benefits summed as paid. */
  netWorthFuture: number;
  benefitsFuture: number;
  netWorthVsCurrentFuture: number;
  benefitsVsCurrentFuture: number;
}

export interface BreakEven {
  personId: Id;
  early: number;
  late: number;
  /** The person's age in the first year the later claim has paid the household more in total, today's dollars; null
   *  when it never does within the plan. The other person's age stays at the plan's. */
  age: number | null;
  year: number | null;
}

export interface ClaimingExploration {
  people: ClaimingPerson[];
  cells: ClaimingCell[];
  currentKey: string;
  /** Keys of the combinations with the highest estate and the highest lifetime benefits (the engine's figures). */
  highestNetWorthKey: string;
  highestBenefitsKey: string;
  breakEven: BreakEven[];
  /** Chance savings last, for the current choice and the two highest combinations, on the plan's own draws. */
  chances: { key: string; successRatePct: number }[];
  paths: number;
  /** The plan's last year, the year of the future-dollar estate figures. */
  endYear: number;
}

export const claimKey = (ages: readonly number[]): string => ages.join('|');

function withAges(plan: Plan, modules: readonly CountryModule[], people: readonly ClaimingPerson[], ages: readonly number[]): Plan {
  const byId = new Map(people.map((p, i) => [p.id, ages[i]!] as const));
  return modules.reduce((out, m) => m.plan.withClaimAges(out, byId), plan);
}

function benefitsByYear(proj: Projection): number[] {
  return proj.years.map((y) => y.incomeBySource.socialInsurance / y.deflator);
}

/**
 * Explore claiming ages. Only people with a benefit whose chosen claim is still ahead are explored; a person who has
 * already claimed keeps their age. Returns null when nobody has a choice left.
 */
export function exploreClaiming(
  plan: Plan,
  packs: Record<string, Pack>,
  o: { band: ForecastBand; startYear: number; paths: number; seed: number },
): ClaimingExploration | null {
  // eligibility below reads birth dates, and a person skipped there is never projected (issue 143)
  checkPlan(plan);
  const open = { year: o.startYear, month: 1 };
  const people: ClaimingPerson[] = [];
  const modules = planModules(COUNTRY_MODULES, plan);
  const benefits = modules.flatMap((m) => m.plan.benefits(plan));
  for (const p of plan.household.people) {
    const si = benefits.find((b) => b.personId === p.id);
    if (!si || compareYearMonth(monthAtAge(p.birth, si.claimAge), open) < 0) continue;
    const ages: number[] = [];
    for (let a = EARLIEST_CLAIM_AGE; a <= LATEST_CLAIM_AGE; a++) if (compareYearMonth(monthAtAge(p.birth, a), open) >= 0) ages.push(a);
    if (!ages.includes(si.claimAge)) ages.push(si.claimAge);
    ages.sort((a, b) => a - b);
    people.push({ id: p.id, label: p.label, ages, current: si.claimAge });
  }
  if (people.length === 0) return null;

  const combos: number[][] = people.length === 1 ? people[0]!.ages.map((a) => [a]) : people[0]!.ages.flatMap((a) => people[1]!.ages.map((b) => [a, b]));
  const runs = new Map<string, Projection>();
  const cells: ClaimingCell[] = combos.map((ages) => {
    const proj = runProjection(withAges(plan, modules, people, ages), packs, { band: o.band, startYear: o.startYear, lean: true });
    const key = claimKey(ages);
    runs.set(key, proj);
    const f = lifetimeFigures(proj);
    return { ages, key, netWorthToday: f.netWorth.today, benefitsToday: benefitsByYear(proj).reduce((s, v) => s + v, 0), taxesToday: f.taxes.today, depletionYear: proj.headline.depletionYear, netWorthVsCurrentToday: 0, benefitsVsCurrentToday: 0, netWorthFuture: f.netWorth.future, benefitsFuture: proj.years.reduce((s, y) => s + y.incomeBySource.socialInsurance, 0), netWorthVsCurrentFuture: 0, benefitsVsCurrentFuture: 0 };
  });
  const currentKey = claimKey(people.map((p) => p.current));
  const current = cells.find((c) => c.key === currentKey)!;
  for (const c of cells) {
    c.netWorthVsCurrentToday = c.netWorthToday - current.netWorthToday;
    c.benefitsVsCurrentToday = c.benefitsToday - current.benefitsToday;
    c.netWorthVsCurrentFuture = c.netWorthFuture - current.netWorthFuture;
    c.benefitsVsCurrentFuture = c.benefitsFuture - current.benefitsFuture;
  }
  const top = (pick: (c: ClaimingCell) => number) => cells.reduce((best, c) => (pick(c) > pick(best) ? c : best)).key;
  const highestNetWorthKey = top((c) => c.netWorthToday);
  const highestBenefitsKey = top((c) => c.benefitsToday);

  const breakEven: BreakEven[] = people.map((p, i) => {
    const early = p.ages[0]!;
    const late = p.ages[p.ages.length - 1]!;
    const agesWith = (a: number) => people.map((q, j) => (j === i ? a : q.current));
    const e = runs.get(claimKey(agesWith(early)));
    const l = runs.get(claimKey(agesWith(late)));
    if (!e || !l || early === late) return { personId: p.id, early, late, age: null, year: null };
    const be = benefitsByYear(e);
    const bl = benefitsByYear(l);
    let ce = 0;
    let cl = 0;
    let seenGap = false;
    for (let k = 0; k < be.length; k++) {
      ce += be[k]!;
      cl += bl[k]!;
      if (ce - cl > 1) seenGap = true;
      if (seenGap && cl >= ce) {
        const row = l.years[k]!;
        return { personId: p.id, early, late, age: row.ages[p.id] ?? null, year: row.year };
      }
    }
    return { personId: p.id, early, late, age: null, year: null };
  });

  const chanceKeys = [...new Set([currentKey, highestNetWorthKey, highestBenefitsKey])];
  const chances = chanceKeys.map((key) => {
    const ages = cells.find((c) => c.key === key)!.ages;
    const mc = runMonteCarlo(withAges(plan, modules, people, ages), packs, { band: o.band, paths: o.paths, seed: o.seed, startYear: o.startYear });
    return { key, successRatePct: mc.successRatePct };
  });

  return { people, cells, currentKey, highestNetWorthKey, highestBenefitsKey, breakEven, chances, paths: o.paths, endYear: runs.get(currentKey)!.endYear };
}
