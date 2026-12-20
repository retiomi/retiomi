// Spend down to a floor by an age (Decisions 70 and 83): the plan as it stands beside the same plan with the
// spend-down policy from the later retirement, on the band's mean returns and on the same Monte Carlo paths. The
// engine computes the extra each year may spend and what that does to savings; it never says the household should
// spend it, and nothing here changes the plan.

import type { Pack } from '@planner/packs';
import { lastRetirementStart } from './time.js';
import { lifetimeFigures, yearSpending } from './lifetime.js';
import type { ForecastBand, Id, Plan, SpendDownGuardrail, SpendingPolicy } from './model.js';
import { runMonteCarlo } from './monte-carlo.js';
import type { Projection } from './output.js';
import { runProjection } from './projection.js';
import { strategyChecks, targetYear, type StrategyCheck } from './strategy.js';

export type SpendDownPolicy = Extract<SpendingPolicy, { kind: 'target' }>;

export interface SpendDownTarget {
  personId: Id;
  age: number;
  /** What savings should hold at the end of the target year, today's dollars. */
  floorToday: number;
  /** Cut optional spending when savings fall short of the budget and the floor (Decision 85). */
  guardrail?: SpendDownGuardrail;
}

export interface SpendDownRun {
  /** Savings (liquid) at the end of each year and the year's spending (budget, healthcare, one-time), today's
   *  dollars, aligned with `years`. */
  savingsToday: number[];
  spendingToday: number[];
  depletionYear: number | null;
  /** Savings at the end of the target year, today's dollars, and in that year's dollars. */
  savingsAtTargetToday: number;
  savingsAtTargetFuture: number;
  netWorthEndToday: number;
  lifetimeSpendingToday: number;
  /** Future-dollar twins: net worth in the plan's last year's dollars, lifetime spending summed as spent. */
  netWorthEndFuture: number;
  lifetimeSpendingFuture: number;
  /** Share of Monte Carlo paths on which savings last the whole plan. */
  successRatePct: number;
}

export interface SpendDownExploration {
  target: SpendDownTarget;
  personLabel: string;
  /** The December the floor is read: the year the person reaches the age. */
  targetYear: number;
  /** The floor in the target year's dollars. */
  floorAtTargetFuture: number;
  /** The first year of the spend-down phase (the January after the later retirement, or the plan's first year). */
  startYear: number;
  endYear: number;
  years: number[];
  paths: number;
  plan: SpendDownRun;
  spendDown: SpendDownRun;
  /** The extra each year may spend over the budget as written, today's dollars, aligned with `years` (0 outside the
   *  phase, after the target year, and in a year the plan cannot fund it). */
  extraToday: number[];
  /** The extra in the phase's first year, today's dollars: the level the policy holds, rising with inflation. */
  firstExtraToday: number;
  /** The same extra in the dollars of its own year, `startYear`. */
  firstExtraFuture: number;
  /** Against the plan as it stands, today's dollars, with their future-dollar twins. */
  lifetimeSpendingVsPlanToday: number;
  lifetimeSpendingVsPlanFuture: number;
  netWorthEndVsPlanToday: number;
  netWorthEndVsPlanFuture: number;
  checks: StrategyCheck[];
  /** Every check holds. */
  passes: boolean;
  /** The plan's strategy with this spend-down as its spending slot, for a card. */
  strategy: NonNullable<Plan['strategy']>;
}

/** The plan with a spend-down phase from the later retirement as its spending slot, its withdrawal slot unchanged. */
export function withSpendDown(plan: Plan, t: SpendDownTarget): Plan {
  const start = lastRetirementStart(plan);
  const policy: SpendDownPolicy = { kind: 'target', personId: t.personId, age: t.age, floorToday: t.floorToday, ...(t.guardrail ? { guardrail: t.guardrail } : {}) };
  return { ...plan, strategy: { ...(plan.strategy ?? {}), spending: [{ id: 'spend-down', start, policy }] } };
}

function runOf(proj: Projection, T: number, successRatePct: number): SpendDownRun {
  const f = lifetimeFigures(proj);
  const row = proj.years.find((y) => y.year === T) ?? proj.years[proj.years.length - 1]!;
  return {
    savingsToday: proj.years.map((y) => y.liquidEnd / y.deflator),
    spendingToday: proj.years.map((y) => yearSpending(y) / y.deflator),
    depletionYear: proj.headline.depletionYear,
    savingsAtTargetToday: row.liquidEnd / row.deflator,
    savingsAtTargetFuture: row.liquidEnd,
    netWorthEndToday: f.netWorth.today,
    lifetimeSpendingToday: f.spending.today,
    netWorthEndFuture: f.netWorth.future,
    lifetimeSpendingFuture: f.spending.future,
    successRatePct,
  };
}

/**
 * Run the plan with a spend-down to `target`. Returns null when the plan does not have the person. A target before
 * the phase starts or after the plan ends still runs, and its check says so.
 */
export function exploreSpendDown(plan: Plan, packs: Record<string, Pack>, target: SpendDownTarget, o: { band: ForecastBand; startYear: number; paths: number; seed: number }): SpendDownExploration | null {
  const person = plan.household.people.find((p) => p.id === target.personId);
  if (!person) return null;
  const policy: SpendDownPolicy = { kind: 'target', ...target };
  const T = targetYear(policy, plan.household.people)!;
  const sd = withSpendDown(plan, target);
  const run = (p: Plan) => runProjection(p, packs, { band: o.band, startYear: o.startYear, lean: true });
  const chance = (p: Plan) => runMonteCarlo(p, packs, { band: o.band, paths: o.paths, seed: o.seed, startYear: o.startYear }).successRatePct;
  const base = run(plan);
  const proj = run(sd);
  const a = runOf(base, T, chance(plan));
  const b = runOf(proj, T, chance(sd));
  const extraToday = proj.years.map((y) => y.strategy?.spendDown?.extraToday ?? 0);
  const firstPhaseRow = proj.years.find((y) => y.strategy?.spendingPhaseId === 'spend-down');
  const checks = strategyChecks(sd, proj);
  return {
    target,
    personLabel: person.label,
    targetYear: T,
    floorAtTargetFuture: target.floorToday * (proj.years.find((y) => y.year === T)?.deflator ?? proj.years[proj.years.length - 1]!.deflator),
    startYear: firstPhaseRow?.year ?? o.startYear,
    endYear: proj.years[proj.years.length - 1]!.year,
    years: proj.years.map((y) => y.year),
    paths: o.paths,
    plan: a,
    spendDown: b,
    extraToday,
    firstExtraToday: firstPhaseRow?.strategy?.spendDown?.extraToday ?? 0,
    firstExtraFuture: (firstPhaseRow?.strategy?.spendDown?.extraToday ?? 0) * (firstPhaseRow?.deflator ?? 1),
    lifetimeSpendingVsPlanToday: b.lifetimeSpendingToday - a.lifetimeSpendingToday,
    lifetimeSpendingVsPlanFuture: b.lifetimeSpendingFuture - a.lifetimeSpendingFuture,
    netWorthEndVsPlanToday: b.netWorthEndToday - a.netWorthEndToday,
    netWorthEndVsPlanFuture: b.netWorthEndFuture - a.netWorthEndFuture,
    checks,
    passes: checks.every((c) => c.passed),
    strategy: sd.strategy!,
  };
}
