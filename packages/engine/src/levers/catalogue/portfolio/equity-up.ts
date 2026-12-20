// Equity share up 20 points on every non-cash account, mapped to mean and deviation through the pack's return
// presets. Cuts both ways, so Monte Carlo runs for it by default and the chance-of-success change is shown.

import { shiftEquityShare, type CatalogueModule, type LeverEntry } from '../../index.js';

export const entry: LeverEntry = {
  id: 'portfolio.equity-up',
  group: 'portfolio',
  label: 'Equity share up 20 points',
  description: 'Each account\'s equity share rises 20 points; mean and deviation follow the reference presets.',
  reversibility: 'reversible',
  effort: 'one-decision',
  monteCarlo: true,
  exclusiveGroup: 'equity-share',
  applies: (plan, ctx) => (shiftEquityShare(plan, ctx, 20) ? 'accounts carry an equity share below 100' : null),
  apply: (plan, ctx) => shiftEquityShare(plan, ctx, 20) ?? plan,
};

export const module: CatalogueModule = { entries: () => [entry] };
