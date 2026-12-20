// Income given the way people say it: "$300 a month", "from 59 and a half". The plan stores the household's words
// (amountPerMonth, fromAge) beside the fields every calculation reads (amountPerYear, from), and this keeps the second
// pair in step with the first. The app runs it whenever the plan is saved or opened, so a birth date edit moves a
// start given as an age. It is not run inside a projection: a sensitivity run scales amountPerYear directly.

import type { IncomeStream, Plan } from './model.js';
import { monthAtAge } from './time.js';

const usesMonthly = (s: IncomeStream) =>
  s.kind !== 'windfall' && (s.amountBasis === 'month' || (s.amountBasis === undefined && s.amountPerMonth !== undefined));
const usesAge = (s: IncomeStream) =>
  s.startBasis === 'age' || (s.startBasis === undefined && s.fromAge !== undefined);

/** A copy of the plan with each income's yearly amount and start month derived from a monthly amount or a starting
 * age where the household gave one. A joint stream's age is the first person's. Streams given as a yearly amount and a
 * date are left as they are; the same object comes back when nothing changes. */
export function resolveIncomeEntries(plan: Plan): Plan {
  let changed = false;
  const income = plan.income.map((s) => {
    let next = s;
    if (usesMonthly(s) && typeof s.amountPerMonth === 'number' && Number.isFinite(s.amountPerMonth)) {
      const perYear = s.amountPerMonth * 12;
      if (perYear !== s.amountPerYear) next = { ...next, amountPerYear: perYear };
    }
    if (usesAge(s) && typeof s.fromAge === 'number' && Number.isFinite(s.fromAge)) {
      const people = plan.household.people;
      const owner = people.find((p) => p.id === s.ownerId) ?? people[0];
      if (owner?.birth) {
        const from = monthAtAge(owner.birth, s.fromAge);
        if (!s.from || from.year !== s.from.year || from.month !== s.from.month) next = { ...next, from };
      }
    }
    if (next !== s) changed = true;
    return next;
  });
  return changed ? { ...plan, income } : plan;
}
