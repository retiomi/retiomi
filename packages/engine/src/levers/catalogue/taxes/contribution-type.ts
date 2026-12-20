// Pre-retirement contribution type: contributions still running into tax-deferred accounts go to a tax-free account
// instead (after-tax rather than pre-tax). Only the household's own amount moves: an employer match stays in the
// tax-deferred account over the same dates, where it is taxed on the way out. Catch-up amounts are not modelled in phase 1.

import { clonePlan, firstAccount, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';
import { compareYearMonth } from '../../../time.js';

export function deferredContributions(plan: Plan, startYear: number): Plan['accounts'] {
  return plan.accounts.filter((a) => a.taxTreatment === 'taxDeferred' && a.contributions.some((c) => c.to === null || compareYearMonth(c.to, { year: startYear, month: 1 }) >= 0));
}

export const entry: LeverEntry = {
  id: 'taxes.contribution-type',
  group: 'taxes',
  label: 'Contribute after-tax instead of pre-tax',
  description: 'Contributions still being made to tax-deferred accounts go to a tax-free account instead.',
  reversibility: 'reversible',
  effort: 'one-decision',
  applies: (plan, ctx) => {
    if (!firstAccount(plan, 'taxFree')) return null;
    const a = deferredContributions(plan, ctx.startYear);
    return a.length > 0 ? `contributions run into ${a.map((x) => x.label).join(', ')}` : null;
  },
  apply: (plan, ctx) => {
    const out = clonePlan(plan);
    const target = firstAccount(out, 'taxFree');
    if (!target) return plan;
    for (const a of out.accounts) {
      if (a.taxTreatment !== 'taxDeferred') continue;
      const moving = a.contributions.filter((c) => c.to === null || compareYearMonth(c.to, { year: ctx.startYear, month: 1 }) >= 0);
      const staying = a.contributions.filter((c) => !moving.includes(c));
      for (const c of moving) {
        const { employerMatchPerYear: match, ...own } = c;
        target.contributions.push(own);
        if (match !== undefined && match > 0) staying.push({ ...own, amountPerYear: 0, employerMatchPerYear: match });
      }
      a.contributions = staying;
    }
    return out;
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
