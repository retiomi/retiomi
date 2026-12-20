// Lifetime figures from a projection, in future dollars and in today's dollars under both deflators, each year
// deflated by its own deflator (Decision 37). The engine owns these sums so the app shows them without computing.

import { toToday } from './deflate.js';
import type { Projection, YearRow } from './output.js';

/** A figure in future dollars and in today's dollars under the general and the lived deflator. */
export interface DualFigure {
  future: number;
  today: number;
  todayLived: number;
}

/** A year's spending: living expenses, healthcare and one-time expenses (taxes are separate). */
export function yearSpending(y: YearRow): number {
  return y.expenses + y.healthcare + y.oneTime;
}

/** What savings had to cover in a year: spending, taxes and debt payments less income, never below zero. Read from
 *  the year's flows rather than its withdrawals, so a year paid from cash counts the same as one paid from an account. */
export function planDraw(y: YearRow): number {
  return Math.max(0, yearSpending(y) + y.taxes.total + y.debtPayments - y.income);
}

/** The sum of one yearly figure over the projection. */
export function lifetimeSum(years: readonly YearRow[], pick: (y: YearRow) => number): DualFigure {
  let future = 0;
  let today = 0;
  let todayLived = 0;
  for (const y of years) {
    const v = pick(y);
    future += v;
    today += toToday(v, y.deflator);
    todayLived += toToday(v, y.livedDeflator);
  }
  return { future, today, todayLived };
}

export interface LifetimeFigures {
  netWorth: DualFigure;
  /** Net worth less the heirs' tax on the ending tax-deferred balances (Decision 102), in the same three dollars. */
  estateAfterTax: DualFigure;
  spending: DualFigure;
  taxes: DualFigure;
  healthcare: DualFigure;
  travel: DualFigure;
}

export function lifetimeFigures(p: Projection): LifetimeFigures {
  const last = p.years[p.years.length - 1];
  if (!last) throw new Error('lifetimeFigures: the projection has no years');
  return {
    netWorth: { future: p.headline.netWorthAtLongevityFuture, today: p.headline.netWorthAtLongevityToday, todayLived: toToday(p.headline.netWorthAtLongevityFuture, last.livedDeflator) },
    estateAfterTax: { future: p.headline.estateAfterTaxFuture, today: p.headline.estateAfterTaxToday, todayLived: toToday(p.headline.estateAfterTaxFuture, last.livedDeflator) },
    spending: lifetimeSum(p.years, yearSpending),
    taxes: lifetimeSum(p.years, (y) => y.taxes.total),
    healthcare: lifetimeSum(p.years, (y) => y.healthcare),
    travel: lifetimeSum(p.years, (y) => y.expensesByCategory.travel),
  };
}
