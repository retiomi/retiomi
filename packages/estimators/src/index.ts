// Interview schemas and rules over answers plus pack data (D4). No model calls here: the assistant asks the
// questions elsewhere and hands the answers to an estimator from the registry.

import type { Estimator } from './types.js';
import { costOfLiving } from './cost-of-living.js';
import { travel } from './travel.js';

export * from './types.js';
export * from './baselines.js';
export * from './defaults.js';
export * from './cost-of-living.js';
export * from './travel.js';
export * from './budget-from-text.js';
export * from './csv-columns.js';
export * from './ofx.js';
export * from './statement-pool.js';

/** Estimators by id, for the assistant's interview.start tool. */
// Values are estimators of different result types; callers narrow by id.
export const ESTIMATORS: Record<string, Estimator<unknown>> = {
  [costOfLiving.id]: costOfLiving,
  [travel.id]: travel,
};
