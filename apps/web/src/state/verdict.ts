// Whether a plan holds enough for a verdict (issue 206). A plan missing what any retirement plan needs gets no chance of
// success and no net worth at the end: the dashboard says "Can't tell yet" and names what is missing, and the
// assistant's projection.run says the same. One function serves both, so the page and the reply cannot disagree.
//
// Not ready when any of these holds: no person; no savings or investment account with a balance; a retirement year in
// which no spending line or one-time cost the household entered runs (the run's own spending is not read, because it
// carries the home's tax, insurance and upkeep, so a plan with a home and nothing else would pass); no home and no
// rent; a year in which a person has stopped work, is under 65 and has no health cover. Zero retirement income does not
// block a verdict: living on savings until benefits start is a real plan.

import { US_PATHS, usPlan, type Plan, type Projection, type YearMonth } from '@planner/engine';
import { planCoverage } from './coverage.js';

export interface VerdictMissing {
  id: string;
  label: string;
  path: string;
}

export type VerdictReadiness = { ready: true } | { ready: false; missing: VerdictMissing[] };

const before = (a: YearMonth, b: YearMonth) => a.year < b.year || (a.year === b.year && a.month < b.month);

/** True when a budget line with an amount runs in at least one month of `year`. */
function lineRunsIn(line: Plan['budget'][number], year: number): boolean {
  if (!(line.amount > 0)) return false;
  const startsAfter = line.start !== null && line.start.year > year;
  const endsBefore = line.end !== null && line.end.year < year;
  return !startsAfter && !endsBefore;
}

function spendingYears(plan: Plan, projection: Pick<Projection, 'years'> | null, today: YearMonth): number[] {
  const dates = plan.household.people.map((p) => p.retirement).filter((r): r is YearMonth => !!r && typeof r.year === 'number');
  if (dates.length === 0) return [];
  const first = dates.reduce((a, b) => (before(b, a) ? b : a));
  const from = Math.max(first.year, today.year);
  const years = projection ? projection.years.map((y) => y.year) : [from];
  return years.filter((y) => y >= from);
}

export function verdictReadiness(plan: Plan, projection: Pick<Projection, 'years'> | null, today: YearMonth): VerdictReadiness {
  const missing: VerdictMissing[] = [];
  const people = plan.household.people;
  if (people.length === 0) missing.push({ id: 'household:people', label: 'Who is in the plan', path: 'household.people' });
  if (!plan.accounts.some((a) => a.balance > 0)) missing.push({ id: 'accounts:any', label: 'Savings and investment accounts', path: 'accounts' });

  const years = spendingYears(plan, projection, today);
  const spends = (year: number) => plan.budget.some((l) => lineRunsIn(l, year)) || plan.oneTime.some((o) => o.amount > 0 && o.when.year === year);
  // no retirement year to test (nobody retires inside the plan) still needs some spending entered
  if (years.length === 0 ? !plan.budget.some((l) => l.amount > 0) && !plan.oneTime.some((o) => o.amount > 0) : years.some((y) => !spends(y))) {
    missing.push({ id: 'expenses:spending', label: 'Spending in retirement', path: 'budget' });
  }

  const home = planCoverage(plan, today).topics.flatMap((t) => t.facts).find((f) => f.id === 'home:primary');
  if (home?.state === 'missing') missing.push({ id: 'home:primary', label: 'Your home, or your rent', path: 'realEstate' });

  // a segment of "none" is no cover; ages past the person's planned lifetime or the projection's last year are not asked for
  const segments = usPlan(plan).coverage.segments.filter((s) => s.coverage !== 'none');
  const lastYear = projection && projection.years.length > 0 ? projection.years[projection.years.length - 1]!.year : null;
  const uncovered = people.some((p) => {
    if (!p.retirement || !p.birth) return false;
    const fromAge = Math.max(p.retirement.year, today.year) - p.birth.year;
    const lastAge = Math.min(64, p.longevityAge, lastYear === null ? 64 : lastYear - p.birth.year);
    for (let age = fromAge; age <= lastAge; age++) {
      if (!segments.some((s) => s.personId === p.id && s.fromAge <= age && age <= s.toAge)) return true;
    }
    return false;
  });
  if (uncovered) missing.push({ id: 'healthcare:before-65', label: 'Health cover before 65', path: US_PATHS.segments });

  return missing.length === 0 ? { ready: true } : { ready: false, missing };
}
