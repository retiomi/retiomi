// Claiming age for each person's social-insurance benefit: 62, 67 and 70 for each person who has not yet claimed,
// skipping the age already chosen, plus the joint rows (both at 62, both at 67, both at 70) that show spousal and
// survivor timing priced together. An age whose month is already behind the start year is not offered: nobody can
// claim in the past, and the joint row for an age needs it ahead for both.

import { clonePlan, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';
import { benefitFor } from '../../../modules/us/index.js';
import { monthAtAge, compareYearMonth } from '../../../time.js';

export const CLAIM_AGES = [62, 67, 70] as const;

export function claimable(plan: Plan, startYear: number): Plan['household']['people'] {
  return plan.household.people.filter((p) => {
    const b = benefitFor(plan, p.id);
    return b !== undefined && compareYearMonth(monthAtAge(p.birth, b.claimAge), { year: startYear, month: 1 }) >= 0;
  });
}

function withClaimAges(plan: Plan, ages: Record<string, number>): Plan {
  const out = clonePlan(plan);
  for (const p of out.household.people) {
    const age = ages[p.id];
    const b = benefitFor(out, p.id);
    if (age !== undefined && b) b.claimAge = age;
  }
  return out;
}

export const module: CatalogueModule = {
  entries: (plan, ctx) => {
    const people = claimable(plan, ctx.startYear);
    const claimAge = (p: (typeof people)[number]) => benefitFor(plan, p.id)!.claimAge;
    const out: LeverEntry[] = [];
    const ahead = (p: (typeof people)[number], age: number) => compareYearMonth(monthAtAge(p.birth, age), { year: ctx.startYear, month: 1 }) >= 0;
    for (const p of people) {
      for (const age of CLAIM_AGES) {
        if (claimAge(p) === age || !ahead(p, age)) continue;
        out.push({
          id: `income.claim-age:${p.id}:${age}`,
          group: 'income-and-insurance',
          label: `${p.label} claims at ${age} instead of ${claimAge(p)}`,
          description: `${p.label}'s social-insurance benefit is claimed at ${age}.`,
          reversibility: 'irreversible',
          effort: 'one-decision',
          exclusiveGroup: 'claim-age',
          applies: (pl) => (pl.household.people.some((x) => x.id === p.id) && benefitFor(pl, p.id) ? `${p.label} has a benefit to claim` : null),
          apply: (pl) => withClaimAges(pl, { [p.id]: age }),
        });
      }
    }
    if (people.length === 2) {
      for (const age of CLAIM_AGES) {
        if (people.every((p) => claimAge(p) === age) || !people.every((p) => ahead(p, age))) continue;
        out.push({
          id: `income.claim-ages-joint:${age}`,
          group: 'income-and-insurance',
          label: `Both claim at ${age}`,
          description: `Both people claim their social-insurance benefit at ${age}; spousal and survivor amounts follow.`,
          reversibility: 'irreversible',
          effort: 'one-decision',
          exclusiveGroup: 'claim-age',
          applies: () => 'two people each have a benefit to claim',
          apply: (pl) => withClaimAges(pl, Object.fromEntries(people.map((p) => [p.id, age]))),
        });
      }
    }
    return out;
  },
};
