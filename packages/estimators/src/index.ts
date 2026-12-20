// Interview schemas and rules over answers plus pack data (D4). No model calls here: the assistant asks the
// questions elsewhere and hands the answers to an estimator from the registry.

import type { Estimator } from './types.js';
import { healthcareCosts } from './healthcare-costs.js';
import { healthcareUtilisation } from './healthcare.js';
import { costOfLiving } from './cost-of-living.js';
import { travel } from './travel.js';

export * from './types.js';
export * from './baselines.js';
export * from './defaults.js';
export * from './healthcare.js';
export * from './healthcare-costs.js';
export * from './cost-of-living.js';
export * from './travel.js';
export * from './budget-from-text.js';
export * from './csv-columns.js';
export * from './ofx.js';
export * from './statement-pool.js';

/** Estimators by id, for the assistant's interview.start tool. */
// Values are estimators of different result types; callers narrow by id.
export const ESTIMATORS: Record<string, Estimator<unknown>> = {
  [healthcareCosts.id]: healthcareCosts,
  // the optional questionnaire by conditions (Decision 59): started only when the household asks for it
  [healthcareUtilisation.id]: healthcareUtilisation,
  [costOfLiving.id]: costOfLiving,
  [travel.id]: travel,
};
