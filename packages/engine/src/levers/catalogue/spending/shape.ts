// Spending shape versus flat: higher early, lower later, higher again for care. Each undecided budget line is split
// at the older person's 75th and 85th birthdays into 1.10x, 0.90x and 1.05x pieces.

import { clonePlan, decidedEntityIds, olderPerson, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { BudgetLine, Plan, YearMonth } from '../../../model.js';
import { addMonths, compareYearMonth } from '../../../time.js';

export const SHAPE = { early: 1.1, middle: 0.9, late: 1.05 } as const;
export const SHAPE_AGES = { middleFrom: 75, lateFrom: 85 } as const;

function clip(line: BudgetLine, start: YearMonth | null, end: YearMonth | null, factor: number, suffix: string): BudgetLine | null {
  const s = line.start && start ? (compareYearMonth(line.start, start) > 0 ? line.start : start) : (line.start ?? start);
  const e = line.end && end ? (compareYearMonth(line.end, end) < 0 ? line.end : end) : (line.end ?? end);
  if (s && e && compareYearMonth(s, e) > 0) return null;
  return { ...line, id: `${line.id}:${suffix}`, amount: line.amount * factor, start: s, end: e };
}

export function shapeSpending(plan: Plan): Plan {
  const decided = decidedEntityIds(plan);
  const older = olderPerson(plan);
  const middle: YearMonth = { year: older.birth.year + SHAPE_AGES.middleFrom, month: older.birth.month };
  const late: YearMonth = { year: older.birth.year + SHAPE_AGES.lateFrom, month: older.birth.month };
  const out = clonePlan(plan);
  const budget: BudgetLine[] = [];
  for (const l of out.budget) {
    if (decided.has(l.id)) {
      budget.push(l);
      continue;
    }
    for (const piece of [clip(l, null, addMonths(middle, -1), SHAPE.early, 'early'), clip(l, middle, addMonths(late, -1), SHAPE.middle, 'middle'), clip(l, late, null, SHAPE.late, 'late')]) {
      if (piece) budget.push(piece);
    }
  }
  out.budget = budget;
  return out;
}

export const entry: LeverEntry = {
  id: 'spending.shape',
  group: 'spending',
  label: 'Shape spending: more early, less later, more for care',
  description: 'Budget at 110% until 75, 90% from 75 to 84, 105% from 85, instead of flat.',
  reversibility: 'reversible',
  effort: 'life-change',
  binding: { kind: 'spending-cut' },
  applies: (plan) => (plan.budget.some((l) => !decidedEntityIds(plan).has(l.id)) ? 'budget lines can be shaped by age' : null),
  apply: (plan) => shapeSpending(plan),
};

export const module: CatalogueModule = { entries: () => [entry] };
