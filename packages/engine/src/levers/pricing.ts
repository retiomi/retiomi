// Pricing (D5 "Levers ranked by size", Decisions 36 and 38, criteria 32, 32b, 33): beliefs and choices, each row
// the difference between two lean engine runs with only that item changed, in today's dollars at longevity; marks
// from re-pricing under all three bands and (for levers that cut both ways, or on request) Monte Carlo with the
// same seed before and after; tiers from the marks; one combined run of every do-first lever applied together,
// shown with the sum of those rows beside it because the effects do not add (alternatives in one exclusive group
// enter the combination once, by their largest row). Decisions bind: a location decision
// removes every relocation row and the no-income-tax probe, a healthcare decision removes the tier and supplemental
// rows, a lifestyle decision removes its items from spending-cut and one-time rows, an exclusion drops its lever.

import { createResolver, PackValueMissingError, type Pack } from '@planner/packs';
import type { BandRates, Decision, ForecastBand, Plan } from './../model.js';
import type { LeverRow, LeversResult, Projection } from '../output.js';
import { HealthcareRuleError } from '../errors.js';
import { runMonteCarloDetailed, type MonteCarloDetail } from '../monte-carlo.js';
import { runProjection } from '../projection.js';
import { CATALOGUE } from './catalogue/index.js';
import { BANDS, clonePlan, decidedEntityIds, LeverError, type LeverContext, type LeverEntry } from './index.js';
import { computeMarks } from './marks.js';
import { tierOf } from './tiers.js';

export interface PriceLeversOptions {
  band: ForecastBand;
  startYear: number;
  /** Seed for the paired Monte Carlo runs; default: the plan's. */
  seed?: number;
  /**
   * Monte Carlo paths per paired run. Omitted: 200 paths, only for the catalogue entries that declare they cut both
   * ways (equity share, cash buffer, glide path). 0: no Monte Carlo at all. Any other value: every choice row.
   */
  mcPaths?: number;
}

export const DEFAULT_MC_PATHS = 200;
/** The id the combined do-first run is listed under in `unpriced` when the packs cannot price it. */
export const COMBINED_DO_FIRST_ID = 'combined-do-first';

/** Work done by one pricing call (the engine reads no clock; tests time the call around it). */
export interface LeversTiming {
  projectionRuns: number;
  monteCarloPaths: number;
}

/** LeversResult plus the additive fields this module reports. */
export interface PricedLevers extends LeversResult {
  baselineNetWorthAtLongevityToday: number;
  /** Catalogue entries that apply but the engine cannot price yet, with the reason. */
  unpriced: { leverId: string; reason: string }[];
  timing: LeversTiming;
}

type RatesHook = (accountId: string, year: number) => BandRates;

/** The context catalogue entries receive: resolver, band, start year and the scenario's own lean run. */
export function createLeverContext(plan: Plan, packs: Record<string, Pack>, options: { band: ForecastBand; startYear: number }): LeverContext {
  const resolver = createResolver(packs, plan.packOverrides);
  const baseline = runProjection(plan, packs, { band: options.band, startYear: options.startYear, lean: true });
  return { packs, resolver, band: options.band, startYear: options.startYear, baseline };
}

function todayAt(p: Projection): number {
  return p.headline.netWorthAtLongevityToday;
}

function byYearToday(p: Projection): number[] {
  return p.years.map((y) => y.netWorthEnd / y.deflator);
}

function excludedBy(plan: Plan, entry: LeverEntry): Decision | undefined {
  return plan.decisions.find((d) => d.kind === 'exclusion' && d.leverId === entry.id);
}

/** Decision 38: does a household decision remove this row? */
export function boundByDecision(plan: Plan, entry: LeverEntry): boolean {
  const b = entry.binding;
  if (!b) return false;
  const kinds = new Set(plan.decisions.map((d) => d.kind));
  if ((b.kind === 'relocation' || b.kind === 'no-income-tax-probe') && kinds.has('location')) return true;
  if ((b.kind === 'healthcare-tier' || b.kind === 'supplemental') && kinds.has('healthcare')) return true;
  if (b.kind === 'one-time' && b.entityIds) {
    const decided = decidedEntityIds(plan);
    if (b.entityIds.some((id) => decided.has(id))) return true;
  }
  return false;
}

export function priceLevers(plan: Plan, packs: Record<string, Pack>, options: PriceLeversOptions): PricedLevers {
  const { band, startYear } = options;
  const seed = options.seed ?? plan.assumptions.monteCarloSeed;
  let runs = 0;
  let mcPathsRun = 0;
  const run = (p: Plan, b: ForecastBand, hook?: RatesHook): Projection => {
    runs++;
    const opts = hook ? { band: b, startYear, lean: true, yearlyReturnPct: (id: string, year: number) => hook(id, year).nominalMeanPct } : { band: b, startYear, lean: true };
    return runProjection(p, packs, opts);
  };
  const resolver = createResolver(packs, plan.packOverrides);
  const baselines = {} as Record<ForecastBand, Projection>;
  baselines[band] = run(plan, band);
  for (const b of BANDS) if (b !== band) baselines[b] = run(plan, b);
  const baseline = baselines[band];
  const baseToday = todayAt(baseline);
  const share = (effect: number): number => (baseToday !== 0 ? (effect / Math.abs(baseToday)) * 100 : 0);
  const ctx: LeverContext = { packs, resolver, band, startYear, baseline };

  // ---- beliefs ------------------------------------------------------------------------------------------------
  const beliefs: LeverRow[] = [];
  const belief = (leverId: string, label: string, description: string, effect: number, why: string): void => {
    beliefs.push({ leverId, group: 'portfolio', label, description, kind: 'belief', effectOnNetWorthAtLongevity: effect, effectSharePct: share(effect), chanceOfSuccessDelta: null, applicableBecause: why });
  };
  for (const b of BANDS) {
    if (b === band) continue;
    belief(`belief.return-band:${b}`, `Return band: ${b}`, `The scenario run under the ${b} band instead of ${band}.`, todayAt(baselines[b]) - baseToday, `the plan runs on the ${band} band`);
  }
  const preset = plan.assumptions.inflationProfile.preset;
  for (const p of ['official', 'lived'] as const) {
    if (p === preset) continue;
    const alt = clonePlan(plan);
    alt.assumptions.inflationProfile.preset = p;
    belief(`belief.inflation-preset:${p}`, `Inflation preset: ${p}`, `Every category inflates at the ${p} preset instead of ${preset}.`, todayAt(run(alt, band)) - baseToday, `the plan uses the ${preset} preset`);
  }
  const last = baseline.years[baseline.years.length - 1];
  if (!last) throw new LeverError('baseline projection has no years');
  if (plan.assumptions.deflator === 'general') {
    belief('belief.deflator:lived', 'Deflator: lived', "Today's dollars computed with the household's lived inflation rate instead of the general rate.", last.netWorthEnd / last.livedDeflator - baseToday, 'the plan deflates by the general rate');
  } else {
    belief('belief.deflator:general', 'Deflator: general', "Today's dollars computed with the general inflation rate instead of the lived rate.", baseToday - last.netWorthEnd / last.livedDeflator, 'the plan deflates by the lived rate');
  }
  for (const delta of [5, -5]) {
    const alt = clonePlan(plan);
    for (const person of alt.household.people) person.longevityAge += delta;
    belief(`belief.longevity:${delta > 0 ? '+' : ''}${delta}`, `Longevity ${delta > 0 ? '+' : ''}${delta} years`, `Everyone lives ${Math.abs(delta)} years ${delta > 0 ? 'longer' : 'less'}.`, todayAt(run(alt, band)) - baseToday, 'longevity is a belief, not a choice');
  }
  beliefs.sort((a, b) => Math.abs(b.effectOnNetWorthAtLongevity) - Math.abs(a.effectOnNetWorthAtLongevity));

  // ---- choices ------------------------------------------------------------------------------------------------
  const excluded: LeversResult['excluded'] = [];
  const unpriced: PricedLevers['unpriced'] = [];
  let mcBefore: MonteCarloDetail | null = null;
  const mcPathsFor = (entry: LeverEntry): number => {
    if (options.mcPaths === undefined) return entry.monteCarlo ? DEFAULT_MC_PATHS : 0;
    return options.mcPaths;
  };
  const priced: { row: LeverRow; entry: LeverEntry; applied: Plan; hook: RatesHook | undefined }[] = [];

  for (const module of Object.values(CATALOGUE)) {
    for (const entry of module.entries(plan, ctx)) {
      const ex = excludedBy(plan, entry);
      if (ex) {
        excluded.push({ leverId: entry.id, decisionId: ex.id });
        continue;
      }
      if (boundByDecision(plan, entry)) continue;
      // A pack table one lever needs and the others do not (a plan tier the pack has no plans for, a rate table a
      // move would read) is a data gap for that row alone: it lands in `unpriced` with the engine's message and the
      // rest of the panel still prices. Any other error is a plan or engine error and still fails the call.
      try {
        priceEntry(entry);
      } catch (error) {
        if (error instanceof HealthcareRuleError || error instanceof PackValueMissingError) {
          unpriced.push({ leverId: entry.id, reason: error.message });
          continue;
        }
        throw error;
      }
    }
  }

  function priceEntry(entry: LeverEntry): void {
    const why = entry.applies(plan, ctx);
    if (why === null) return;
    if (entry.unpriced !== undefined) {
      unpriced.push({ leverId: entry.id, reason: entry.unpriced });
      return;
    }
    const applied = entry.apply(plan, ctx);
    const hook = entry.rates ? entry.rates(plan, ctx) : undefined;
    const after = run(applied, band, hook);
    const effect = todayAt(after) - baseToday;
    const banded = {} as Record<ForecastBand, number>;
    banded[band] = effect;
    for (const b of BANDS) {
      if (b === band) continue;
      const hookB = entry.rates ? entry.rates(plan, { ...ctx, band: b }) : undefined;
      banded[b] = todayAt(run(applied, b, hookB)) - todayAt(baselines[b]);
    }
    const paths = mcPathsFor(entry);
    let mc: { before: MonteCarloDetail; after: MonteCarloDetail } | null = null;
    if (paths > 0) {
      if (!mcBefore || mcBefore.result.paths !== paths) {
        mcBefore = runMonteCarloDetailed(plan, packs, { band, paths, seed, startYear });
        mcPathsRun += paths;
      }
      const mcOpts = hook ? { band, paths, seed, startYear, rates: hook } : { band, paths, seed, startYear };
      const mcAfter = runMonteCarloDetailed(applied, packs, mcOpts);
      mcPathsRun += paths;
      mc = { before: mcBefore, after: mcAfter };
    }
    const beforeYears = byYearToday(baseline);
    const afterYears = byYearToday(after);
    const n = Math.min(beforeYears.length, afterYears.length);
    const byYearDiff: number[] = [];
    for (let i = 0; i < n; i++) byYearDiff.push((afterYears[i] as number) - (beforeYears[i] as number));
    const marks = computeMarks({
      effect,
      banded,
      paths: mc ? { before: mc.before.endingWealthToday, after: mc.after.endingWealthToday, p10Before: mc.before.result.endingWealthPercentiles.p10, p10After: mc.after.result.endingWealthPercentiles.p10 } : null,
      byYearDiff,
      startYear,
      reversibility: entry.reversibility,
      effort: entry.effort,
      cutsBothWays: entry.monteCarlo === true,
    });
    const row: LeverRow = {
      leverId: entry.id,
      group: entry.group,
      label: entry.label,
      description: entry.description,
      kind: 'choice',
      effectOnNetWorthAtLongevity: effect,
      effectSharePct: share(effect),
      chanceOfSuccessDelta: mc ? mc.after.result.successRatePct - mc.before.result.successRatePct : null,
      marks,
      tier: tierOf(marks, effect),
      applicableBecause: why,
    };
    if (entry.extras) row.extras = entry.extras(baseline, after, plan, applied);
    if (entry.binding?.entityIds) row.entityIds = [...entry.binding.entityIds];
    priced.push({ row, entry, applied, hook });
  }
  priced.sort((a, b) => Math.abs(b.row.effectOnNetWorthAtLongevity) - Math.abs(a.row.effectOnNetWorthAtLongevity));

  // ---- combined do-first run ----------------------------------------------------------------------------------
  // Alternatives in one exclusive group (the 10% and 20% cuts, the supplemental letters) are not stacked: the
  // largest row of each group goes into the combination. `priced` is already sorted by absolute effect.
  const seenGroups = new Set<string>();
  const doFirst = priced.filter((p) => {
    if (p.row.tier !== 'do-first') return false;
    const g = p.entry.exclusiveGroup;
    if (g === undefined) return true;
    if (seenGroups.has(g)) return false;
    seenGroups.add(g);
    return true;
  });
  let combinedDoFirst: LeversResult['combinedDoFirst'] = null;
  if (doFirst.length > 0) {
    const hooks = doFirst.filter((p) => p.hook);
    if (hooks.length > 1) throw new LeverError(`more than one do-first lever drives yearly rates (${hooks.map((h) => h.entry.id).join(', ')}); their hooks cannot be combined`);
    // The rows priced one at a time; together they can ask the packs for a table none of them needed alone (a tier
    // in the place another row moves the household to). That is the same data gap as for one row: the combined
    // figure is absent and listed in `unpriced` with the engine's message, and every row still returns.
    try {
      let combined = plan;
      for (const p of doFirst) combined = p.entry.apply(combined, ctx);
      const after = run(combined, band, hooks[0]?.hook);
      combinedDoFirst = { effectOnNetWorthAtLongevity: todayAt(after) - baseToday, sumOfRows: doFirst.reduce((s, p) => s + p.row.effectOnNetWorthAtLongevity, 0) };
    } catch (error) {
      if (!(error instanceof HealthcareRuleError || error instanceof PackValueMissingError)) throw error;
      unpriced.push({ leverId: COMBINED_DO_FIRST_ID, reason: error.message });
    }
  }

  return {
    beliefs,
    choices: priced.map((p) => p.row),
    combinedDoFirst,
    excluded,
    baselineNetWorthAtLongevityToday: baseToday,
    unpriced,
    timing: { projectionRuns: runs, monteCarloPaths: mcPathsRun },
  };
}
