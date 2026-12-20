// Pension election: a lump sum instead of the income, rolled into the owner's tax-deferred account untaxed at the
// pension's start date. The sum is the plan's own offer when the household gave one (Decision 86), else an estimate
// at a stated conversion rate (yearly income divided by 6%). The survivor percentage of the
// income option is whatever the stream carries; the lump sum has none to price.

import { clonePlan, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';

export const LUMP_SUM_RATE_PCT = 6;

export function pensions(plan: Plan, startYear: number): Plan['income'] {
  return plan.income.filter((s) => s.kind === 'pension' && s.from.year >= startYear);
}

/** The lump sum: the plan's offer, or the income divided by the conversion rate. */
export function lumpSum(s: Plan['income'][number]): number {
  return s.lumpSumOffer ?? s.amountPerYear / (LUMP_SUM_RATE_PCT / 100);
}

function rolloverAccount(plan: Plan, ownerId: string): Plan['accounts'][number] | undefined {
  return plan.accounts.find((a) => a.taxTreatment === 'taxDeferred' && (a.ownerId === ownerId || a.ownerId === 'joint')) ?? plan.accounts.find((a) => a.taxTreatment === 'taxDeferred');
}

export const module: CatalogueModule = {
  entries: (plan, ctx) =>
    pensions(plan, ctx.startYear).map(
      (s): LeverEntry => ({
        id: `income.pension-election:${s.id}`,
        group: 'income-and-insurance',
        label: `Take "${s.label}" as a lump sum`,
        description:
          s.lumpSumOffer !== undefined
            ? `The pension income of ${Math.round(s.amountPerYear).toLocaleString('en-US')} a year becomes the plan's lump-sum offer of ${Math.round(s.lumpSumOffer).toLocaleString('en-US')}, rolled into a tax-deferred account.`
            : `The pension income of ${Math.round(s.amountPerYear).toLocaleString('en-US')} a year becomes a lump sum estimated at ${LUMP_SUM_RATE_PCT}% (${Math.round(lumpSum(s)).toLocaleString('en-US')}), rolled into a tax-deferred account.`,
        reversibility: 'irreversible',
        effort: 'one-decision',
        applies: (p) => (p.income.some((x) => x.id === s.id) && rolloverAccount(p, s.ownerId) ? `pension "${s.label}" starts in ${s.from.year}` : null),
        apply: (p) => {
          const out = clonePlan(p);
          const target = rolloverAccount(out, s.ownerId);
          if (!target) return p;
          out.income = out.income.filter((x) => x.id !== s.id);
          out.income.push({ id: `${s.id}:lump-sum`, label: `${s.label} (lump sum)`, ownerId: s.ownerId, kind: 'windfall', amountPerYear: lumpSum(s), from: s.from, to: s.from, colaCategory: s.lumpSumOffer !== undefined ? 'none' : s.colaCategory, taxable: false, toAccountId: target.id });
          return out;
        },
      }),
    ),
};
