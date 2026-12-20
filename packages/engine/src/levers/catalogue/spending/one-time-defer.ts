// Each large one-time expense deferred three years: one row per expense of at least the threshold, skipping any
// the household has marked as a decision.

import { clonePlan, decidedEntityIds, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';

export const LARGE_ONE_TIME = 10_000;
export const DEFER_YEARS = 3;

export function largeOneTime(plan: Plan, startYear: number): Plan['oneTime'] {
  const decided = decidedEntityIds(plan);
  return plan.oneTime.filter((o) => o.amount >= LARGE_ONE_TIME && o.when.year >= startYear && !decided.has(o.id));
}

export const module: CatalogueModule = {
  entries: (plan, ctx) =>
    largeOneTime(plan, ctx.startYear).map(
      (o): LeverEntry => ({
        id: `spending.one-time-defer:${o.id}`,
        group: 'spending',
        label: `Defer "${o.label}" three years`,
        description: `The one-time expense "${o.label}" (${Math.round(o.amount).toLocaleString('en-US')}) moves from ${o.when.year} to ${o.when.year + DEFER_YEARS}.`,
        reversibility: 'reversible',
        effort: 'one-decision',
        binding: { kind: 'one-time', entityIds: [o.id] },
        exclusiveGroup: `one-time:${o.id}`,
        applies: (p) => (p.oneTime.some((x) => x.id === o.id) ? `one-time expense "${o.label}" is on the plan` : null),
        apply: (p) => {
          const out = clonePlan(p);
          const x = out.oneTime.find((e) => e.id === o.id);
          if (x) x.when = { ...x.when, year: x.when.year + DEFER_YEARS };
          return out;
        },
      }),
    ),
};
