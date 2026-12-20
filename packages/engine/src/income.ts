// Income streams: monthly amounts with a cost-of-living adjustment by category, a windfall paid once at its
// start, and the survivor share of a pension or annuity after its owner's death. Work and other income stop at
// the owner's death; a jointly owned stream runs while anyone is alive.

import type { IncomeStream, YearMonth } from './model.js';
import { compareYearMonth, inRange } from './time.js';

export interface StreamMonth {
  /** Today's-dollar amount this month before the COLA factor. */
  amount: number;
  /** True when the amount is the survivor share. */
  survivor: boolean;
}

export function streamForMonth(stream: IncomeStream, ym: YearMonth, isAlive: (ownerId: string) => boolean, anyAlive: boolean): StreamMonth {
  if (stream.kind === 'windfall') {
    return { amount: compareYearMonth(stream.from, ym) === 0 ? stream.amountPerYear : 0, survivor: false };
  }
  if (!inRange(ym, stream.from, stream.to)) return { amount: 0, survivor: false };
  const monthly = stream.amountPerYear / 12;
  if (stream.ownerId === 'joint') return { amount: anyAlive ? monthly : 0, survivor: false };
  if (isAlive(stream.ownerId)) return { amount: monthly, survivor: false };
  if ((stream.kind === 'pension' || stream.kind === 'annuity') && stream.survivorPct !== undefined && anyAlive) {
    return { amount: (monthly * stream.survivorPct) / 100, survivor: true };
  }
  return { amount: 0, survivor: false };
}

/** The multiplier on a stream's amount in a year: a set yearly rise from its start (Decision 86) when it has one, else
 *  its inflation category's factor, else 1. */
export function streamGrowth(stream: IncomeStream, year: number, categoryFactor: (cat: Exclude<IncomeStream['colaCategory'], 'none'>) => number): number {
  if ((stream.kind === 'pension' || stream.kind === 'annuity') && stream.colaFixedPct !== undefined) {
    return Math.pow(1 + stream.colaFixedPct / 100, Math.max(0, year - stream.from.year));
  }
  return stream.colaCategory === 'none' ? 1 : categoryFactor(stream.colaCategory);
}

/** The taxable share of a stream's payment, 0 to 1 (Decision 86). */
export function taxableShare(stream: IncomeStream): number {
  if (!stream.taxable) return 0;
  if ((stream.kind === 'pension' || stream.kind === 'annuity') && stream.taxablePct !== undefined) return Math.min(100, Math.max(0, stream.taxablePct)) / 100;
  return 1;
}
