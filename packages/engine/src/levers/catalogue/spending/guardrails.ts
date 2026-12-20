// Guardrails: cut discretionary spending 5% in the year after a year with a negative return. The rule depends on
// the realised path, and the core has no spending rule that reads realised returns, so phase 1 prices it on the
// expected path only (Decision 8 puts guardrails proper in phase 2): the years following a negative expected-path
// return are cut; with a positive expected return every year the row prices at zero and sorts last.

import { clonePlan, decidedEntityIds, type CatalogueModule, type LeverContext, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';
import { compareYearMonth } from '../../../time.js';

export const GUARDRAIL_CUT = 0.05;

export function badYears(plan: Plan, ctx: LeverContext): number[] {
  const out: number[] = [];
  for (const y of ctx.baseline.years) {
    let growth = 0;
    for (const v of Object.values(y.growth)) growth += v;
    if (y.liquidStart > 0 && growth < 0) out.push(y.year + 1);
  }
  return out;
}

export const entry: LeverEntry = {
  id: 'spending.guardrails',
  group: 'spending',
  label: 'Guardrails: 5% less after a bad year',
  description: 'Discretionary spending drops 5% in the year after a negative return. Priced on the expected path only.',
  reversibility: 'reversible',
  effort: 'some-admin',
  binding: { kind: 'spending-cut' },
  applies: (plan) => (plan.budget.some((l) => !l.essential && !decidedEntityIds(plan).has(l.id)) ? 'discretionary lines exist to guard' : null),
  apply: (plan, ctx) => {
    const years = badYears(plan, ctx);
    const out = clonePlan(plan);
    if (years.length === 0) return out;
    const decided = decidedEntityIds(plan);
    const extra: Plan['budget'] = [];
    for (const l of out.budget) {
      if (l.essential || decided.has(l.id)) continue;
      for (const y of years) {
        // a negative line for the guarded year removes 5% of the line for that year, within the line's own dates
        const jan = { year: y, month: 1 };
        const dec = { year: y, month: 12 };
        const start = l.start && compareYearMonth(l.start, jan) > 0 ? l.start : jan;
        const end = l.end && compareYearMonth(l.end, dec) < 0 ? l.end : dec;
        if (compareYearMonth(start, end) > 0) continue;
        extra.push({ ...l, id: `${l.id}:guardrail:${y}`, amount: -l.amount * GUARDRAIL_CUT, start, end });
      }
    }
    out.budget.push(...extra);
    return out;
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
