// Retire two years later: every person's retirement date moves out 24 months and the work income that ends with it
// runs 24 months longer. Applies while someone is still working at the start year, and only to them.

import { clonePlan, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';
import { addMonths, compareYearMonth } from '../../../time.js';

/** A work stream still running at the start year: no end date, or one on or after it. A job that has ended is history. */
export function runningWork(s: Plan['income'][number], startYear: number): boolean {
  return s.kind === 'work' && (s.to === null || compareYearMonth(s.to, { year: startYear, month: 1 }) >= 0);
}

/** Whether the person's retirement date is still ahead at the start year. */
export function notYetRetired(p: Plan['household']['people'][number], startYear: number): boolean {
  return compareYearMonth(p.retirement, { year: startYear, month: 1 }) >= 0;
}

/** The work a retirement lever acts on: streams still running at the start year whose owner has not yet retired. A
 *  job that has ended, and the income of a person whose retirement date has passed, are left as the plan has them.
 *  Joint work is the household's: it counts while anyone is yet to retire, and never as one person's own. */
export function workToRetireFrom(plan: Plan, startYear: number, personId?: string): Plan['income'] {
  const working = new Set<string>(plan.household.people.filter((p) => notYetRetired(p, startYear) && (personId === undefined || p.id === personId)).map((p) => p.id));
  if (personId === undefined && working.size > 0) working.add('joint');
  return plan.income.filter((s) => runningWork(s, startYear) && working.has(s.ownerId));
}

export function stillWorking(plan: Plan, startYear: number): boolean {
  return workToRetireFrom(plan, startYear).length > 0;
}

/** Move retirement by `months`: the dates of people not yet retired at the start year, and the end of their work
 *  still running then. A person already retired, their income, and a job already ended are left as they are. */
export function shiftRetirement(plan: Plan, months: number, startYear: number, onlyPersonId?: string): Plan {
  const out = clonePlan(plan);
  for (const p of out.household.people) {
    if (onlyPersonId !== undefined && p.id !== onlyPersonId) continue;
    if (notYetRetired(p, startYear)) p.retirement = addMonths(p.retirement, months);
  }
  for (const s of workToRetireFrom(out, startYear, onlyPersonId)) {
    if (s.to !== null) s.to = addMonths(s.to, months);
  }
  return out;
}

export const entry: LeverEntry = {
  id: 'time.retire-later',
  group: 'time-and-work',
  label: 'Retire two years later',
  description: 'Every retirement date moves out two years and work income runs two years longer.',
  reversibility: 'reversible',
  effort: 'life-change',
  exclusiveGroup: 'retirement-date',
  applies: (plan, ctx) => (stillWorking(plan, ctx.startYear) ? 'someone is still working' : null),
  apply: (plan, ctx) => shiftRetirement(plan, 24, ctx.startYear),
};

export const module: CatalogueModule = { entries: () => [entry] };
