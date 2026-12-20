// Market downturns (Decision 80): the plan run through a few named bad sequences of market years, each beside the plan
// as projected, and again with spending guardrails when the plan does not already use them. A bad year is a fixed
// number of standard deviations below the account's own band mean, mapped through the same lognormal as Monte Carlo
// (lognormalParams, lognormalReturnPct), so every account on one return key sees the same market year; every other
// year earns the band mean, exactly as the plan's own projection does. The engine computes; it never calls a scenario
// likely or a response right, and nothing here changes the plan.

import type { Pack } from '@planner/packs';
import { lifetimeFigures } from './lifetime.js';
import type { ForecastBand, Plan, Strategy } from './model.js';
import type { Projection } from './output.js';
import { runProjection } from './projection.js';
import { lognormalParams, lognormalReturnPct } from './random.js';
import { DEFAULT_GUARDRAILS, DEFAULT_SPEND_DOWN_GUARDRAIL } from './strategy.js';
import { lastRetirementStart, retirementYear } from './time.js';

export interface DownturnScenarioSpec {
  id: string;
  label: string;
  summary: string;
  /** Years from the first retirement year to the standard-normal draw applied that year (negative is a bad year). */
  shocks: Record<number, number>;
}

/** The named sequences. The draws are standard deviations below the band mean: -2.5 is a year as bad as about one
 *  in 160, -1.5 about one in 15, and -0.5 a little below an ordinary year, ten times over. */
export const DOWNTURN_SCENARIOS: readonly DownturnScenarioSpec[] = [
  { id: 'crash-at-retirement', label: 'A crash in the first year of retirement', summary: 'One very bad market year as retirement starts, then ordinary years.', shocks: { 0: -2.5 } },
  { id: 'two-bad-years', label: 'Two bad years as retirement starts', summary: 'Two bad market years in a row as retirement starts, then ordinary years.', shocks: { 0: -1.5, 1: -1.5 } },
  { id: 'weak-decade', label: 'A weak first decade', summary: 'Ten years in a row a little below ordinary from the start of retirement.', shocks: Object.fromEntries(Array.from({ length: 10 }, (_, k) => [k, -0.5])) },
  { id: 'crash-later', label: 'The same crash ten years in', summary: 'The one very bad year ten years into retirement instead of at the start.', shocks: { 10: -2.5 } },
];

export interface DownturnRun {
  /** Net worth and savings at the end of each year, today's dollars, aligned with `years`. */
  netWorthToday: number[];
  savingsToday: number[];
  depletionYear: number | null;
  netWorthEndToday: number;
  /** Net worth at the end against the plan as projected (no downturn, the plan's own strategy), today's dollars. */
  netWorthEndVsPlanToday: number;
  spendingToday: number;
  spendingVsPlanToday: number;
  /** Future-dollar twins: net worth in the plan's last year's dollars, lifetime spending summed as spent. */
  netWorthEndFuture: number;
  netWorthEndVsPlanFuture: number;
  spendingVsPlanFuture: number;
  /** Years optional spending was below the budget, and the lowest share it reached (100 when never cut). */
  yearsCut: number;
  lowestOptionalPct: number;
}

export interface DownturnReturn {
  key: string;
  /** Labels of the plan's accounts on this return key. */
  accounts: string[];
  /** The return in the scenario's worst year for this key, percent. */
  worstPct: number;
  /** The key's ordinary (band mean) return, percent. */
  meanPct: number;
}

export interface DownturnScenario {
  id: string;
  label: string;
  summary: string;
  /** The calendar years with a bad market. */
  shockYears: number[];
  returns: DownturnReturn[];
  plan: DownturnRun;
  /** The same downturn with guardrails on optional spending from retirement; null when the plan already uses them. */
  guardrails: DownturnRun | null;
}

export interface DownturnExploration {
  retirementYear: number;
  /** The plan's last year, the year of the future-dollar net worth figures. */
  endYear: number;
  years: number[];
  /** The plan as projected, the line every scenario is set against. */
  plan: DownturnRun;
  /** True when the plan's own spending strategy already has a guardrails phase. */
  usesGuardrails: boolean;
  /** The plan with guardrails and no downturn, so the rule's own effect is not read as its answer to a downturn; null
   *  when the plan already uses guardrails. */
  guardrailsPlan: DownturnRun | null;
  scenarios: DownturnScenario[];
}

/** True when a spending phase is guardrails or a spend-down with a guardrail. One test for the downturn explorer and
 *  the guardrails report (Decision 106). */
export function hasGuardrails(s: Strategy | undefined): boolean {
  return (s?.spending ?? []).some((p) => p.policy.kind === 'guardrails' || (p.policy.kind === 'target' && p.policy.guardrail !== undefined));
}

/** The plan with guardrails on optional spending, its withdrawal slot unchanged. A plan that spends down keeps its
 *  spend-down and gains its guardrail (Decision 85); any other gets guardrails from the later retirement. */
export function withGuardrails(plan: Plan): Plan {
  const spending = plan.strategy?.spending ?? [];
  if (spending.some((p) => p.policy.kind === 'target')) {
    const guarded = spending.map((p) => (p.policy.kind === 'target' && !p.policy.guardrail ? { ...p, policy: { ...p.policy, guardrail: { ...DEFAULT_SPEND_DOWN_GUARDRAIL } } } : p));
    return { ...plan, strategy: { ...(plan.strategy ?? {}), spending: guarded } };
  }
  const start = lastRetirementStart(plan);
  return { ...plan, strategy: { ...(plan.strategy ?? {}), spending: [{ id: 'guardrails', start, policy: DEFAULT_GUARDRAILS }] } };
}

/** The plan with its guardrails taken off (Decision 106): each guardrails phase read as the budget as written, and
 *  each guarded spend-down keeping its spend-down without the guardrail. Everything else is unchanged. */
export function withoutGuardrails(plan: Plan): Plan {
  const spending = (plan.strategy?.spending ?? []).map((p) => {
    if (p.policy.kind === 'guardrails') return { ...p, policy: { kind: 'budget' as const } };
    if (p.policy.kind === 'target' && p.policy.guardrail !== undefined) {
      const { guardrail: _guardrail, ...policy } = p.policy;
      return { ...p, policy };
    }
    return p;
  });
  return { ...plan, strategy: { ...(plan.strategy ?? {}), spending } };
}

function runOf(proj: Projection, base: { netWorthEndToday: number; spendingToday: number; netWorthEndFuture: number; spendingFuture: number } | null): DownturnRun {
  const f = lifetimeFigures(proj);
  const pcts = proj.years.map((y) => y.strategy?.optionalSpendingPct ?? 100);
  return {
    netWorthToday: proj.years.map((y) => y.netWorthEnd / y.deflator),
    savingsToday: proj.years.map((y) => y.liquidEnd / y.deflator),
    depletionYear: proj.headline.depletionYear,
    netWorthEndToday: f.netWorth.today,
    netWorthEndVsPlanToday: base ? f.netWorth.today - base.netWorthEndToday : 0,
    spendingToday: f.spending.today,
    spendingVsPlanToday: base ? f.spending.today - base.spendingToday : 0,
    netWorthEndFuture: f.netWorth.future,
    netWorthEndVsPlanFuture: base ? f.netWorth.future - base.netWorthEndFuture : 0,
    spendingVsPlanFuture: base ? f.spending.future - base.spendingFuture : 0,
    yearsCut: pcts.filter((x) => x < 100).length,
    lowestOptionalPct: Math.min(100, ...pcts),
  };
}

/**
 * Run the named downturns. A scenario whose bad years fall past the end of the plan is left out; returns null when
 * the plan has no year of retirement inside its horizon.
 */
export function exploreDownturns(plan: Plan, packs: Record<string, Pack>, o: { band: ForecastBand; startYear: number }): DownturnExploration | null {
  const base = runProjection(plan, packs, { band: o.band, startYear: o.startYear, lean: true });
  const R = Math.max(retirementYear(plan, o.startYear), o.startYear);
  if (R > base.endYear) return null;
  const planRun = runOf(base, null);
  const ref = { netWorthEndToday: planRun.netWorthEndToday, spendingToday: planRun.spendingToday, netWorthEndFuture: planRun.netWorthEndFuture, spendingFuture: lifetimeFigures(base).spending.future };
  const usesGuardrails = hasGuardrails(plan.strategy);
  const guarded = usesGuardrails ? null : withGuardrails(plan);

  const profile = plan.assumptions.returnProfile;
  const byKey = new Map<string, { mean: number; params: { mu: number; sigma: number }; accounts: string[] }>();
  for (const a of plan.accounts) {
    const key = a.returnKey ?? a.id;
    const r = profile.perAccount[key]?.[o.band];
    if (!r) throw new Error(`assumptions.returnProfile.perAccount["${key}"].${o.band} missing for account "${a.id}"`);
    const k = byKey.get(key);
    if (k) k.accounts.push(a.label);
    else byKey.set(key, { mean: r.nominalMeanPct, params: lognormalParams(r.nominalMeanPct, r.deviationPct), accounts: [a.label] });
  }
  const keyOf = new Map(plan.accounts.map((a) => [a.id, a.returnKey ?? a.id]));

  const scenarios: DownturnScenario[] = [];
  for (const spec of DOWNTURN_SCENARIOS) {
    const offsets = Object.keys(spec.shocks).map(Number);
    if (R + Math.max(...offsets) > base.endYear) continue;
    const zByYear = new Map(offsets.map((k) => [R + k, spec.shocks[k]!]));
    const yearlyReturnPct = (accountId: string, year: number): number => {
      const k = byKey.get(keyOf.get(accountId)!)!;
      const z = zByYear.get(year);
      return z === undefined ? k.mean : lognormalReturnPct(z, k.params);
    };
    const worstZ = Math.min(...zByYear.values());
    const run = (p: Plan) => runOf(runProjection(p, packs, { band: o.band, startYear: o.startYear, lean: true, yearlyReturnPct }), ref);
    scenarios.push({
      id: spec.id,
      label: spec.label,
      summary: spec.summary,
      shockYears: [...zByYear.keys()].sort((a, b) => a - b),
      returns: [...byKey.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, k]) => ({ key, accounts: k.accounts, worstPct: lognormalReturnPct(worstZ, k.params), meanPct: k.mean })),
      plan: run(plan),
      guardrails: guarded ? run(guarded) : null,
    });
  }
  const guardrailsPlan = guarded ? runOf(runProjection(guarded, packs, { band: o.band, startYear: o.startYear, lean: true }), ref) : null;
  return { retirementYear: R, endYear: base.endYear, years: base.years.map((y) => y.year), plan: planRun, usesGuardrails, guardrailsPlan, scenarios };
}
