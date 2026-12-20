// Guardrails set beside the plan (Decision 106, issue 167): the plan as set and its counterpart (the same plan with
// guardrails added, or with its guardrails taken off) run on one set of Monte Carlo draws, each path drawn once and
// both plans run on it. Every figure comes from guardrailFigures, a pure function of per-path rows, so a hand-made
// set of paths checks the arithmetic to the digit. It is a report: it never changes the plan, never calls either plan
// better, and the plan's own Monte Carlo is not rerun.

import type { Pack } from '@planner/packs';
import { hasGuardrails, withGuardrails, withoutGuardrails } from './downturn.js';
import { yearSpending } from './lifetime.js';
import type { ForecastBand, Plan } from './model.js';
import { checkMonteCarloInputs, createDraws, MonteCarloError } from './monte-carlo.js';
import { checkPlan, runProjection } from './projection.js';
import { longevityYear, retirementYear } from './time.js';

/** Which plan the counterpart is, so the app can name it in words. */
export type GuardrailCounterpart =
  /** Decision 76's guardrails at their defaults on optional spending from the later retirement. */
  | 'guardrailsAdded'
  /** The plan's own spend-down with Decision 85's guardrail at its defaults. */
  | 'spendDownGuardrailAdded'
  /** Each guardrails phase read as the budget as written. */
  | 'guardrailsRemoved'
  /** The plan's own spend-down without its guardrail. */
  | 'spendDownGuardrailRemoved';

/** One simulated path of one plan: when its savings ran out, and each year's spending and optional-spending level. */
export interface GuardrailPath {
  /** The year savings ran out, or null when they last the whole plan. */
  depletionYear: number | null;
  /** Every year of the plan, in order. Spending is budget, healthcare and one-time costs in general today's dollars. */
  years: { year: number; spendingToday: number; optionalPct: number }[];
}

/** The report's figures for one plan. */
export interface GuardrailFigures {
  /** Share of paths on which savings last, read over the whole plan as the plan's Monte Carlo reads it. */
  successRatePct: number;
  /** Spending by retirement year across paths, today's dollars. */
  spendingByYear: { year: number; p10: number; p50: number; p90: number }[];
  /** Share of paths with at least one retirement year of optional spending below 100%. */
  cutSharePct: number;
  /** Among paths with a cut: the median number of years below 100% (the lower middle value). Null when none has a cut. */
  medianYearsCut: number | null;
  /** Among paths with a cut: the median first year below 100% (the lower middle value). Null when none has a cut. */
  medianFirstCutYear: number | null;
  /** Among paths with a cut: the median of each path's lowest level. Null when none has a cut. */
  medianLowestPct: number | null;
  /** Among paths with a cut: the lowest level any path reaches. Null when none has a cut. */
  lowestPct: number | null;
  /** The median across paths of spending summed over the retirement years, today's dollars. */
  lifetimeSpendingToday: number;
}

export interface GuardrailExploration {
  /** Why figures are missing: no optional budget line (nothing at all is reported), or nobody retires before the plan
   *  ends (the two chances only). Null when the report is whole. */
  reason: 'noOptionalSpending' | 'noRetirementYears' | null;
  /** Null only when there is no optional budget line. */
  counterpart: GuardrailCounterpart | null;
  /** The first retirement year (the January after the later retirement, or the plan's first year). */
  retirementYear: number;
  endYear: number;
  paths: number;
  seed: number;
  /** The two chances, the plan's first; null only when there is no optional budget line. */
  chances: { planPct: number; counterpartPct: number } | null;
  /** The plan as set; null unless the report is whole. */
  plan: GuardrailFigures | null;
  /** The counterpart; null unless the report is whole. */
  other: GuardrailFigures | null;
  /** The counterpart's median lifetime spending less the plan's: a difference of medians. Null unless whole. */
  lifetimeDifferenceToday: number | null;
}

const share = (count: number, of: number): number => (100 * count) / of;
const lowerMiddle = (sorted: number[]): number => sorted[Math.floor((sorted.length - 1) / 2)] as number;
const ascending = (a: number, b: number): number => a - b;

/** A percentile of a sorted sample, a point between the two nearest values as the plan's Monte Carlo takes it, written
 *  so that it never leaves the two values it sits between: with the shared `percentile`, two equal neighbours could
 *  give a 10th percentile one rounding step above the median. */
function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) throw new MonteCarloError('percentile of an empty sample');
  const pos = (p / 100) * (sorted.length - 1);
  const lo = sorted[Math.floor(pos)] as number;
  const hi = sorted[Math.min(sorted.length - 1, Math.floor(pos) + 1)] as number;
  return Math.min(hi, lo + (hi - lo) * (pos - Math.floor(pos)));
}

/** Share of paths on which savings last the whole plan. */
export function guardrailSuccessRatePct(paths: readonly GuardrailPath[]): number {
  if (paths.length === 0) throw new MonteCarloError('the guardrails report needs at least one path');
  return share(paths.filter((p) => p.depletionYear === null).length, paths.length);
}

/**
 * The figures for one plan from its paths. The chance is read over the whole plan; everything else over the years from
 * `firstRetirementYear` on, every path counted whether or not its savings run out.
 */
export function guardrailFigures(paths: readonly GuardrailPath[], firstRetirementYear: number): GuardrailFigures {
  const successRatePct = guardrailSuccessRatePct(paths);
  const retired = paths.map((p) => p.years.filter((y) => y.year >= firstRetirementYear));
  const years = (retired[0] ?? []).map((y) => y.year);
  const spendingByYear = years.map((year, i) => {
    const s = retired.map((rows) => (rows[i] as { spendingToday: number }).spendingToday).sort(ascending);
    return { year, p10: percentile(s, 10), p50: percentile(s, 50), p90: percentile(s, 90) };
  });
  const cut = retired.map((rows) => rows.filter((y) => y.optionalPct < 100)).filter((rows) => rows.length > 0);
  const lowest = cut.map((rows) => Math.min(...rows.map((y) => y.optionalPct))).sort(ascending);
  const lifetime = retired.map((rows) => rows.reduce((s, y) => s + y.spendingToday, 0)).sort(ascending);
  return {
    successRatePct,
    spendingByYear,
    cutSharePct: share(cut.length, paths.length),
    medianYearsCut: cut.length ? lowerMiddle(cut.map((rows) => rows.length).sort(ascending)) : null,
    medianFirstCutYear: cut.length ? lowerMiddle(cut.map((rows) => (rows[0] as { year: number }).year).sort(ascending)) : null,
    medianLowestPct: cut.length ? percentile(lowest, 50) : null,
    lowestPct: cut.length ? (lowest[0] as number) : null,
    lifetimeSpendingToday: percentile(lifetime, 50),
  };
}

/** The plan the report sets beside this one, and which of the four kinds it is. */
export function guardrailCounterpart(plan: Plan): { plan: Plan; kind: GuardrailCounterpart } {
  const spending = plan.strategy?.spending ?? [];
  if (hasGuardrails(plan.strategy)) {
    return { plan: withoutGuardrails(plan), kind: spending.some((p) => p.policy.kind === 'guardrails') ? 'guardrailsRemoved' : 'spendDownGuardrailRemoved' };
  }
  return { plan: withGuardrails(plan), kind: spending.some((p) => p.policy.kind === 'target') ? 'spendDownGuardrailAdded' : 'guardrailsAdded' };
}

export interface GuardrailExploreOptions {
  band: ForecastBand;
  startYear: number;
  paths: number;
  seed: number;
}

/**
 * Run the plan and its counterpart on the same simulated futures and report both. `deps.createDraws` exists so a test
 * can count the draws; nothing else passes it.
 */
export function exploreGuardrails(plan: Plan, packs: Record<string, Pack>, o: GuardrailExploreOptions, deps: { createDraws: typeof createDraws } = { createDraws }): GuardrailExploration {
  const { band, startYear, paths, seed } = o;
  checkMonteCarloInputs(paths, seed);
  // the horizon and the retirement year read birth years, longevity ages and retirement dates, so the plan is checked first
  checkPlan(plan);
  const endYear = longevityYear(plan);
  if (endYear < startYear) throw new MonteCarloError(`every person's longevity year (${endYear}) is before the start year ${startYear}`);
  const R = Math.max(retirementYear(plan, startYear), startYear);
  const base = { retirementYear: R, endYear, paths, seed };
  if (!plan.budget.some((b) => !b.essential)) {
    return { ...base, reason: 'noOptionalSpending', counterpart: null, chances: null, plan: null, other: null, lifetimeDifferenceToday: null };
  }
  const counterpart = guardrailCounterpart(plan);
  const draws = deps.createDraws(plan, { band, seed, startYear, endYear });
  const run = (p: Plan, path: number): GuardrailPath => {
    const proj = runProjection(p, packs, { band, startYear, lean: true, yearlyReturnPct: draws.yearlyReturnPct });
    const years = proj.years.map((y) => ({ year: y.year, spendingToday: yearSpending(y) / y.deflator, optionalPct: y.strategy?.optionalSpendingPct ?? 100 }));
    // as the plan's Monte Carlo refuses figures that are not numbers (issue 136): a balance that is not a number is
    // never below zero, so it would count as savings lasting
    const bad = proj.years.find((y) => !Number.isFinite(y.netWorthEnd / y.deflator) || !Number.isFinite(yearSpending(y) / y.deflator));
    if (bad) throw new MonteCarloError(`the projection's figures are not numbers from ${bad.year} (path ${path + 1}); the plan has a value the engine cannot price`);
    return { depletionYear: proj.headline.depletionYear, years };
  };
  const mine: GuardrailPath[] = [];
  const theirs: GuardrailPath[] = [];
  for (let p = 0; p < paths; p++) {
    draws.drawPath(p);
    mine.push(run(plan, p));
    theirs.push(run(counterpart.plan, p));
  }
  if (R > endYear) {
    const chances = { planPct: guardrailSuccessRatePct(mine), counterpartPct: guardrailSuccessRatePct(theirs) };
    return { ...base, reason: 'noRetirementYears', counterpart: counterpart.kind, chances, plan: null, other: null, lifetimeDifferenceToday: null };
  }
  const a = guardrailFigures(mine, R);
  const b = guardrailFigures(theirs, R);
  return {
    ...base,
    reason: null,
    counterpart: counterpart.kind,
    chances: { planPct: a.successRatePct, counterpartPct: b.successRatePct },
    plan: a,
    other: b,
    lifetimeDifferenceToday: b.lifetimeSpendingToday - a.lifetimeSpendingToday,
  };
}
