// Hold the income the premium credit is tested on under a ceiling while on the marketplace (Decision 88): the
// income-ceiling withdrawal policy from the start, at its defaults (400% of the poverty level less $2,000 today).
// Tax-deferred money pays for spending up to the ceiling, then cash, taxable and tax-free; other years run the tax
// order. Priced by the paired runs: the credit kept before 65 against the tax later on a larger tax-deferred balance.

import { clonePlan, coverageAhead, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';
import { DEFAULT_INCOME_CEILING } from '../../../strategy.js';

export function marketplaceYearsAhead(plan: Plan, startYear: number): boolean {
  return coverageAhead(plan, startYear, 'marketplace');
}

export const entry: LeverEntry = {
  id: 'health.income-under-credit',
  group: 'healthcare-and-care',
  label: 'Keep income under the premium-credit limit while on the marketplace',
  description: `Each marketplace year, tax-deferred savings pay for spending only until income reaches ${DEFAULT_INCOME_CEILING.fplPct}% of the poverty level less $${DEFAULT_INCOME_CEILING.marginToday.toLocaleString('en-US')} (today's dollars); cash, taxable and tax-free savings pay the rest. A year whose income would be too low for the credit is lifted over the line where the credit starts, by converting or withdrawing tax-deferred savings in December.`,
  reversibility: 'reversible',
  effort: 'one-decision',
  exclusiveGroup: 'withdrawal-order',
  applies: (plan, ctx) => {
    if (!marketplaceYearsAhead(plan, ctx.startYear)) return null;
    if (!plan.accounts.some((a) => a.taxTreatment === 'taxFree' || a.taxTreatment === 'taxable' || a.taxTreatment === 'cash')) return null;
    // the household's own withdrawal phases stand: this lever replaces only the tax order
    if ((plan.strategy?.withdrawal ?? []).some((ph) => ph.policy.kind !== 'order')) return null;
    return 'marketplace years lie ahead, and savings that add no income can pay for spending above the ceiling';
  },
  apply: (plan) => {
    const out = clonePlan(plan);
    out.strategy = { ...out.strategy, withdrawal: [{ id: 'income-ceiling', start: { kind: 'start' }, policy: { ...DEFAULT_INCOME_CEILING } }] };
    return out;
  },
  extras: (before, after) => {
    const credit = (p: typeof before) => p.healthcare.reduce((s, h) => s + h.credit, 0);
    return {
      lifetimeCreditChange: credit(after) - credit(before),
      lifetimeTaxesChange: after.headline.lifetimeTaxes - before.headline.lifetimeTaxes,
    };
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
