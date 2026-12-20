// Each relocation on file as its own row: the row prices staying put instead of making that move (the plan with
// the relocation removed against the plan as it stands), so the household sees what each move is worth.
// A decided relocation (Decision 38) drops every relocation row: the panel never prices reversing a decision.

import { clonePlan, type CatalogueModule, type LeverEntry } from '../../index.js';

export const module: CatalogueModule = {
  entries: (plan, ctx) =>
    plan.household.relocations
      .filter((r) => r.when.year >= ctx.startYear)
      .map(
        (r): LeverEntry => ({
          id: `housing.relocation:${r.id}`,
          group: 'housing',
          label: `Stay instead of moving to ${r.homeLocationId} in ${r.when.year}`,
          description: `The ${r.when.year} move to ${r.homeLocationId} (tax residence ${r.taxResidence}) is removed; the household stays where it was.`,
          reversibility: 'reversible',
          effort: 'life-change',
          binding: { kind: 'relocation', entityIds: [r.id] },
          exclusiveGroup: 'residence',
          applies: (p) => (p.household.relocations.some((x) => x.id === r.id) ? `relocation "${r.label ?? r.id}" is on the plan` : null),
          apply: (p) => {
            const out = clonePlan(p);
            out.household.relocations = out.household.relocations.filter((x) => x.id !== r.id);
            return out;
          },
        }),
      ),
};
