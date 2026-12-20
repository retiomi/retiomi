import { describe, expect, it } from 'vitest';
import { balanceSheet, firstRunning, sensitivityCandidates, usPlan } from '../src/index.js';
import { fixturePacks } from './fixtures/packs.js';
import { fixtureHousehold } from './fixtures/household.js';

describe('balanceSheet', () => {
  it('adds up the fixture household as entered', () => {
    const plan = fixtureHousehold();
    const b = balanceSheet(plan, { year: 2026, month: 6 });
    const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);
    expect(b.accounts.total).toBe(sum(plan.accounts.map((a) => a.balance)));
    expect(b.accounts.byTreatment.taxFree).toBe(sum(plan.accounts.filter((a) => a.taxTreatment === 'taxFree').map((a) => a.balance)));
    expect(b.realEstate.equity).toBe(b.realEstate.value - b.realEstate.owed);
    const monthly = sum(plan.budget.map((l) => (l.frequency === 'yearly' ? l.amount / 12 : l.amount)));
    expect(b.spending.perMonth).toBeCloseTo(monthly, 6);
  });

  it('counts only income and budget lines running in the month', () => {
    const plan = fixtureHousehold();
    plan.income = [
      { id: 'w', label: 'Pay', ownerId: 'joint', kind: 'work', amountPerYear: 100_000, from: { year: 2020, month: 1 }, to: { year: 2029, month: 5 }, colaCategory: 'general', taxable: true },
      { id: 'p', label: 'Pension', ownerId: 'joint', kind: 'pension', amountPerYear: 30_000, from: { year: 2030, month: 1 }, to: null, colaCategory: 'none', taxable: true },
      { id: 'x', label: 'Gift', ownerId: 'joint', kind: 'windfall', amountPerYear: 50_000, from: { year: 2026, month: 6 }, to: null, colaCategory: 'none', taxable: false },
    ];
    plan.budget = [
      { id: 'a', category: 'travel', label: 'Trips', amount: 12_000, frequency: 'yearly', essential: false, deductible: false, start: null, end: null, scope: 'everywhere' },
      { id: 'b', category: 'education', label: 'Tuition', amount: 2_000, frequency: 'monthly', essential: true, deductible: false, start: null, end: { year: 2025, month: 12 }, scope: 'everywhere' },
    ];
    const now = balanceSheet(plan, { year: 2026, month: 6 });
    expect(now.income.byKind).toMatchObject({ work: 100_000, pension: 0, windfall: 50_000 });
    expect(balanceSheet(plan, { year: 2026, month: 7 }).income.perYear).toBe(100_000);
    expect(balanceSheet(plan, { year: 2031, month: 1 }).income.perYear).toBe(30_000);
    expect(now.spending.perMonth).toBe(1_000);
    expect(now.spending.byCategory).toEqual({ travel: 1_000 });
  });

  it('an empty plan sums to zero', () => {
    const plan = fixtureHousehold();
    Object.assign(plan, { accounts: [], realEstate: [], income: [], budget: [], oneTime: [] });
    const b = balanceSheet(plan, { year: 2026, month: 1 });
    expect([b.accounts.total, b.realEstate.equity, b.income.perYear, b.spending.perMonth, b.oneTimeAhead]).toEqual([0, 0, 0, 0, 0]);
  });
});

describe('balancesByTreatment', () => {
  it('sums each year by tax treatment and matches the liquid total', async () => {
    const { runProjection, balancesByTreatment } = await import('../src/index.js');
    const { fixturePacks } = await import('./fixtures/packs.js');
    const plan = fixtureHousehold();
    const p = runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 });
    const rows = balancesByTreatment(plan, p.years);
    expect(rows).toHaveLength(p.years.length);
    const first = rows[0]!;
    const sum = first.cash + first.taxable + first.taxDeferred + first.taxFree;
    expect(sum).toBeCloseTo(Object.values(p.years[0]!.balancesEnd).reduce((a, b) => a + b, 0), 6);
  });
});

describe('debts on the balance sheet (Decision 75)', () => {
  it('adds what each kind of debt owes and the monthly payments, and the mortgage payments apart', () => {
    const plan = fixtureHousehold();
    plan.debts = [
      { id: 'card', label: 'Card', kind: 'creditCard', balance: 8_000, ratePct: 22, paymentMonthly: 300, extraMonthly: 100 },
      { id: 'car', label: 'Car', kind: 'auto', balance: 20_000, ratePct: 6, paymentMonthly: 450 },
      { id: 'gone', label: 'Paid', kind: 'auto', balance: 0, ratePct: 6, paymentMonthly: 450 },
    ];
    const b = balanceSheet(plan, { year: 2026, month: 1 });
    expect(b.debts.owed).toBe(28_000);
    expect(b.debts.byKind.creditCard).toBe(8_000);
    expect(b.debts.byKind.auto).toBe(20_000);
    expect(b.debts.paymentsMonthly).toBe(850);
    expect(b.mortgagePaymentsMonthly).toBe(2_800);
    const none = balanceSheet(fixtureHousehold(), { year: 2026, month: 1 });
    expect(none.debts.owed).toBe(0);
  });
});

describe('benefits of people no longer in the household (Decision 94)', () => {
  // Decision 94: the benefit records live in the module's section, keyed by person; a record whose person has left the
  // household stays stored and counts for nothing.
  it('leaves out the benefit of a person no longer in the household, and keeps the stored record', () => {
    const plan = fixtureHousehold();
    const gone = plan.household.people[0]!;
    const theirs = usPlan(plan).benefits.find((b) => b.personId === gone.id)!;
    const before = balanceSheet(plan, { year: 2026, month: 6 }).benefitsMonthly;
    expect(theirs.piaMonthly).toBeGreaterThan(0);
    plan.household.people = plan.household.people.slice(1);
    expect(balanceSheet(plan, { year: 2026, month: 6 }).benefitsMonthly).toBe(before - theirs.piaMonthly);
    expect(usPlan(plan).benefits).toContain(theirs);
  });

  it('offers no benefit input to the sensitivity run when the only benefit belongs to nobody in the household', () => {
    const plan = fixtureHousehold();
    const kept = plan.household.people[0]!.id;
    usPlan(plan).benefits = usPlan(plan).benefits.filter((b) => b.personId !== kept).map((b) => ({ ...b }));
    plan.household.people = plan.household.people.slice(0, 1);
    expect(usPlan(plan).benefits.length).toBeGreaterThan(0);
    expect(sensitivityCandidates(plan, fixturePacks()).map((r) => r.input).filter((i) => i.includes('benefits'))).toEqual([]);
  });
});

describe('recurring income (issue 202)', () => {
  it('leaves a windfall paid in the month out of the recurring total', () => {
    const plan = fixtureHousehold();
    plan.income = [
      { id: 'r', label: 'Rent', ownerId: 'joint', kind: 'rental', amountPerYear: 30_000, from: { year: 2026, month: 1 }, to: null, colaCategory: 'general', taxable: true },
      { id: 'w', label: 'Gift', ownerId: 'joint', kind: 'windfall', amountPerYear: 200_000, from: { year: 2026, month: 12 }, to: null, colaCategory: 'none', taxable: false },
    ];
    const b = balanceSheet(plan, { year: 2026, month: 12 });
    expect(b.income.perYear).toBe(230_000);
    expect(b.income.recurringPerYear).toBe(30_000);
  });
});

describe('firstRunning (issue 202)', () => {
  const at = { year: 2026, month: 12 };
  const line = (id: string, start: { year: number; month: number } | null, end: { year: number; month: number } | null, category: 'groceries' | 'travel' = 'groceries') => ({
    id, category, label: id, amount: 100, frequency: 'monthly' as const, essential: true, deductible: false, start, end, scope: 'everywhere' as const,
  });
  const stream = (id: string, kind: 'rental' | 'windfall' | 'work', from: { year: number; month: number }, to: { year: number; month: number } | null) => ({
    id, label: id, ownerId: 'joint', kind, amountPerYear: 12_000, from, to, colaCategory: 'general' as const, taxable: true,
  });

  it('finds the first month a spending line runs, by section and by category', () => {
    const plan = fixtureHousehold();
    plan.budget = [line('a', { year: 2028, month: 6 }, null, 'travel'), line('b', { year: 2027, month: 1 }, null)];
    const f = firstRunning(plan, at);
    expect(f.spending).toEqual({ year: 2027, month: 1 });
    expect(f.spendingByCategory.groceries).toEqual({ year: 2027, month: 1 });
    expect(f.spendingByCategory.travel).toEqual({ year: 2028, month: 6 });
  });

  it('is this month when a line runs now, and null when nothing runs again', () => {
    const plan = fixtureHousehold();
    plan.budget = [line('now', null, null)];
    expect(firstRunning(plan, at).spending).toEqual(at);
    plan.budget = [line('ended', null, { year: 2025, month: 12 })];
    expect(firstRunning(plan, at).spending).toBeNull();
    plan.budget = [];
    expect(firstRunning(plan, at).spending).toBeNull();
  });

  it('never lets a lump sum decide the month, and finds income by kind', () => {
    const plan = fixtureHousehold();
    plan.income = [stream('gift-past', 'windfall', { year: 2026, month: 6 }, null), stream('rent', 'rental', { year: 2027, month: 1 }, null)];
    const f = firstRunning(plan, at);
    expect(f.income).toEqual({ year: 2027, month: 1 });
    expect(f.incomeByKind.rental).toEqual({ year: 2027, month: 1 });
    expect(f.incomeByKind.windfall).toBeUndefined();
    plan.income = [stream('gift', 'windfall', { year: 2029, month: 3 }, null)];
    expect(firstRunning(plan, at).income).toBeNull();
    plan.income = [stream('pay', 'work', { year: 2020, month: 1 }, { year: 2026, month: 11 })];
    expect(firstRunning(plan, at).income).toBeNull();
  });
});
