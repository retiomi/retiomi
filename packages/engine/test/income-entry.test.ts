// Income given as "$300 a month from age 59 and a half": the yearly amount and the start month follow the words.

import { describe, expect, it } from 'vitest';
import { monthAtAge, resolveIncomeEntries, type IncomeStream, type Plan } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';

function withStream(extra: Partial<IncomeStream>): Plan {
  const plan = fixtureHousehold();
  const owner = plan.household.people[0]!;
  plan.income.push({ id: 'annuity', label: 'Annuity', ownerId: owner.id, kind: 'annuity', amountPerYear: 0, from: { year: 2026, month: 1 }, to: null, colaCategory: 'none', taxable: true, ...extra });
  return plan;
}

describe('income entries', () => {
  it('finds the month a person reaches an age, half years included', () => {
    expect(monthAtAge({ year: 1970, month: 3 }, 59.5)).toEqual({ year: 2029, month: 9 });
    expect(monthAtAge({ year: 1970, month: 9 }, 59.5)).toEqual({ year: 2030, month: 3 });
    expect(monthAtAge({ year: 1970, month: 12 }, 65)).toEqual({ year: 2035, month: 12 });
  });

  it('derives the yearly amount from a monthly one and the start from an age', () => {
    const plan = withStream({ amountBasis: 'month', amountPerMonth: 300, startBasis: 'age', fromAge: 59.5 });
    const birth = plan.household.people[0]!.birth;
    const s = resolveIncomeEntries(plan).income.at(-1)!;
    expect(s.amountPerYear).toBe(3600);
    expect(s.from).toEqual(monthAtAge(birth, 59.5));
  });

  it('reads the words without the basis fields, and the basis wins when both are there', () => {
    expect(resolveIncomeEntries(withStream({ amountPerMonth: 250 })).income.at(-1)!.amountPerYear).toBe(3000);
    const yearly = withStream({ amountBasis: 'year', amountPerYear: 5000, amountPerMonth: 250 });
    expect(resolveIncomeEntries(yearly).income.at(-1)!.amountPerYear).toBe(5000);
    const dated = withStream({ startBasis: 'date', from: { year: 2031, month: 1 }, fromAge: 59.5 });
    expect(resolveIncomeEntries(dated).income.at(-1)!.from).toEqual({ year: 2031, month: 1 });
  });

  it('moves an age-based start when the birth date changes, and leaves a windfall amount alone', () => {
    const plan = withStream({ fromAge: 60 });
    plan.household.people[0]!.birth = { year: 1980, month: 6 };
    expect(resolveIncomeEntries(plan).income.at(-1)!.from).toEqual({ year: 2040, month: 6 });
    const windfall = withStream({ kind: 'windfall', amountPerYear: 50_000, amountPerMonth: 10 });
    expect(resolveIncomeEntries(windfall).income.at(-1)!.amountPerYear).toBe(50_000);
  });

  it('returns the same plan when nothing is given in words', () => {
    const plan = fixtureHousehold();
    expect(resolveIncomeEntries(plan)).toBe(plan);
  });
});
