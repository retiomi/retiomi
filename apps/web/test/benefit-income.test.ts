// Issue 83: each person's retirement benefit counts under Income, not Household; its key and id stay the same.
import { describe, expect, it } from 'vitest';
import { exampleHousehold } from '../src/example/household.js';
import { planCoverage } from '../src/state/coverage.js';

const TODAY = { year: 2026, month: 11 };

describe('a retirement benefit counts under Income (issue 83)', () => {
  it('a benefit the household gave sits in Income, given, and Household holds no benefit fact', () => {
    const plan = exampleHousehold();
    plan.income = plan.income.filter((s) => s.kind !== 'work');
    const c = planCoverage(plan, TODAY);
    const p = plan.household.people[0]!;
    const income = c.topics.find((t) => t.topic === 'income')!;
    const benefit = income.facts.find((f) => f.id === `household:${p.id}:benefit`);
    expect(benefit?.state).toBe('given');
    expect(benefit?.key).toBe('household:benefit');
    expect(income.given).toBeGreaterThan(0);
    expect(c.topics.find((t) => t.topic === 'household')!.facts.some((f) => f.key === 'household:benefit')).toBe(false);
  });
});
