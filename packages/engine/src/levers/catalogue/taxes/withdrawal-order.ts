// Withdrawal order alternative: draw tax-deferred money before taxable (cash, tax-deferred, taxable, tax-free)
// instead of the default. Applies whenever the plan's order differs from the alternative.

import { clonePlan, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { TaxTreatment } from '../../../model.js';

export const ALTERNATIVE_ORDER: TaxTreatment[] = ['cash', 'taxDeferred', 'taxable', 'taxFree'];

export const entry: LeverEntry = {
  id: 'taxes.withdrawal-order',
  group: 'taxes',
  label: 'Withdraw tax-deferred before taxable',
  description: 'Spending comes from tax-deferred accounts before taxable ones; tax-free last.',
  reversibility: 'reversible',
  effort: 'one-decision',
  exclusiveGroup: 'withdrawal-order',
  applies: (plan) => {
    const same = plan.withdrawal.order.length === ALTERNATIVE_ORDER.length && plan.withdrawal.order.every((t, i) => t === ALTERNATIVE_ORDER[i]);
    if (same) return null;
    return plan.accounts.some((a) => a.taxTreatment === 'taxDeferred') && plan.accounts.some((a) => a.taxTreatment === 'taxable') ? 'taxable and tax-deferred accounts both exist' : null;
  },
  apply: (plan) => {
    const out = clonePlan(plan);
    out.withdrawal = { ...out.withdrawal, order: [...ALTERNATIVE_ORDER] };
    return out;
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
