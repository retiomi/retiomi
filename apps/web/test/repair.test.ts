// A plan saved with a partial item (an assistant card that wrote an account without its contributions list) opened
// to a blank page once the coverage map read every item. repairPlan fills the empty lists on open and on commit,
// shapeProblems names what only the household can give, and plan.propose sends such a card back.
import { describe, expect, it } from 'vitest';
import { runProjection, type Plan } from '@planner/engine';
import { fixturePacks } from '../../../packages/engine/test/fixtures/packs.js';
import { executeTool } from '../src/assistant/tools.js';
import { exampleHousehold } from '../src/example/household.js';
import { planCoverage } from '../src/state/coverage.js';
import { PERSON_FIELDS, repairPlan, shapeProblems } from '../src/state/repair.js';
import { cardProblem } from '../src/state/plan-checks.js';
import { fromStored, initialState, toStored } from '../src/state/store.js';
import { makeStore, toolContext } from './assistant-harness.js';

function withPartialAccount(): Plan {
  const plan = exampleHousehold();
  (plan.accounts as unknown[]).push({ id: 'k401', label: '401k', ownerId: 'person-1', taxTreatment: 'taxDeferred', balance: 500_000, returnKey: 'equity' });
  (plan.budget as unknown[]).push({ id: 'pets', category: 'other', label: 'Pets', amount: 100, frequency: 'monthly' });
  return plan;
}

describe('plan repair', () => {
  it('the partial plan crashed the coverage map before the repair and reads after it', () => {
    expect(() => planCoverage(withPartialAccount())).toThrow(TypeError);
    const fixed = repairPlan(withPartialAccount());
    expect(fixed.accounts[5]!.contributions).toEqual([]);
    expect(fixed.budget.at(-1)!.end).toBeNull();
    expect(() => planCoverage(fixed)).not.toThrow();
  });

  it('keeps every value the household gave and changes nothing on a whole plan', () => {
    const plan = exampleHousehold();
    expect(repairPlan(plan)).toEqual(plan);
    expect(repairPlan(withPartialAccount()).accounts[5]!.balance).toBe(500_000);
  });

  it('fills whole sections a plan is missing with a new plan\'s starting values', () => {
    const plan = exampleHousehold() as unknown as Record<string, unknown>;
    delete plan['calendar'];
    delete plan['ltc'];
    delete plan['oneTime'];
    const fixed = repairPlan(plan as unknown as Plan);
    expect(fixed.calendar).toEqual({ patterns: [], overrides: [] });
    expect(fixed.ltc).toEqual({ approach: 'self-fund' });
    expect(fixed.oneTime).toEqual([]);
  });

  it('a goal saved before backing existed loads with an empty backedBy list, and a goal with links keeps them', () => {
    const plan = exampleHousehold();
    const { backedBy, ...bare } = plan.goals![0]!;
    expect(backedBy).toHaveLength(2);
    (plan.goals as unknown[])[0] = bare;
    const fixed = repairPlan(plan);
    expect(fixed.goals![0]!.backedBy).toEqual([]);
    expect(fixed.goals![1]!.backedBy).toEqual([{ entity: 'budget', id: 'leisure' }]);
    expect(() => planCoverage(fixed)).not.toThrow();
    expect(shapeProblems(fixed)).toEqual([]);
  });

  it('opening a stored household repairs every plan in it', () => {
    const stored = JSON.parse(JSON.stringify(toStored(initialState(withPartialAccount())))) as unknown;
    const state = fromStored(stored);
    expect(state.plans[state.activePlanId]!.accounts[5]!.contributions).toEqual([]);
  });

  it('names the fields only the household can give', () => {
    const plan = exampleHousehold();
    (plan.accounts as unknown[]).push({ id: 'x', label: 'Old 401k', ownerId: 'person-1', taxTreatment: 'taxDeferred' });
    expect(shapeProblems(plan)).toEqual(['accounts[5] (Old 401k): balance']);
    expect(shapeProblems(exampleHousehold())).toEqual([]);
  });
});

// Healthcare by expense, section H5: the one value repair removes. A person keeps the person's listed fields and
// nothing else, whatever the stored or imported record carried.
describe('a person keeps only the person\'s fields', () => {
  // an unlisted name, and one the plan used to hold (built from parts so this file does not hold it)
  const EXTRA: Record<string, unknown> = { mood: 'calm', ['health' + 'Profile']: { conditions: ['x'], medications: 2 } };
  const withExtra = (): Plan => {
    const plan = exampleHousehold();
    Object.assign(plan.household.people[1]!, structuredClone(EXTRA));
    return plan;
  };

  it('the list is the person type\'s fields', () => {
    expect([...PERSON_FIELDS]).toEqual(['id', 'label', 'birth', 'retirement', 'longevityAge']);
    for (const person of exampleHousehold().household.people) expect(Object.keys(person).every((k) => (PERSON_FIELDS as readonly string[]).includes(k))).toBe(true);
  });

  it('repair drops every other field and keeps the listed ones as they were', () => {
    const fixed = repairPlan(withExtra());
    expect(fixed).toEqual(repairPlan(exampleHousehold()));
    expect(JSON.stringify(fixed)).not.toContain('calm');
    for (const k of Object.keys(EXTRA)) expect(k in fixed.household.people[1]!).toBe(false);
  });

  it('the plan given to repair is not changed, and nothing is recorded as removed for the household to restore', () => {
    const plan = withExtra();
    const removed: unknown[] = [];
    repairPlan(plan, removed as never);
    expect(plan.household.people[1]).toMatchObject(EXTRA);
    expect(removed).toEqual([]);
  });

  it('a stored household opens without the field, in every plan', () => {
    const stored = JSON.parse(JSON.stringify(toStored(initialState(withExtra())))) as unknown;
    const state = fromStored(stored);
    for (const plan of Object.values(state.plans)) for (const person of plan.household.people) expect(Object.keys(person).sort()).toEqual(Object.keys(exampleHousehold().household.people[0]!).sort());
    expect(JSON.stringify(state.plans)).not.toContain('calm');
  });

  it('a people list that is not a list of records is left for the shape check to name', () => {
    const plan = exampleHousehold();
    (plan.household.people as unknown[]).push('nobody');
    expect(repairPlan(plan).household.people[2]).toBe('nobody');
  });
});

describe('plan.propose shape check', () => {
  it('sends back a card that leaves a required field empty, and writes no card', async () => {
    const store = makeStore();
    const r = await executeTool('plan.propose', { title: '401k', quote: 'we have a 401k', changes: [{ path: 'accounts[5]', value: { id: 'k', label: '401k', ownerId: 'person-1', taxTreatment: 'taxDeferred' } }] }, toolContext(store), 'small');
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/accounts\[5\] \(401k\): balance/);
    expect(store.getState().pendingCards).toHaveLength(0);
  });

  it('accepts a whole item missing only lists, and the commit fills them', async () => {
    const store = makeStore();
    const r = await executeTool('plan.propose', { title: '401k', quote: 'we have a 401k', changes: [{ path: 'accounts[5]', value: { id: 'k', label: '401k', ownerId: 'person-1', taxTreatment: 'taxDeferred', balance: 500_000, returnKey: 'equity' } }] }, toolContext(store), 'small');
    expect(r.isError).toBeUndefined();
    store.commit(store.getState().pendingCards[0]!.id);
    expect(store.getState().plans['plan-a']!.accounts[5]!.contributions).toEqual([]);
  });

  it('takes an annuity given as $300 a month from 59 and a half, and the commit fills the yearly amount and month', async () => {
    const store = makeStore();
    const value = { id: 'annuity', label: 'Annuity', ownerId: 'person-1', kind: 'annuity', amountBasis: 'month', amountPerMonth: 300, startBasis: 'age', fromAge: 59.5, to: null, colaCategory: 'none', taxable: true };
    const r = await executeTool('plan.propose', { title: 'Annuity', quote: '$300 a month after 59 and a half', changes: [{ path: 'income[2]', value }] }, toolContext(store), 'small');
    expect(r.isError).toBeUndefined();
    store.commit(store.getState().pendingCards[0]!.id);
    const plan = store.getState().plans['plan-a']!;
    const s = plan.income[2]!;
    expect(s.amountPerYear).toBe(3600);
    const birth = plan.household.people[0]!.birth;
    const months = birth.year * 12 + birth.month - 1 + 59 * 12 + 6;
    expect(s.from).toEqual({ year: Math.floor(months / 12), month: (months % 12) + 1 });
  });
});

describe('shapeProblems: a mortgage needs its payment (issue 37)', () => {
  it('names a mortgage with no paymentMonthly, which the engine would read as NaN', () => {
    const plan = exampleHousehold();
    const home = plan.realEstate.findIndex((r) => r.mortgage);
    const without = structuredClone(plan);
    delete (without.realEstate[home]!.mortgage as { paymentMonthly?: number }).paymentMonthly;
    expect(shapeProblems(without)).toEqual([`realEstate[${home}] (${plan.realEstate[home]!.label}): mortgage.paymentMonthly (or mortgage.termYearsLeft)`]);
    expect(shapeProblems(plan)).toEqual([]);
  });
});

// issue 74: an account value that is not a number made the projection run on NaN; a card that brings one in is refused
describe('a card bringing in a value that is not a number (issue 74)', () => {
  it('refuses an account whose balance is not a number, naming the balance', () => {
    const before = exampleHousehold();
    const after = exampleHousehold();
    (after.accounts[0] as unknown as Record<string, unknown>).balance = 'about 40k';
    expect(shapeProblems(after).join('; ')).toMatch(/accounts\[0\].*: balance/);
    expect(cardProblem(before, after)?.reason).toMatch(/balance/);
  });
  it('refuses a return row whose band has no mean, naming the row and field', () => {
    const before = exampleHousehold();
    const after = exampleHousehold();
    const key = after.accounts[0]!.returnKey ?? after.accounts[0]!.id;
    delete (after.assumptions.returnProfile.perAccount[key]!.expected as unknown as Record<string, unknown>).nominalMeanPct;
    expect(cardProblem(before, after)?.reason).toMatch(new RegExp(`${key}.*expected\\.nominalMeanPct is missing`));
  });
  it('a band gap already in the plan does not hide a new one (review round 1)', () => {
    const before = exampleHousehold();
    const key = before.accounts[0]!.returnKey ?? before.accounts[0]!.id;
    delete (before.assumptions.returnProfile.perAccount[key]!.pessimistic as unknown as Record<string, unknown>).nominalMeanPct;
    const after = structuredClone(before);
    delete (after.assumptions.returnProfile.perAccount[key]!.expected as unknown as Record<string, unknown>).deviationPct;
    expect(cardProblem(before, after)?.reason).toMatch(/expected\.deviationPct is missing/);
    const same = structuredClone(before);
    delete (same.assumptions.returnProfile.perAccount[key]!.pessimistic as unknown as Record<string, unknown>).deviationPct;
    expect(cardProblem(before, same)?.reason).toMatch(/pessimistic\.deviationPct is missing/);
  });
  it('the example household still passes both checks', () => {
    expect(shapeProblems(exampleHousehold())).toEqual([]);
    expect(cardProblem(exampleHousehold(), exampleHousehold())).toBeNull();
  });
});

// Issue 163: an income line with no "Grows with" choice made every year's tax NaN.
describe('an income line with no rise category (issue 163)', () => {
  const withoutRise = (): Plan => {
    const plan = exampleHousehold();
    for (const line of plan.income) delete (line as unknown as Record<string, unknown>).colaCategory;
    return plan;
  };

  it('an income line with no rise category gets the form\'s default, general (issue 163)', () => {
    const fixed = repairPlan(withoutRise());
    expect(fixed.income.length).toBeGreaterThan(0);
    for (const line of fixed.income) expect(line.colaCategory).toBe('general');
  });

  it('the repaired plan projects with no NaN and no unsettled tax (issue 163)', () => {
    const warnings = [...runProjection(repairPlan(withoutRise()), fixturePacks(), { band: 'expected', startYear: 2026 }).warnings];
    expect(warnings.filter((w) => w.includes('NaN') || w.includes('did not settle'))).toEqual([]);
  });

  it('a rise category that was given is left alone (issue 163)', () => {
    const plan = exampleHousehold();
    plan.income[0]!.colaCategory = 'none';
    plan.income[1]!.colaCategory = 'healthcare';
    const fixed = repairPlan(plan);
    expect(fixed.income[0]!.colaCategory).toBe('none');
    expect(fixed.income[1]!.colaCategory).toBe('healthcare');
  });
});
