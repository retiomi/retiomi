// Monte Carlo (D5, Decision 27, criteria 14, 23b, 28): 1,000 seeded paths through the same projection loop,
// each year's nominal return per return key drawn lognormal from that key's band mean and deviation, passed to
// runProjection through yearlyReturnPct in lean mode. Accounts sharing a return key move together (same asset
// mix, same market year); different keys are drawn independently (no cross-asset correlation in phase 1).
// Each key's stream is seeded from (seed, path, key name), so adding or removing an account in a paired lever run
// leaves every other key's draws unchanged: paired Monte Carlo comparisons use common random numbers.

import type { Pack } from '@planner/packs';
import type { BandRates, ForecastBand, Plan } from './model.js';
import type { MonteCarloResult } from './output.js';
import { checkPlan, runProjection } from './projection.js';
import { createRng, lognormalParams, lognormalReturnPct, type Rng } from './random.js';
import { longevityYear } from './time.js';

export interface MonteCarloOptions {
  band: ForecastBand;
  paths: number;
  seed: number;
  startYear: number;
  /** Per-account, per-year mean and deviation replacing the band's (a glide-path lever). Draws stay per key. */
  rates?: (accountId: string, year: number) => BandRates;
}

/** Per-path detail beside the summary, for paired lever runs (marks) and tests. */
export interface MonteCarloDetail {
  result: MonteCarloResult;
  /** Ending net worth per path, today's dollars, in path order. */
  endingWealthToday: Float64Array;
  /** Estate after the heirs' tax per path, general today's dollars, in path order (Decision 102). */
  estateAfterTaxToday: Float64Array;
  /** Depletion year per path, or 0 when the path never depletes. */
  depletionYear: Int32Array;
}

export class MonteCarloError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MonteCarloError';
  }
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** Deterministic sub-seed for one key's stream on one path. */
export function pathKeySeed(seed: number, path: number, key: string): number {
  let h = (seed >>> 0) ^ Math.imul(path + 1, 0x9e3779b9);
  h = Math.imul(h ^ hashString(key), 0x85ebca6b) >>> 0;
  return h >>> 0;
}

export function percentile(sorted: Float64Array | number[], p: number): number {
  const n = sorted.length;
  if (n === 0) throw new MonteCarloError('percentile of an empty sample');
  const pos = (p / 100) * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(n - 1, lo + 1);
  const frac = pos - lo;
  return (sorted[lo] as number) * (1 - frac) + (sorted[hi] as number) * frac;
}

/** The market draws of a Monte Carlo run: one standard normal per return key and year, from the seed and the path
 *  number alone, mapped to each account's return. The plan's run and the 4% benchmark (Decision 77) share this, so
 *  the two read the same market years on every path. */
export interface Draws {
  drawPath(p: number): void;
  yearlyReturnPct(accountId: string, year: number): number;
}

export function createDraws(plan: Plan, o: { band: ForecastBand; seed: number; startYear: number; endYear: number; rates?: (accountId: string, year: number) => BandRates }): Draws {
  const { band, seed, startYear, endYear, rates } = o;
  const nYears = endYear - startYear + 1;
  // Return key per account and the lognormal parameters per key for the band.
  const keyOfAccount = new Map<string, string>();
  const params = new Map<string, { mu: number; sigma: number }>();
  for (const a of plan.accounts) {
    const key = a.returnKey ?? a.id;
    keyOfAccount.set(a.id, key);
    if (params.has(key)) continue;
    const r = plan.assumptions.returnProfile.perAccount[key]?.[band];
    if (!r) throw new MonteCarloError(`assumptions.returnProfile.perAccount["${key}"].${band} missing for account "${a.id}"`);
    params.set(key, lognormalParams(r.nominalMeanPct, r.deviationPct));
  }
  const keys = [...params.keys()].sort();
  const table = new Map<string, Float64Array>();
  for (const k of keys) table.set(k, new Float64Array(nYears));

  // `table` holds the standard normal draw per key and year; the return is mapped per account so a rates hook can
  // give one account its own mean and deviation while every account on the key still sees the same market year.
  const yearlyReturnPct = (accountId: string, year: number): number => {
    const key = keyOfAccount.get(accountId);
    if (key === undefined) throw new MonteCarloError(`account "${accountId}" has no return key in this run`);
    const row = table.get(key) as Float64Array;
    const i = year - startYear;
    if (i < 0 || i >= nYears) throw new MonteCarloError(`year ${year} is outside the drawn horizon ${startYear}..${endYear}`);
    const z = row[i] as number;
    if (rates) {
      const r = rates(accountId, year);
      return lognormalReturnPct(z, lognormalParams(r.nominalMeanPct, r.deviationPct));
    }
    return lognormalReturnPct(z, params.get(key) as { mu: number; sigma: number });
  };
  const drawPath = (p: number): void => {
    for (const k of keys) {
      const rng: Rng = createRng(pathKeySeed(seed, p, k));
      const row = table.get(k) as Float64Array;
      for (let y = 0; y < nYears; y++) row[y] = rng.nextNormal();
    }
  };
  return { drawPath, yearlyReturnPct };
}

/** The path count and seed every Monte Carlo run needs: refused by name when either is not usable. */
export function checkMonteCarloInputs(paths: number, seed: number): void {
  if (!Number.isInteger(paths) || paths < 1) throw new MonteCarloError(`monteCarlo.paths must be a positive integer, got ${String(paths)}`);
  if (!Number.isInteger(seed)) throw new MonteCarloError(`monteCarlo.seed must be an integer, got ${String(seed)}`);
}

export function runMonteCarloDetailed(plan: Plan, packs: Record<string, Pack>, options: MonteCarloOptions): MonteCarloDetail {
  const { band, paths, seed, startYear, rates } = options;
  checkMonteCarloInputs(paths, seed);
  // the horizon reads birth years and longevity ages, so the plan is checked first (issue 143)
  checkPlan(plan);
  const endYear = longevityYear(plan);
  const nYears = endYear - startYear + 1;
  if (nYears < 1) throw new MonteCarloError(`every person's longevity year (${endYear}) is before the start year ${startYear}`);

  const draws = createDraws(plan, { band, seed, startYear, endYear, ...(rates ? { rates } : {}) });
  const { yearlyReturnPct } = draws;

  const endingToday = new Float64Array(paths);
  const estateToday = new Float64Array(paths);
  const depletion = new Int32Array(paths);
  const nwByYear: Float64Array[] = Array.from({ length: nYears }, () => new Float64Array(paths));

  for (let p = 0; p < paths; p++) {
    draws.drawPath(p);
    const proj = runProjection(plan, packs, { band, startYear, lean: true, yearlyReturnPct });
    endingToday[p] = proj.headline.netWorthAtLongevityToday;
    estateToday[p] = proj.headline.estateAfterTaxToday;
    depletion[p] = proj.headline.depletionYear ?? 0;
    for (let y = 0; y < nYears; y++) {
      const row = proj.years[y];
      if (!row) throw new MonteCarloError(`projection returned ${proj.years.length} years, expected ${nYears}`);
      const nw = row.netWorthEnd / row.deflator;
      // a NaN balance is never below zero, so it never sets a depletion year and would count as a success: a plan whose
      // figures are not numbers scored 100% (issue 136). It is refused, naming the first such year, instead.
      if (!Number.isFinite(nw)) throw new MonteCarloError(`the projection's figures are not numbers from ${row.year} (path ${p + 1}); the plan has a value the engine cannot price`);
      (nwByYear[y] as Float64Array)[p] = nw;
    }
    if (!Number.isFinite(endingToday[p] as number) || !Number.isFinite(estateToday[p] as number)) {
      throw new MonteCarloError(`the projection's figures are not numbers at the end (path ${p + 1}); the plan has a value the engine cannot price`);
    }
  }

  const failingYears: number[] = [];
  for (let p = 0; p < paths; p++) if ((depletion[p] as number) !== 0) failingYears.push(depletion[p] as number);
  failingYears.sort((a, b) => a - b);
  const count = failingYears.length;
  const sortedEnding = endingToday.slice().sort();
  const bands = nwByYear.map((row, i) => {
    const s = row.slice().sort();
    return { year: startYear + i, p10: percentile(s, 10), p50: percentile(s, 50), p90: percentile(s, 90) };
  });
  const result: MonteCarloResult = {
    planId: plan.id,
    band,
    paths,
    seed,
    successRatePct: (100 * (paths - count)) / paths,
    failing: {
      count,
      earliestDepletionYear: count > 0 ? (failingYears[0] as number) : null,
      medianDepletionYear: count > 0 ? (failingYears[Math.floor((count - 1) / 2)] as number) : null,
    },
    endingWealthPercentiles: { p10: percentile(sortedEnding, 10), p50: percentile(sortedEnding, 50), p90: percentile(sortedEnding, 90) },
    netWorthBandsByYear: bands,
  };
  return { result, endingWealthToday: endingToday, estateAfterTaxToday: estateToday, depletionYear: depletion };
}

export function runMonteCarlo(plan: Plan, packs: Record<string, Pack>, options: MonteCarloOptions): MonteCarloResult {
  return runMonteCarloDetailed(plan, packs, options).result;
}
