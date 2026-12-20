// Estate after tax (Decision 102): the heirs pay income tax on a tax-deferred balance as they draw it, so the estate
// they can spend is net worth less the heirs' rate times the tax-deferred balances at the end. Tax-free money, taxable
// accounts, cash and property pass in full (tax-free untaxed; the others at a basis stepped up at death). Federal and
// state estate taxes and the ten-year draw-down timing of an inherited account are not modelled.

import { PlanError } from './errors.js';
import type { Plan } from './model.js';

export const DEFAULT_HEIRS_TAX_RATE_PCT = 24;
export const MAX_HEIRS_TAX_RATE_PCT = 50;

/** The plan's heirs' rate, 24 when absent; refuses a value outside 0 to 50 naming the field. */
export function heirsTaxRatePct(plan: Plan): number {
  const v = plan.assumptions.heirsTaxRatePct;
  if (v === undefined) return DEFAULT_HEIRS_TAX_RATE_PCT;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > MAX_HEIRS_TAX_RATE_PCT) {
    throw new PlanError(`assumptions.heirsTaxRatePct must be a number from 0 to ${MAX_HEIRS_TAX_RATE_PCT}, got ${String(v)}`);
  }
  return v;
}

/** Net worth less the heirs' tax on the tax-deferred balances, in the dollars both are given in. */
export function estateAfterTax(netWorth: number, taxDeferredBalance: number, ratePct: number): number {
  return netWorth - (ratePct / 100) * taxDeferredBalance;
}
