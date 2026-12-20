// Equity share down 20 points on every non-cash account (see equity-up).

import { shiftEquityShare, type CatalogueModule, type LeverEntry } from '../../index.js';

export const entry: LeverEntry = {
  id: 'portfolio.equity-down',
  group: 'portfolio',
  label: 'Equity share down 20 points',
  description: 'Each account\'s equity share falls 20 points; mean and deviation follow the reference presets.',
  reversibility: 'reversible',
  effort: 'one-decision',
  monteCarlo: true,
  exclusiveGroup: 'equity-share',
  applies: (plan, ctx) => (shiftEquityShare(plan, ctx, -20) ? 'accounts carry an equity share above 0' : null),
  apply: (plan, ctx) => shiftEquityShare(plan, ctx, -20) ?? plan,
};

export const module: CatalogueModule = { entries: () => [entry] };
