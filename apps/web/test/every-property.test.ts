// Issue 82: every property appears in the Property topic with its own facts, not only the primary home.
import { describe, expect, it } from 'vitest';
import type { RealEstate } from '@planner/engine';
import { exampleHousehold } from '../src/example/household.js';
import { planCoverage } from '../src/state/coverage.js';

const TODAY = { year: 2026, month: 11 };
const condo: RealEstate = { id: 'condo', label: 'Condo', locationId: 'us/ca/fremont', value: 600_000, purchasePrice: 400_000, isPrimaryHome: false, insuranceAnnual: 1_200 };
const home = (plan: ReturnType<typeof exampleHousehold>) => planCoverage(plan, TODAY).topics.find((t) => t.topic === 'home')!;

describe('every property counts under Property (issue 82)', () => {
  it('a second property adds its own facts, two of them given', () => {
    const plan = exampleHousehold();
    const before = home(plan);
    plan.realEstate.push(condo);
    const after = home(plan);
    const state = (f: string) => after.facts.find((x) => x.id === `home:condo:${f}`)?.state;
    expect(state('value')).toBe('given');
    expect(state('insurance')).toBe('given');
    expect(state('tax')).toBe('assumed');
    expect(state('maintenance')).toBe('assumed');
    expect(state('mortgage')).toBe('assumed');
    expect(after.given - before.given).toBe(2);
    expect(after.facts.find((x) => x.id === 'home:condo:value')?.key).toBe('home:property');
  });

  it('a planned purchase has no mortgage fact', () => {
    const plan = exampleHousehold();
    plan.realEstate.push({ ...condo, plannedPurchase: { when: { year: 2030, month: 6 }, fromAccountId: plan.accounts[0]!.id } });
    expect(home(plan).facts.some((x) => x.id === 'home:condo:mortgage')).toBe(false);
    expect(home(plan).facts.some((x) => x.id === 'home:condo:value')).toBe(true);
  });

  it('the primary home keeps its ids', () => {
    const plan = exampleHousehold();
    plan.realEstate.push(condo);
    const ids = home(plan).facts.map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining(['home:primary', 'home:tax', 'home:insurance', 'home:mortgage', 'home:maintenance']));
  });
});
