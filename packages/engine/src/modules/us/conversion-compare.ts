// Bounded conversion-schedule comparison (Decisions 34 and 35): the fill-to-bracket helper run once per federal
// bracket, each schedule applied to the plan and priced by a full projection, shown beside the plan with no new
// conversions. It is not a search: the only candidates are the one-rule schedules, and the engine ranks them by
// dollar effect without naming one. Which schedule fits is the household's call.

import { createResolver, type Pack } from '@planner/packs';
import { toToday } from '../../deflate.js';
import { accountChoices, fillToBracket, isFillToBracketTransfer } from './fill-to-bracket.js';
import { resolveInflation } from '../../inflation.js';
import type { ForecastBand, Plan } from '../../model.js';
import type { ConversionComparison, ConversionOutcome, ConversionOutcomeDelta, ConversionScheduleRow, Projection } from '../../output.js';
import { PlanError } from '../../errors.js';
import { runProjection } from '../../projection.js';
import { usPlan } from './plan.js';
import { selectTaxYear } from '@planner/tax';

export interface ConversionCompareOptions {
  band: ForecastBand;
  startYear: number;
  fromYear: number;
  toYear: number;
  /** Brackets to compare by rate; default: every bracket of the national table at fromYear with an upper bound. */
  bracketTopPcts?: number[];
  fromAccountId?: string;
  toAccountId?: string;
  taxFromAccountId?: string;
}

/** The federal bracket rates with an upper bound (so the top one is out), from the plan's national table as the helper reads it. */
export function boundedFederalBrackets(plan: Plan, packs: Record<string, Pack>, year: number): number[] {
  const resolver = createResolver(packs, plan.packOverrides);
  const home = plan.household.homeLocationId;
  const national = resolver.nationalTaxJurisdiction(home);
  if (!national) throw new PlanError(`compareConversionSchedules: no national tax jurisdiction in the chain of "${home}"`);
  const federal = resolver.taxes(national);
  if (!federal) throw new PlanError(`compareConversionSchedules: taxes for national jurisdiction "${national}" missing`);
  const general = resolveInflation(plan.assumptions.inflationProfile, resolver, home).ratesPct.general;
  const table = selectTaxYear(federal.value, year, general).table;
  return table.brackets[usPlan(plan).filingStatus].filter((b) => b.upTo !== null).map((b) => b.rate);
}

export function conversionOutcomeOf(projection: Projection): ConversionOutcome {
  const deflatorByYear = new Map<number, number>();
  for (const y of projection.years) deflatorByYear.set(y.year, y.deflator);
  const deflate = (year: number, v: number): number => {
    const d = deflatorByYear.get(year);
    if (d === undefined) throw new PlanError(`compareConversionSchedules: no deflator for ${year}`);
    return toToday(v, d);
  };
  let lifetimeTaxesToday = 0;
  let lifetimeRmdToday = 0;
  for (const y of projection.years) {
    lifetimeTaxesToday += deflate(y.year, y.taxes.total);
    lifetimeRmdToday += deflate(y.year, y.rmd);
  }
  let lifetimeSurchargesToday = 0;
  for (const h of projection.healthcare) lifetimeSurchargesToday += deflate(h.year, h.surcharge);
  const conv = projection.conversions.years;
  return {
    totalConverted: conv.reduce((s, c) => s + c.amount, 0),
    totalConvertedToday: conv.reduce((s, c) => s + deflate(c.year, c.amount), 0),
    years: new Set(conv.map((c) => c.year)).size,
    lifetimeTaxes: projection.headline.lifetimeTaxes,
    lifetimeTaxesToday,
    lifetimeRmd: projection.conversions.lifetimeRmd,
    lifetimeRmdToday,
    lifetimeSurcharges: projection.conversions.lifetimeSurcharges,
    lifetimeSurchargesToday,
    netWorthAtLongevityToday: projection.headline.netWorthAtLongevityToday,
    netWorthAtLongevityFuture: projection.headline.netWorthAtLongevityFuture,
    estateAfterTaxToday: projection.headline.estateAfterTaxToday,
    estateAfterTaxFuture: projection.headline.estateAfterTaxFuture,
    federalTaxOnConversions: conv.reduce((s, c) => s + c.federalTax, 0),
    stateTaxOnConversions: conv.reduce((s, c) => s + c.stateTax, 0),
    premiumEffect: conv.reduce((s, c) => s + c.premiumEffect, 0),
    depletionYear: projection.headline.depletionYear,
  };
}

const DELTA_KEYS: (keyof ConversionOutcomeDelta)[] = [
  'totalConverted',
  'totalConvertedToday',
  'years',
  'lifetimeTaxes',
  'lifetimeTaxesToday',
  'lifetimeRmd',
  'lifetimeRmdToday',
  'lifetimeSurcharges',
  'lifetimeSurchargesToday',
  'netWorthAtLongevityToday',
  'netWorthAtLongevityFuture',
  'estateAfterTaxToday',
  'estateAfterTaxFuture',
  'federalTaxOnConversions',
  'stateTaxOnConversions',
  'premiumEffect',
];

export function conversionDeltaOf(row: ConversionOutcome, baseline: ConversionOutcome): ConversionOutcomeDelta {
  const out = {} as ConversionOutcomeDelta;
  for (const k of DELTA_KEYS) out[k] = row[k] - baseline[k];
  return out;
}

/** A helper failure about the named bracket itself (missing from the table, or the unbounded top one). Anything
 *  else (bad years, bad accounts, pack problems) fails the whole comparison. */
function isBracketProblem(error: unknown): error is PlanError {
  return error instanceof PlanError && /bracket/.test(error.message);
}

export function compareConversionSchedules(plan: Plan, packs: Record<string, Pack>, options: ConversionCompareOptions): ConversionComparison {
  const { band, startYear, fromYear, toYear } = options;
  if (toYear < fromYear) throw new PlanError(`compareConversionSchedules: toYear ${toYear} is before fromYear ${fromYear}`);
  const brackets = options.bracketTopPcts ?? boundedFederalBrackets(plan, packs, fromYear);
  if (brackets.length === 0) throw new PlanError('compareConversionSchedules: no brackets to compare');

  // Every row starts from the plan without an earlier fill-to-bracket schedule, as the helper itself does, so the
  // schedules never stack and the baseline is the same plan with no generated conversions.
  const base: Plan = { ...plan, transfers: plan.transfers.filter((t) => !isFillToBracketTransfer(t)) };
  const run = (p: Plan) => runProjection(p, packs, { band, startYear, lean: true });
  const baselineProjection = run(base);
  const baseline = conversionOutcomeOf(baselineProjection);

  const helperOptions = {
    band,
    startYear,
    fromYear,
    toYear,
    ...accountChoices(options),
  };

  const rows: ConversionScheduleRow[] = brackets.map((bracketTopPct) => {
    let generated;
    try {
      generated = fillToBracket(base, packs, { ...helperOptions, bracketTopPct }).generatedTransfers;
    } catch (error) {
      if (isBracketProblem(error)) return { bracketTopPct, priced: false, reason: error.message };
      throw error;
    }
    if (generated.length === 0) {
      return { bracketTopPct, priced: false, reason: `nothing to convert: other income already reaches the top of the ${bracketTopPct}% bracket in every year from ${fromYear} to ${toYear}` };
    }
    const outcome = conversionOutcomeOf(run({ ...base, transfers: [...base.transfers, ...generated] }));
    return { bracketTopPct, priced: true, outcome, delta: conversionDeltaOf(outcome, baseline) };
  });

  const priced = rows.map((r, i) => (r.priced ? i : -1)).filter((i) => i >= 0);
  const outcomeAt = (i: number): ConversionOutcome => (rows[i] as Extract<ConversionScheduleRow, { priced: true }>).outcome;
  const rankedByEstate = [...priced].sort((a, b) => outcomeAt(b).estateAfterTaxToday - outcomeAt(a).estateAfterTaxToday || a - b);
  const rankedByLifetimeTaxes = [...priced].sort((a, b) => outcomeAt(a).lifetimeTaxes - outcomeAt(b).lifetimeTaxes || a - b);

  return { band, fromYear, toYear, longevityYear: baselineProjection.headline.longevityYear, heirsTaxRatePct: baselineProjection.headline.heirsTaxRatePct, baseline, rows, rankedByEstate, rankedByLifetimeTaxes };
}
