// Spend 20% less on everything that is not essential (see cut-10).

import { type CatalogueModule, type LeverEntry } from '../../index.js';
import { cutApplies, cutDiscretionary } from './cut-10.js';

export const entry: LeverEntry = {
  id: 'spending.cut-20',
  group: 'spending',
  label: 'Spend 20% less (essentials excluded)',
  description: 'Discretionary lines and travel at 80%; essential lines and decided items unchanged.',
  reversibility: 'reversible',
  effort: 'life-change',
  binding: { kind: 'spending-cut' },
  exclusiveGroup: 'spending-cut',
  applies: (plan) => cutApplies(plan),
  apply: (plan) => cutDiscretionary(plan, 0.8),
};

export const module: CatalogueModule = { entries: () => [entry] };
