// Each large one-time expense dropped: one row per expense (see one-time-defer).

import { clonePlan, type CatalogueModule, type LeverEntry } from '../../index.js';
import { largeOneTime } from './one-time-defer.js';

export const module: CatalogueModule = {
  entries: (plan, ctx) =>
    largeOneTime(plan, ctx.startYear).map(
      (o): LeverEntry => ({
        id: `spending.one-time-drop:${o.id}`,
        group: 'spending',
        label: `Drop "${o.label}"`,
        description: `The one-time expense "${o.label}" (${Math.round(o.amount).toLocaleString('en-US')} in ${o.when.year}) is removed.`,
        reversibility: 'one-time',
        effort: 'one-decision',
        binding: { kind: 'one-time', entityIds: [o.id] },
        exclusiveGroup: `one-time:${o.id}`,
        applies: (p) => (p.oneTime.some((x) => x.id === o.id) ? `one-time expense "${o.label}" is on the plan` : null),
        apply: (p) => {
          const out = clonePlan(p);
          out.oneTime = out.oneTime.filter((e) => e.id !== o.id);
          return out;
        },
      }),
    ),
};
