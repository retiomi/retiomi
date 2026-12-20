// Year-month arithmetic. The engine has no Date: every instant is { year, month } with month 1..12.

import type { Person, Plan, YearMonth } from './model.js';

export function toMonthNumber(ym: YearMonth): number {
  return ym.year * 12 + (ym.month - 1);
}

export function fromMonthNumber(n: number): YearMonth {
  return { year: Math.floor(n / 12), month: (n % 12) + 1 };
}

/** Signed months from a to b (b - a). */
export function monthsBetween(a: YearMonth, b: YearMonth): number {
  return toMonthNumber(b) - toMonthNumber(a);
}

export function addMonths(ym: YearMonth, n: number): YearMonth {
  return fromMonthNumber(toMonthNumber(ym) + n);
}

export function compareYearMonth(a: YearMonth, b: YearMonth): number {
  return toMonthNumber(a) - toMonthNumber(b);
}

/** Inclusive range test; `to` null means open-ended. */
export function inRange(ym: YearMonth, from: YearMonth | null, to: YearMonth | null): boolean {
  const n = toMonthNumber(ym);
  if (from && n < toMonthNumber(from)) return false;
  if (to && n > toMonthNumber(to)) return false;
  return true;
}

/** Age attained during the calendar year (birthday falls inside it). Used for age-ranged rules. */
export function ageAtYearEnd(birth: YearMonth, year: number): number {
  return year - birth.year;
}

/** Age on the first day of the year, the age an insurer rates a plan year on. */
export function ageAtYearStart(birth: YearMonth, year: number): number {
  return year - birth.year - (birth.month > 1 ? 1 : 0);
}

/** Completed age in whole months at the start of the given month. */
export function ageInMonths(birth: YearMonth, ym: YearMonth): number {
  return monthsBetween(birth, ym);
}

/** The month a person reaches an age given in years, allowing halves (66.5). */
export function monthAtAge(birth: YearMonth, age: number): YearMonth {
  return addMonths(birth, Math.round(age * 12));
}

/** The first January after the later retirement, or the start year when everyone has already retired. */
/** Where a strategy phase "from retirement" starts: the retirement of whoever retires last, or the plan's start for
 *  a household with nobody in it. One rule for the presets, guardrails and spend-down. */
export function lastRetirementStart(plan: Plan): { kind: 'retirement'; personId: string } | { kind: 'start' } {
  const last = [...plan.household.people].sort((a, b) => b.retirement.year * 12 + b.retirement.month - (a.retirement.year * 12 + a.retirement.month))[0];
  return last ? { kind: 'retirement', personId: last.id } : { kind: 'start' };
}

export function retirementYear(plan: Plan, startYear: number): number {
  let latest = startYear;
  for (const p of plan.household.people) {
    const y = p.retirement.year + (p.retirement.month > 1 ? 1 : 0);
    if (y > latest) latest = y;
  }
  return latest;
}

/** The year each person reaches longevity, and dies at its end. */
export function deathYear(person: Person): number {
  return person.birth.year + person.longevityAge;
}

/** The last year of the projection: the later longevity year. */
export function longevityYear(plan: Plan): number {
  return Math.max(...plan.household.people.map(deathYear));
}
