// Spend 10% less on everything that is not essential: discretionary budget lines and itinerary legs, except any
// line or itinerary the household has marked as a decision (Decision 38).

import { clonePlan, decidedEntityIds, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';

export function cuttable(plan: Plan): { lines: number; itineraries: number } {
  const decided = decidedEntityIds(plan);
  return {
    lines: plan.budget.filter((l) => !l.essential && !decided.has(l.id)).length,
    itineraries: plan.itineraries.filter((it) => !decided.has(it.id)).length,
  };
}

export function cutDiscretionary(plan: Plan, factor: number): Plan {
  const decided = decidedEntityIds(plan);
  const out = clonePlan(plan);
  for (const l of out.budget) if (!l.essential && !decided.has(l.id)) l.amount *= factor;
  for (const it of out.itineraries) {
    if (decided.has(it.id)) continue;
    for (const leg of it.legs) {
      leg.lodgingPerNight *= factor;
      leg.transportToNext *= factor;
      for (const k of Object.keys(leg.dailySpend) as (keyof typeof leg.dailySpend)[]) {
        const v = leg.dailySpend[k];
        if (v !== undefined) leg.dailySpend[k] = v * factor;
      }
    }
  }
  return out;
}

export function cutApplies(plan: Plan): string | null {
  const c = cuttable(plan);
  if (c.lines + c.itineraries === 0) return null;
  return `${c.lines} discretionary line${c.lines === 1 ? '' : 's'}${c.itineraries > 0 ? ` and ${c.itineraries} itinerar${c.itineraries === 1 ? 'y' : 'ies'}` : ''} can be cut`;
}

export const entry: LeverEntry = {
  id: 'spending.cut-10',
  group: 'spending',
  label: 'Spend 10% less (essentials excluded)',
  description: 'Discretionary lines and travel at 90%; essential lines and decided items unchanged.',
  reversibility: 'reversible',
  effort: 'some-admin',
  binding: { kind: 'spending-cut' },
  exclusiveGroup: 'spending-cut',
  applies: (plan) => cutApplies(plan),
  apply: (plan) => cutDiscretionary(plan, 0.9),
};

export const module: CatalogueModule = { entries: () => [entry] };
