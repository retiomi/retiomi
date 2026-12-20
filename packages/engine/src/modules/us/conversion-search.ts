// Conversion options (Decision 103): a bounded search over conversion schedules, ordered by a goal the household
// picks. The candidates are every federal bracket with an upper bound × each start year among the first 10 of the
// conversion window × each end year from that start to the last of those years × one of three limits (none, under
// the Medicare surcharge, under the marketplace credit). Each is built by the fill-to-bracket helper from the plan
// with its helper-made conversions removed and its typed ones kept, and priced by the deterministic projection on
// the plan's band. It is not a free search over each year's amount, and it never calls an option best.
//
// Cost: the helper settles each year from the years before it only, so the schedule ending in a year is the first
// years of the schedule run to the last searched year. One fill per bracket, start and limit therefore prices every
// end year: the projection with the schedule through a year is the run the fill already made to settle the next.
// A limited fill reuses the unlimited one's years until the limit first binds. Monte Carlo then runs on the first
// three options and the baseline.

import type { Pack } from '@planner/packs';
import { PlanError } from '../../errors.js';
import type { ForecastBand, Plan, Transfer } from '../../model.js';
import { percentile, runMonteCarloDetailed } from '../../monte-carlo.js';
import { runProjectionWithForecast, spendDownForecastOf } from '../../projection.js';
import type {
  ConversionFigure,
  ConversionGoal,
  ConversionLimit,
  ConversionMonteCarlo,
  ConversionOutcome,
  ConversionSearch,
  ConversionSearchFigures,
  ConversionSearchOption,
  ConversionSearchProgress,
  Projection,
} from '../../output.js';
import { boundedFederalBrackets, conversionDeltaOf, conversionOutcomeOf } from './conversion-compare.js';
import { accountChoices, fillRun, prepareFill, scheduleBreak, type FillRun, type FillSetup } from './fill-to-bracket.js';

export interface ConversionSearchOptions {
  goal: ConversionGoal;
  startYear: number;
  /** Default: the plan's own band (`assumptions.forecastMode`), the run the dashboard shows. */
  band?: ForecastBand;
  fromAccountId?: string;
  toAccountId?: string;
  taxFromAccountId?: string;
}

/** Start years searched: the first 10 of the conversion window (Decision 103). */
export const SEARCH_START_YEARS = 10;
/** Options returned, and how many of them get a Monte Carlo run. */
export const SEARCH_OPTIONS = 5;
export const SEARCH_MONTE_CARLO_OPTIONS = 3;
/** With a spend-down target, how many of the estimate's leaders are priced exactly before the options are picked (issue 142). */
export const SEARCH_EXACT_REPRICE = 10;
/** The most Monte Carlo paths an option's run uses. */
export const SEARCH_MONTE_CARLO_PATHS = 1_000;
/** Grid order of the limits. */
export const SEARCH_LIMITS: readonly ConversionLimit[] = ['none', 'medicare', 'marketplace'];

interface Candidate {
  grid: number;
  bracketTopPct: number;
  fromYear: number;
  toYear: number;
  limit: ConversionLimit;
  transfers: Transfer[];
  outcome: ConversionOutcome;
  goalToday: number;
  fill: BuiltFill;
}

/** What the search keeps of one fill: each year's conversions, the outcome with the schedule through each year, and
 *  the years priced on the marketplace. The projections themselves are dropped once read. */
interface BuiltFill {
  byYear: Map<number, Transfer[]>;
  outcomes: Map<number, ConversionOutcome>;
  /** End years whose whole schedule changes a year from how it was settled, with how. */
  breaks: Map<number, 'short' | 'limit'>;
  marketplaceYears: Set<number>;
}

function keep(setup: FillSetup, fr: FillRun): BuiltFill {
  const outcomes = new Map<number, ConversionOutcome>();
  const breaks = new Map<number, 'short' | 'limit'>();
  for (const [y, p] of fr.through) {
    outcomes.set(y, conversionOutcomeOf(p));
    const b = scheduleBreak(setup, fr, y);
    if (b) breaks.set(y, b.kind);
  }
  const lastProjection = fr.through.get(fr.toYear) as Projection;
  const marketplaceYears = new Set(lastProjection.years.filter((r) => r.marketplaceIncomeTest !== undefined).map((r) => r.year));
  return { byYear: fr.byYear, outcomes, breaks, marketplaceYears };
}

const cents = (v: number): string => (Math.round(v * 100) / 100).toFixed(2);

function goalOf(goal: ConversionGoal, o: ConversionOutcome): number {
  return Math.round(goal === 'estate' ? o.estateAfterTaxToday : o.lifetimeTaxesToday + o.lifetimeSurchargesToday);
}

function figure(o: ConversionOutcome, base: ConversionOutcome, today: keyof ConversionOutcome, future: keyof ConversionOutcome): ConversionFigure {
  const t = o[today] as number;
  const f = o[future] as number;
  return { today: t, future: f, changeToday: t - (base[today] as number), changeFuture: f - (base[future] as number) };
}

function figuresOf(goal: ConversionGoal, o: ConversionOutcome, base: ConversionOutcome): ConversionSearchFigures {
  return {
    totalConverted: figure(o, base, 'totalConvertedToday', 'totalConverted'),
    lifetimeTaxes: figure(o, base, 'lifetimeTaxesToday', 'lifetimeTaxes'),
    lifetimeSurcharges: figure(o, base, 'lifetimeSurchargesToday', 'lifetimeSurcharges'),
    estateAfterTax: figure(o, base, 'estateAfterTaxToday', 'estateAfterTaxFuture'),
    goalToday: goalOf(goal, o),
    outcome: o,
  };
}

const LIMIT_WORDS: Record<Exclude<ConversionLimit, 'none'>, string> = {
  medicare: 'the Medicare surcharge',
  marketplace: "the marketplace credit's income limit",
};

/** "Fills the 22% bracket from 2031 to 2038, staying under the Medicare surcharge from 2034." */
export function conversionSentence(bracketTopPct: number, fromYear: number, toYear: number, limit: ConversionLimit, limitFromYear: number | null): string {
  const years = fromYear === toYear ? `in ${fromYear}` : `from ${fromYear} to ${toYear}`;
  let s = `Fills the ${bracketTopPct}% bracket ${years}`;
  if (limit !== 'none' && limitFromYear !== null) s += `, staying under ${LIMIT_WORDS[limit]}${limitFromYear > fromYear ? ` from ${limitFromYear}` : ''}`;
  return `${s}.`;
}

function monteCarloOf(plan: Plan, packs: Record<string, Pack>, transfers: Transfer[], band: ForecastBand, startYear: number): ConversionMonteCarlo {
  const paths = Math.min(plan.assumptions.monteCarloPaths, SEARCH_MONTE_CARLO_PATHS);
  const seed = plan.assumptions.monteCarloSeed;
  const d = runMonteCarloDetailed({ ...plan, transfers }, packs, { band, paths, seed, startYear });
  const sorted = d.estateAfterTaxToday.slice().sort();
  return { paths, seed, successRatePct: d.result.successRatePct, estateAfterTaxP10Today: percentile(sorted, 10), estateAfterTaxP90Today: percentile(sorted, 90) };
}

/**
 * The search, step by step: yields its progress after each fill (one bracket, start and limit, which prices every
 * end year of it) and after each Monte Carlo run, so a caller can report progress and stop between steps. Stopping
 * early discards everything; nothing is written anywhere.
 */
export function* conversionSearchSteps(plan: Plan, packs: Record<string, Pack>, options: ConversionSearchOptions): Generator<ConversionSearchProgress, ConversionSearch, void> {
  const { goal, startYear } = options;
  if (goal !== 'estate' && goal !== 'taxes') throw new PlanError(`conversionSearch: goal must be "estate" or "taxes", got ${JSON.stringify(goal)}`);
  const band = options.band ?? plan.assumptions.forecastMode;
  const accounts = accountChoices(options);
  const exact = prepareFill(plan, packs, { band, startYear, ...accounts });
  // Issue 142: with a spend-down target every projection first forecasts the years ahead, two more whole runs. The
  // build uses the forecast of the plan without the search's conversions for every schedule; the options it puts
  // first are then priced again exactly (below), so what the search returns is never the estimate.
  const lean = { band, startYear, lean: true } as const;
  const forecast = spendDownForecastOf({ ...plan, transfers: exact.baseTransfers }, packs, lean);
  const setup: FillSetup = forecast ? { ...exact, run: (ts) => runProjectionWithForecast({ ...plan, transfers: [...exact.baseTransfers, ...ts] }, packs, lean, forecast) } : exact;
  if (!setup.sources.some((a) => a.balance > 0)) throw new PlanError('conversionSearch: no tax-deferred account holds a balance to convert');

  // The baseline: the plan with every helper-made conversion removed and every typed one kept.
  const baselineProjection = setup.run([]);
  const window = baselineProjection.conversions.window;
  if (!window) throw new PlanError('conversionSearch: the plan has no conversion window (no year without earned income before benefits and required distributions)');
  const from = Math.max(window.fromYear, startYear);
  const last = Math.min(window.toYear, from + SEARCH_START_YEARS - 1);
  const brackets = boundedFederalBrackets(plan, packs, from);
  const starts: number[] = [];
  for (let y = from; y <= last; y++) starts.push(y);
  const pairs = starts.reduce((s, y) => s + (last - y + 1), 0);
  const total = brackets.length * pairs * SEARCH_LIMITS.length;
  const baseline = conversionOutcomeOf(baselineProjection);
  const baselineDepletion = baselineProjection.headline.depletionYear;

  // Build: one fill per bracket, start and limit. A fill the helper cannot build leaves out every candidate it
  // would have priced, with the helper's reason.
  const fills = new Map<string, BuiltFill | { error: string }>();
  const keyOf = (b: number, s: number, l: ConversionLimit) => `${b}|${s}|${l}`;
  let built = 0;
  for (const b of brackets) {
    for (const s of starts) {
      let unlimited: FillRun | null = null;
      for (const l of SEARCH_LIMITS) {
        try {
          const fr: FillRun = l === 'none' ? fillRun(setup, b, s, last, 'none') : unlimited ? fillRun(setup, b, s, last, l, unlimited) : fillRun(setup, b, s, last, l);
          if (l === 'none') unlimited = fr;
          fills.set(keyOf(b, s, l), keep(setup, fr));
        } catch (error) {
          if (!(error instanceof PlanError)) throw error;
          fills.set(keyOf(b, s, l), { error: error.message });
        }
        built += last - s + 1;
        yield { phase: 'pricing', priced: built, total };
      }
    }
  }

  // Price in grid order: bracket, start, end, limit. Equal schedules merge into the first; empty ones are the baseline.
  const seen = new Set<string>();
  const counts = { tried: 0, priced: 0, merged: 0, convertNothing: 0, leftOut: 0 };
  const reasons = new Map<string, number>();
  const leaveOut = (reason: string) => {
    counts.leftOut++;
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  };
  const priced: Candidate[] = [];
  let grid = 0;
  for (const b of brackets) {
    for (const s of starts) {
      for (let e = s; e <= last; e++) {
        for (const l of SEARCH_LIMITS) {
          counts.tried++;
          const at = grid++;
          const fr = fills.get(keyOf(b, s, l)) as BuiltFill | { error: string };
          if ('error' in fr) {
            leaveOut(`the helper could not build it: ${fr.error}`);
            continue;
          }
          const transfers: Transfer[] = [];
          for (let y = s; y <= e; y++) transfers.push(...(fr.byYear.get(y) ?? []));
          if (transfers.length === 0) {
            counts.merged++;
            counts.convertNothing++;
            continue;
          }
          const key = transfers.map((t) => `${t.when.year}:${t.fromAccountId}:${cents(t.amount)}`).join('|');
          if (seen.has(key)) {
            counts.merged++;
            continue;
          }
          seen.add(key);
          const broken = fr.breaks.get(e);
          if (broken) {
            leaveOut(broken === 'limit' ? 'a later conversion lifts an earlier year over its limit' : 'it lists more than an account can convert in one of its years');
            continue;
          }
          const outcome = fr.outcomes.get(e) as ConversionOutcome;
          const d = outcome.depletionYear;
          if (d !== null && (baselineDepletion === null || d < baselineDepletion)) {
            leaveOut(baselineDepletion === null ? 'it runs out of money, and the plan without conversions does not' : 'it runs out of money earlier than the plan without conversions');
            continue;
          }
          counts.priced++;
          priced.push({ grid: at, bracketTopPct: b, fromYear: s, toYear: e, limit: l, transfers, outcome, goalToday: goalOf(goal, outcome), fill: fr });
        }
      }
    }
  }

  const better = goal === 'estate' ? (a: Candidate, b: Candidate) => b.goalToday - a.goalToday : (a: Candidate, b: Candidate) => a.goalToday - b.goalToday;
  const order = (a: Candidate, b: Candidate) => better(a, b) || Math.round(a.outcome.totalConvertedToday) - Math.round(b.outcome.totalConvertedToday) || a.grid - b.grid;
  priced.sort(order);
  let chosen = priced.slice(0, SEARCH_OPTIONS);
  if (forecast) {
    // Build the estimate's leaders again exactly, in its order, until SEARCH_OPTIONS hold up: each with the helper's
    // own exact build for its bracket, years and limit, as fillToBracket makes the card, so the option, its card and
    // what Accept writes are one schedule to the cent. One that the exact build refuses, breaks or runs out earlier
    // is left out with that reason; the options are the best of the rest on their exact figures.
    const held: Candidate[] = [];
    const heldKeys = new Set<string>();
    let k = 0;
    while (k < priced.length && (k < SEARCH_EXACT_REPRICE || held.length < SEARCH_OPTIONS)) {
      const c = priced[k++] as Candidate;
      counts.priced--;
      let fr: FillRun;
      try {
        const unlimited = fillRun(exact, c.bracketTopPct, c.fromYear, c.toYear, 'none');
        fr = c.limit === 'none' ? unlimited : fillRun(exact, c.bracketTopPct, c.fromYear, c.toYear, c.limit, unlimited);
      } catch (error) {
        if (!(error instanceof PlanError)) throw error;
        leaveOut(`the helper could not build it: ${error.message}`);
        continue;
      }
      const built = keep(exact, fr);
      const transfers: Transfer[] = [];
      for (let y = c.fromYear; y <= c.toYear; y++) transfers.push(...(built.byYear.get(y) ?? []));
      const key = transfers.map((t) => `${t.when.year}:${t.fromAccountId}:${cents(t.amount)}`).join('|');
      if (transfers.length === 0 || heldKeys.has(key)) {
        counts.merged++;
        if (transfers.length === 0) counts.convertNothing++;
        continue;
      }
      const broken = built.breaks.get(c.toYear);
      const outcome = built.outcomes.get(c.toYear) as ConversionOutcome;
      const d = outcome.depletionYear;
      const reason = broken
        ? broken === 'limit' ? 'a later conversion lifts an earlier year over its limit' : 'it lists more than an account can convert in one of its years'
        : d !== null && (baselineDepletion === null || d < baselineDepletion)
          ? baselineDepletion === null ? 'it runs out of money, and the plan without conversions does not' : 'it runs out of money earlier than the plan without conversions'
          : null;
      if (reason) {
        leaveOut(reason);
        continue;
      }
      counts.priced++;
      heldKeys.add(key);
      held.push({ ...c, transfers, outcome, goalToday: goalOf(goal, outcome), fill: built });
    }
    chosen = held.sort(order).slice(0, SEARCH_OPTIONS);
  }

  const limitFromYear = (c: Candidate): number | null => {
    if (c.limit === 'none') return null;
    for (let y = c.fromYear; y <= c.toYear; y++) {
      if (c.limit === 'medicare' ? setup.medicareApplies(y) : c.fill.marketplaceYears.has(y)) return y;
    }
    return null;
  };
  const options_: ConversionSearchOption[] = chosen.map((c) => {
    const lf = limitFromYear(c);
    return {
      ...figuresOf(goal, c.outcome, baseline),
      bracketTopPct: c.bracketTopPct,
      fromYear: c.fromYear,
      toYear: c.toYear,
      limit: c.limit,
      limitFromYear: lf,
      sentence: conversionSentence(c.bracketTopPct, c.fromYear, c.toYear, c.limit, lf),
      conversions: c.transfers.map((t) => ({ year: t.when.year, fromAccountId: t.fromAccountId, amount: t.amount })),
      generatedTransfers: c.transfers,
      delta: conversionDeltaOf(c.outcome, baseline),
    };
  });
  const baselineFigures = figuresOf(goal, baseline, baseline);

  // Monte Carlo on the first three options and the baseline.
  const mcCount = Math.min(SEARCH_MONTE_CARLO_OPTIONS, options_.length);
  const mcTotal = mcCount + 1;
  baselineFigures.monteCarlo = monteCarloOf(plan, packs, setup.baseTransfers, band, startYear);
  yield { phase: 'monteCarlo', priced: 1, total: mcTotal };
  for (let i = 0; i < mcCount; i++) {
    const o = options_[i] as ConversionSearchOption;
    o.monteCarlo = monteCarloOf(plan, packs, [...setup.baseTransfers, ...o.generatedTransfers], band, startYear);
    yield { phase: 'monteCarlo', priced: i + 2, total: mcTotal };
  }

  const leftOutReasons = [...reasons.entries()].map(([reason, count]) => ({ reason, count }));
  let noOptionReason: string | null = null;
  if (options_.length === 0) {
    noOptionReason =
      counts.leftOut === 0
        ? 'Every schedule converts nothing: other income already fills each bracket in those years.'
        : `Every schedule that converts something was left out: ${(leftOutReasons[0] as { reason: string }).reason}.`;
  }
  return {
    goal,
    band,
    window: { fromYear: window.fromYear, toYear: window.toYear },
    searchedFromYear: from,
    searchedToYear: last,
    brackets,
    longevityYear: baselineProjection.headline.longevityYear,
    heirsTaxRatePct: baselineProjection.headline.heirsTaxRatePct,
    baseline: baselineFigures,
    options: options_,
    counts,
    leftOutReasons,
    noOptionReason,
  };
}

/** The whole search in one call. */
export function searchConversions(plan: Plan, packs: Record<string, Pack>, options: ConversionSearchOptions): ConversionSearch {
  const steps = conversionSearchSteps(plan, packs, options);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}
