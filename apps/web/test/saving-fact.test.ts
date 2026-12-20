// Issue 84: "saving until retirement" is asked only of a person who retires after this calendar year.
import { describe, expect, it } from 'vitest';
import { exampleHousehold } from '../src/example/household.js';
import { planCoverage } from '../src/state/coverage.js';

const TODAY = { year: 2026, month: 11 };
const facts = (retirement: { year: number; month: number }) => {
  const plan = exampleHousehold();
  const p = plan.household.people[0]!;
  p.retirement = retirement;
  return { p, all: planCoverage(plan, TODAY).topics.flatMap((t) => t.facts) };
};

describe('saving until retirement (issue 84)', () => {
  it('a person retiring later this year has no saving fact, and still has the pay fact', () => {
    const { p, all } = facts({ year: 2026, month: 12 });
    expect(all.some((f) => f.id === `accounts:${p.id}:saving`)).toBe(false);
    expect(all.some((f) => f.id === `income:${p.id}:work`)).toBe(true);
  });

  it('a person retiring in a later year still has it', () => {
    const { p, all } = facts({ year: 2027, month: 3 });
    expect(all.some((f) => f.id === `accounts:${p.id}:saving`)).toBe(true);
  });
});
