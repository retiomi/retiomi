// The one module that calls the engine. The projection is engine-core; Monte Carlo, sensitivity, levers and
// fill-to-bracket are the engine-analytics exports (wave 2, built in parallel). Nothing here invents a number:
// the summary deflates the engine's own figures with the engine's own deflators through toToday().

import {
  CATALOGUE,
  accountChoices,
  compareConversionSchedules,
  compareStrategies,
  searchConversions,
  conversionSearchSteps,
  exploreClaiming,
  exploreDownturns,
  exploreGuardrails,
  exploreSpendDown,
  fourPercentBenchmark,
  createLeverContext,
  fillToBracket,
  priceLevers,
  runMonteCarlo,
  runProjection,
  sensitivity,
  type ConversionComparison,
  type ConversionGoal,
  type ConversionLimit,
  type ConversionSearchProgress,
  type ConversionSearch,
  type FillToBracketCard,
  type ForecastBand,
  type LeversResult,
  type MonteCarloResult,
  type Plan,
  type Sensitivity,
  type StrategyComparison,
  type ClaimingExploration,
  type DownturnExploration,
  type GuardrailExploration,
  type SpendDownExploration,
  type SpendDownTarget,
  type FourPercentBenchmark,
} from '@planner/engine';
import type { Pack } from '@planner/packs';
import type { RunResult } from './protocol.js';
import { summarise } from './summary.js';

export interface EngineApi {
  run(plan: Plan, packs: Record<string, Pack>, o: { band: ForecastBand; startYear: number; lean: boolean }): RunResult;
  monteCarlo(plan: Plan, packs: Record<string, Pack>, o: { band: ForecastBand; startYear: number; paths: number; seed: number }): MonteCarloResult;
  sensitivity(plan: Plan, packs: Record<string, Pack>, o: { band: ForecastBand; startYear: number }): Sensitivity[];
  levers(plan: Plan, packs: Record<string, Pack>, o: { band: ForecastBand; startYear: number; seed: number; mcPaths?: number }): LeversResult;
  fillToBracket(plan: Plan, packs: Record<string, Pack>, o: { band: ForecastBand; startYear: number; fromYear: number; toYear: number; bracketTopPct: number; limit?: ConversionLimit; fromAccountId?: string; toAccountId?: string; taxFromAccountId?: string }): FillToBracketCard;
  compareConversions(plan: Plan, packs: Record<string, Pack>, o: { band: ForecastBand; startYear: number; fromYear: number; toYear: number; bracketTopPcts?: number[]; fromAccountId?: string; toAccountId?: string; taxFromAccountId?: string }): ConversionComparison;
  /** Decision 103's conversion search, run to the end. */
  searchConversions(plan: Plan, packs: Record<string, Pack>, o: { band: ForecastBand; startYear: number; goal: ConversionGoal; fromAccountId?: string; toAccountId?: string; taxFromAccountId?: string }): ConversionSearch;
  /** The same search step by step, yielding its progress, so the worker can report it and stop between steps. */
  searchConversionSteps(plan: Plan, packs: Record<string, Pack>, o: { band: ForecastBand; startYear: number; goal: ConversionGoal; fromAccountId?: string; toAccountId?: string; taxFromAccountId?: string }): Generator<ConversionSearchProgress, ConversionSearch, void>;
  applyLever(plan: Plan, packs: Record<string, Pack>, o: { leverId: string; band: ForecastBand; startYear: number }): Plan;
  compareStrategies(plan: Plan, packs: Record<string, Pack>, o: { band: ForecastBand; startYear: number; paths: number; seed: number }): StrategyComparison;
  exploreClaiming(plan: Plan, packs: Record<string, Pack>, o: { band: ForecastBand; startYear: number; paths: number; seed: number }): ClaimingExploration | null;
  exploreDownturns(plan: Plan, packs: Record<string, Pack>, o: { band: ForecastBand; startYear: number }): DownturnExploration | null;
  exploreGuardrails(plan: Plan, packs: Record<string, Pack>, o: { band: ForecastBand; startYear: number; paths: number; seed: number }): GuardrailExploration;
  exploreSpendDown(plan: Plan, packs: Record<string, Pack>, target: SpendDownTarget, o: { band: ForecastBand; startYear: number; paths: number; seed: number }): SpendDownExploration | null;
  benchmark(plan: Plan, packs: Record<string, Pack>, o: { band: ForecastBand; startYear: number; paths: number; seed: number; planSuccessRatePct: number }): FourPercentBenchmark | null;
}

export const engineApi: EngineApi = {
  run(plan, packs, o) {
    const projection = runProjection(plan, packs, { band: o.band, startYear: o.startYear, lean: o.lean });
    return { projection, summary: summarise(projection) };
  },
  monteCarlo(plan, packs, o) {
    return runMonteCarlo(plan, packs, { band: o.band, paths: o.paths, seed: o.seed, startYear: o.startYear });
  },
  sensitivity(plan, packs, o) {
    return sensitivity(plan, packs, { band: o.band, startYear: o.startYear });
  },
  levers(plan, packs, o) {
    return priceLevers(plan, packs, { band: o.band, startYear: o.startYear, seed: o.seed, ...(o.mcPaths !== undefined ? { mcPaths: o.mcPaths } : {}) });
  },
  fillToBracket(plan, packs, o) {
    return fillToBracket(plan, packs, {
      fromYear: o.fromYear,
      toYear: o.toYear,
      bracketTopPct: o.bracketTopPct,
      band: o.band,
      startYear: o.startYear,
      ...(o.limit !== undefined ? { limit: o.limit } : {}),
      ...accountChoices(o),
    });
  },
  exploreClaiming(plan, packs, o) {
    return exploreClaiming(plan, packs, o);
  },
  exploreDownturns(plan, packs, o) {
    return exploreDownturns(plan, packs, o);
  },
  exploreGuardrails(plan, packs, o) {
    return exploreGuardrails(plan, packs, o);
  },
  exploreSpendDown(plan, packs, target, o) {
    return exploreSpendDown(plan, packs, target, o);
  },
  benchmark(plan, packs, o) {
    const projection = runProjection(plan, packs, { band: o.band, startYear: o.startYear, lean: true });
    return fourPercentBenchmark(plan, projection, { band: o.band, seed: o.seed, paths: o.paths, planSuccessRatePct: o.planSuccessRatePct });
  },
  compareStrategies(plan, packs, o) {
    return compareStrategies(plan, packs, o);
  },
  compareConversions(plan, packs, o) {
    return compareConversionSchedules(plan, packs, {
      fromYear: o.fromYear,
      toYear: o.toYear,
      band: o.band,
      startYear: o.startYear,
      ...(o.bracketTopPcts !== undefined ? { bracketTopPcts: o.bracketTopPcts } : {}),
      ...accountChoices(o),
    });
  },
  searchConversions(plan, packs, o) {
    return searchConversions(plan, packs, {
      goal: o.goal,
      band: o.band,
      startYear: o.startYear,
      ...accountChoices(o),
    });
  },
  searchConversionSteps(plan, packs, o) {
    return conversionSearchSteps(plan, packs, {
      goal: o.goal,
      band: o.band,
      startYear: o.startYear,
      ...accountChoices(o),
    });
  },
  /** The catalogue entry's own standard move (D5: "any row can be turned into a scenario with one click"). */
  applyLever(plan, packs, o) {
    const ctx = createLeverContext(plan, packs, { band: o.band, startYear: o.startYear });
    for (const module of Object.values(CATALOGUE)) {
      for (const entry of module.entries(plan, ctx)) {
        if (entry.id === o.leverId) return entry.apply(plan, ctx);
      }
    }
    throw new Error(`no lever "${o.leverId}" applies to this plan`);
  },
};
