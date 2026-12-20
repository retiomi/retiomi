// The 4% rule as a benchmark (Decision 77, issue 4): a fixed reference the plan is measured against, the way a fund is
// set beside an index. It never changes the plan: the plan's projection and Monte Carlo are read, never rerun with
// anything altered. The rule's path starts at the plan's savings at retirement (expected band), draws 4% of them in
// the first retirement year and that dollar amount raised with general inflation every year after, whatever the
// markets do, and its chance of lasting is read on the plan's own Monte Carlo draws (createDraws), same seed, same
// years, same horizon, with the savings held in the plan's own mix at retirement and rebalanced each year.

import { planDraw, yearSpending } from './lifetime.js';
import { createDraws } from './monte-carlo.js';
import type { ForecastBand, Plan } from './model.js';
import { bandRate } from './accounts.js';
import type { Projection, YearRow } from './output.js';
import type { Report } from './report.js';
import { retirementYear } from './time.js';

/** Bengen (1994) found 4% of savings, raised with inflation, lasted every 30-year retirement in US market history
 *  from 1926 with about half in stocks. Longer retirements get a lower rate beside it. */
export const RULE_RATE_PCT = 4;
/** Shown beside the 4% rate when retirement runs longer than this many years. */
export const RULE_HORIZON_YEARS = 30;
/** A lower rate for retirements past 30 years: a conservative rule of thumb chosen for this planner, not a study's
 *  finding, and labelled so (Decision 77). */
export const LONG_RULE_RATE_PCT = 3.5;

export interface BenchmarkRate {
  ratePct: number;
  /** The first year's withdrawal, today's dollars; the same every year in today's dollars. */
  withdrawalToday: number;
  /** Share of Monte Carlo paths on which the rule's savings last to the end of the plan. */
  successRatePct: number;
  /** The first year a path runs out, on the median failing path; null when none fails. */
  medianDepletionYear: number | null;
}

export interface FourPercentBenchmark {
  /** The first full year of retirement (the January after the later retirement). */
  retirementYear: number;
  /** Years from retirement to the end of the plan, both counted. */
  horizonYears: number;
  /** Spending in the first retirement year (budget, healthcare and one-time costs), today's dollars. */
  firstYearSpendingToday: number;
  /** 25 times that spending, today's dollars: the savings the rule says that spending needs. */
  fireNumberToday: number;
  /** Savings at the start of the first retirement year in the plan's projection, today's dollars. */
  savingsAtRetirementToday: number;
  /** Savings at retirement less the FIRE number, today's dollars: above zero, the plan is past the number. */
  gapToday: number;
  /** General inflation from today to the retirement year: future dollars then = today's dollars x this. */
  retirementDeflator: number;
  /** The 4% rate, and the lower rate too when retirement runs past 30 years. */
  rates: BenchmarkRate[];
  /** Each retirement year: what the 4% rule draws and what the plan draws from savings (spending, taxes and debt
   *  payments less income, never below zero), today's dollars. */
  byYear: { year: number; ruleToday: number; planToday: number; ruleFuture: number; planFuture: number }[];
  /** The plan's own chance of lasting, from its Monte Carlo run on the same draws, for the side-by-side. */
  planSuccessRatePct: number;
  paths: number;
  seed: number;
  /** Why a longer retirement gets a lower rate; null for 30 years or fewer. */
  caveat: string | null;
}

/**
 * The benchmark for a plan, from its expected-band projection and its own Monte Carlo success rate. Returns null when
 * the plan has no retirement year inside its horizon or no savings at retirement.
 */
export function fourPercentBenchmark(
  plan: Plan,
  projection: Projection,
  o: { band: ForecastBand; seed: number; paths: number; planSuccessRatePct: number },
): FourPercentBenchmark | null {
  const start = projection.startYear;
  const end = projection.endYear;
  const R = retirementYear(plan, start);
  const i = projection.years.findIndex((y) => y.year === R);
  const row = projection.years[i];
  if (!row || row.liquidStart <= 0) return null;
  const toToday = (v: number, deflator: number) => v / deflator;
  const horizonYears = end - R + 1;
  const firstYearSpendingToday = toToday(yearSpending(row), row.deflator);
  const savingsAtRetirementToday = toToday(row.liquidStart, row.deflator);

  // The plan's mix at the start of the retirement year, held fixed and rebalanced every January.
  const opening: Record<string, number> = i > 0 ? projection.years[i - 1]!.balancesEnd : Object.fromEntries(plan.accounts.map((a) => [a.id, a.balance]));
  const ids = plan.accounts.map((a) => a.id);
  const total = ids.reduce((s, id) => s + Math.max(0, opening[id] ?? 0), 0);
  const weights = ids.map((id) => (total > 0 ? Math.max(0, opening[id] ?? 0) / total : 1 / ids.length));

  const ratePcts = horizonYears > RULE_HORIZON_YEARS ? [RULE_RATE_PCT, LONG_RULE_RATE_PCT] : [RULE_RATE_PCT];
  // Withdrawals in future dollars, year by year: the first year's amount raised with general inflation (the deflator).
  const years = projection.years.slice(i);
  const draws = createDraws(plan, { band: o.band, seed: o.seed, startYear: start, endYear: end });
  const success = ratePcts.map(() => 0);
  const depleted: number[][] = ratePcts.map(() => []);
  for (let p = 0; p < o.paths; p++) {
    draws.drawPath(p);
    ratePcts.forEach((rate, k) => {
      const first = (row.liquidStart * rate) / 100;
      let b = row.liquidStart;
      let ranOut: number | null = null;
      for (const y of years) {
        b -= (first * y.deflator) / row.deflator;
        if (b < 0) {
          ranOut = y.year;
          break;
        }
        let r = 0;
        ids.forEach((id, j) => (r += (weights[j] as number) * draws.yearlyReturnPct(id, y.year)));
        b *= 1 + r / 100;
      }
      if (ranOut === null) success[k] = (success[k] as number) + 1;
      else depleted[k]!.push(ranOut);
    });
  }

  const rates: BenchmarkRate[] = ratePcts.map((rate, k) => {
    const d = depleted[k]!.sort((a, b) => a - b);
    return {
      ratePct: rate,
      withdrawalToday: (savingsAtRetirementToday * rate) / 100,
      successRatePct: (100 * (success[k] as number)) / o.paths,
      medianDepletionYear: d.length ? (d[Math.floor((d.length - 1) / 2)] as number) : null,
    };
  });
  const firstRule = (savingsAtRetirementToday * RULE_RATE_PCT) / 100;
  return {
    retirementYear: R,
    horizonYears,
    retirementDeflator: row.deflator,
    firstYearSpendingToday,
    fireNumberToday: 25 * firstYearSpendingToday,
    savingsAtRetirementToday,
    gapToday: savingsAtRetirementToday - 25 * firstYearSpendingToday,
    rates,
    byYear: years.map((y) => ({ year: y.year, ruleToday: firstRule, planToday: toToday(planDraw(y), y.deflator), ruleFuture: firstRule * y.deflator, planFuture: planDraw(y) })),
    planSuccessRatePct: o.planSuccessRatePct,
    paths: o.paths,
    seed: o.seed,
    caveat:
      horizonYears > RULE_HORIZON_YEARS
        ? `The 4% rule comes from 30-year retirements. Yours runs ${horizonYears} years, so ${LONG_RULE_RATE_PCT}% is shown beside it: a more cautious rule of thumb for longer retirements, not a study's finding.`
        : null,
  };
}


export interface FourPercentReference {
  retirementYear: number;
  ratePct: number;
  /** The rule's first-year withdrawal, in the report's today's dollars. */
  firstDrawToday: number;
  /** Aligned with `report.years`; null before the first retirement year. In the report's today's dollars. */
  byYear: {
    year: number;
    /** What the rule draws that year (less once its savings run out). */
    drawToday: number | null;
    /** The rule's savings at the end of the year, at the band's mean returns in the plan's mix at retirement. */
    savingsToday: number | null;
    /** The plan's net worth with its savings swapped for the rule's: home, debts and everything else as in the plan. */
    netWorthToday: number | null;
    /** Money in that year with the plan's draw from savings swapped for the rule's. */
    cashInToday: number | null;
  }[];
}

/**
 * The 4% rule as a fixed reference line for the Reports (Decision 81, issue 4): no market randomness, the band's mean
 * return every year on the plan's own mix of savings at retirement, the first year's 4% raised with general inflation.
 * Figures are deflated with the report's own deflator so they sit on its charts. Returns null when the plan has no
 * retirement year inside its horizon or no savings at retirement. It never changes the plan.
 */
export function fourPercentReference(plan: Plan, projection: Projection, report: Report, band: ForecastBand): FourPercentReference | null {
  const R = retirementYear(plan, projection.startYear);
  const i = projection.years.findIndex((y) => y.year === R);
  const row = projection.years[i];
  if (!row || row.liquidStart <= 0) return null;
  const opening: Record<string, number> = i > 0 ? projection.years[i - 1]!.balancesEnd : Object.fromEntries(plan.accounts.map((a) => [a.id, a.balance]));
  const total = plan.accounts.reduce((s, a) => s + Math.max(0, opening[a.id] ?? 0), 0);
  const meanPct = plan.accounts.reduce((s, a) => s + (total > 0 ? Math.max(0, opening[a.id] ?? 0) / total : 1 / plan.accounts.length) * bandRate(plan.assumptions.returnProfile, a, band), 0);
  const defl = (y: YearRow) => (report.deflator === 'lived' ? y.livedDeflator : y.deflator);
  const first = (row.liquidStart * RULE_RATE_PCT) / 100;
  let b = row.liquidStart;
  const byYear = projection.years.map((y, k) => {
    if (y.year < R) return { year: y.year, drawToday: null, savingsToday: null, netWorthToday: null, cashInToday: null };
    const want = (first * y.deflator) / row.deflator;
    const draw = Math.min(want, Math.max(0, b));
    b = Math.max(0, b - draw) * (1 + meanPct / 100);
    const d = defl(y);
    const flow = report.flows.byYear[k]!;
    const inToday = flow.sources.reduce((s, p) => s + p.value, 0);
    const planFromSavings = flow.sources.find((p) => p.key === 'fromSavings')?.value ?? 0;
    return {
      year: y.year,
      drawToday: draw / d,
      savingsToday: b / d,
      netWorthToday: (y.netWorthEnd - y.liquidEnd + b) / d,
      cashInToday: inToday - planFromSavings + draw / d,
    };
  });
  return { retirementYear: R, ratePct: RULE_RATE_PCT, firstDrawToday: first / defl(row), byYear };
}
