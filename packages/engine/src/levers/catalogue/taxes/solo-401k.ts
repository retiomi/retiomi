// Contribute to a Solo 401(k) (Decision 99): business profit paid into a pre-tax plan instead of taken as taxed income.
// It applies to a US plan with self-employment income running in or after the start year that no solo plan pays from.
// The move adds a solo plan for each such person at the largest employee and employer amounts into the owner's first tax-deferred account,
// or into a new empty one when they have none. Priced like every lever, by the second run.

import { clonePlan, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Account, IncomeStream, Plan } from '../../../model.js';
import { US_MODULE_ID, usPlan } from '../../../modules/us/index.js';

/** One self-employment stream per person with no solo plan yet: the plan is one per person, so a person who has one
 *  is skipped, and of a person's several streams the one with the larger profit is chosen, then the lower id. */
function uncovered(plan: Plan, startYear: number): IncomeStream[] {
  if ((plan.modules as Record<string, unknown>)[US_MODULE_ID] === undefined) return [];
  const solo = usPlan(plan).soloPlans ?? [];
  const owners = new Set(solo.map((s) => plan.income.find((x) => x.id === s.incomeId)?.ownerId).filter((o) => o !== undefined));
  const best = new Map<string, IncomeStream>();
  for (const s of plan.income) {
    if (s.kind !== 'selfEmployment' || s.ownerId === 'joint' || owners.has(s.ownerId) || (s.to !== null && s.to.year < startYear)) continue;
    const held = best.get(s.ownerId);
    if (!held || s.amountPerYear > held.amountPerYear || (s.amountPerYear === held.amountPerYear && s.id < held.id)) best.set(s.ownerId, s);
  }
  return [...best.values()];
}

export const entry: LeverEntry = {
  id: 'taxes.solo-401k',
  group: 'taxes',
  label: 'Contribute to a Solo 401(k)',
  description: 'Pay business profit into a Solo 401(k) each year, the largest employee and employer amounts the law allows, before tax.',
  reversibility: 'reversible',
  effort: 'one-decision',
  applies: (plan, ctx) => {
    const s = uncovered(plan, ctx.startYear);
    return s.length > 0 ? `self-employment income with no Solo 401(k): ${s.map((x) => x.label).join(', ')}` : null;
  },
  // one plan for every person the lever names, so the priced move is the one the row describes
  apply: (plan, ctx) => {
    const streams = uncovered(plan, ctx.startYear);
    if (streams.length === 0) return plan;
    const out = clonePlan(plan);
    for (const s of streams) {
      let account = out.accounts.find((a) => a.ownerId === s.ownerId && a.taxTreatment === 'taxDeferred');
      if (!account) {
        const person = out.household.people.find((p) => p.id === s.ownerId);
        // grows like the plan's other savings: the first non-cash account's return key
        const like = out.accounts.find((a) => a.taxTreatment !== 'cash') ?? out.accounts[0];
        const id = `solo-401k:${s.ownerId}`;
        const opened: Account = { id, label: `Solo 401(k) (${person?.label ?? s.ownerId})`, ownerId: s.ownerId, taxTreatment: 'taxDeferred', balance: 0, returnKey: like ? (like.returnKey ?? like.id) : id, contributions: [] };
        out.accounts.push(opened);
        account = opened;
      }
      const us = usPlan(out);
      us.soloPlans = [...(us.soloPlans ?? []), { id: `solo-401k:${s.id}`, incomeId: s.id, accountId: account.id, deferral: 'max', employer: 'max' }];
    }
    return out;
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
