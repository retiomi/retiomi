// Part-time or consulting income for the first three years of retirement: a quarter of each person's final work
// income, taxable, for 36 months after their retirement date. Final work income is the work still running at the
// start year; a job that ended before it is not counted, and a person with none gets no part-time income.

import { clonePlan, type CatalogueModule, type LeverEntry } from '../../index.js';
import { addMonths, compareYearMonth } from '../../../time.js';
import { stillWorking, workToRetireFrom } from './retire-later.js';

export const PART_TIME_SHARE = 0.25;
export const PART_TIME_YEARS = 3;

export const entry: LeverEntry = {
  id: 'time.part-time',
  group: 'time-and-work',
  label: 'Part-time income for the first three years',
  description: 'A quarter of each person\'s final work income continues for three years after retirement.',
  reversibility: 'reversible',
  effort: 'life-change',
  applies: (plan, ctx) => (stillWorking(plan, ctx.startYear) ? 'work income exists to continue part-time' : null),
  apply: (plan, ctx) => {
    const out = clonePlan(plan);
    for (const p of out.household.people) {
      const work = workToRetireFrom(plan, ctx.startYear, p.id);
      if (work.length === 0) continue;
      const total = work.reduce((s, w) => s + w.amountPerYear, 0);
      const from = addMonths(p.retirement, 1);
      const to = addMonths(from, PART_TIME_YEARS * 12 - 1);
      if (compareYearMonth(to, from) < 0) continue;
      out.income.push({ id: `part-time:${p.id}`, label: `part-time (${p.label})`, ownerId: p.id, kind: 'work', amountPerYear: total * PART_TIME_SHARE, from, to, colaCategory: 'general', taxable: true });
    }
    return out;
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
