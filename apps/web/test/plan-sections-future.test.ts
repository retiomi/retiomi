// Issue 202: a plan whose lines all start after this month must not read $0 on the plan panel's rows.
import { describe, expect, it } from 'vitest';
import { emptyPlan, exampleHousehold } from '../src/example/household.js';
import { planSections } from '../src/plan/sections.js';

const TODAY = { year: 2026, month: 12 };
const JAN = { year: 2027, month: 1 };

function futurePlan() {
  const plan = emptyPlan('p', '2026-12-01');
  plan.budget = [
    { id: 'u', category: 'utilities', label: 'Utilities', amount: 300, frequency: 'monthly', essential: true, deductible: false, start: JAN, end: null, scope: 'everywhere' },
    { id: 'g', category: 'groceries', label: 'Groceries', amount: 1_500, frequency: 'monthly', essential: true, deductible: false, start: JAN, end: null, scope: 'everywhere' },
    { id: 't', category: 'transport', label: 'Transport', amount: 300, frequency: 'monthly', essential: true, deductible: false, start: JAN, end: null, scope: 'everywhere' },
  ];
  plan.income = [
    { id: 'rent', label: 'Condo rent', ownerId: 'joint', kind: 'rental', amountPerYear: 37_800, from: JAN, to: null, colaCategory: 'general', taxable: true },
  ];
  return plan;
}

const row = (plan: ReturnType<typeof emptyPlan>, id: string) => planSections(plan, TODAY).find((s) => s.id === id)!;

describe('plan rows when every line starts later (issue 202)', () => {
  it('shows spending that starts next month with its amount and month', () => {
    expect(row(futurePlan(), 'expenses').figure).toBe('$2,100 a month from Jan 2027');
  });

  it('shows income that starts later with its amount and month, on the section and its group', () => {
    const income = row(futurePlan(), 'income');
    expect(income.figure).toBe('$37.8k a year from Jan 2027');
    expect(income.subsections.find((x) => x.id === 'income-other')!.figure).toBe('$37.8k a year from Jan 2027');
  });

  it('gives each category its own amount and month', () => {
    const groceries = row(futurePlan(), 'expenses').subsections.find((x) => x.id === 'expenses-groceries')!;
    expect(groceries.figure).toBe('$1,500 a month from Jan 2027');
  });

  it('reads each row on its own when one runs now and another starts later', () => {
    const plan = futurePlan();
    plan.budget.push({ id: 'd', category: 'dining', label: 'Dining', amount: 400, frequency: 'monthly', essential: false, deductible: false, start: null, end: null, scope: 'everywhere' });
    plan.income.push({ id: 'pay', label: 'Pay', ownerId: 'joint', kind: 'work', amountPerYear: 120_000, from: { year: 2020, month: 1 }, to: { year: 2026, month: 12 }, colaCategory: 'general', taxable: true });
    const ex = row(plan, 'expenses');
    expect(ex.figure).toBe('$400 a month');
    expect(ex.subsections.find((x) => x.id === 'expenses-dining')!.figure).toBe('$400 a month');
    expect(ex.subsections.find((x) => x.id === 'expenses-groceries')!.figure).toBe('$1,500 a month from Jan 2027');
    const income = row(plan, 'income');
    expect(income.figure).toBe('$120k a year now');
    expect(income.subsections.find((x) => x.id === 'income-work')!.figure).toBe('$120k a year');
    expect(income.subsections.find((x) => x.id === 'income-other')!.figure).toBe('$37.8k a year from Jan 2027');
  });

  it('does not read a future lump sum as a yearly income', () => {
    const plan = emptyPlan('p', '2026-12-01');
    plan.income = [{ id: 'gift', label: 'Inheritance', ownerId: 'joint', kind: 'windfall', amountPerYear: 200_000, from: { year: 2029, month: 3 }, to: null, colaCategory: 'none', taxable: false }];
    expect(row(plan, 'income').figure).toBe('None yet');
  });

  it('keeps a lump sum out of a later figure, and shows one paid this month as now', () => {
    const plan = futurePlan();
    plan.income.push({ id: 'gift', label: 'Inheritance', ownerId: 'joint', kind: 'windfall', amountPerYear: 200_000, from: JAN, to: null, colaCategory: 'none', taxable: false });
    expect(row(plan, 'income').figure).toBe('$37.8k a year from Jan 2027');
    expect(row(plan, 'income').subsections.find((x) => x.id === 'income-other')!.figure).toBe('$37.8k a year from Jan 2027');
    const now = emptyPlan('p', '2026-12-01');
    now.income = [{ id: 'gift', label: 'Inheritance', ownerId: 'joint', kind: 'windfall', amountPerYear: 200_000, from: TODAY, to: null, colaCategory: 'none', taxable: false }];
    expect(row(now, 'income').figure).toBe('$200k a year now');
    expect(row(now, 'income').subsections.find((x) => x.id === 'income-other')!.figure).toBe('$200k a year');
    // a lump sum this month beside a pension from next month: the pension decides the row
    now.income.push({ id: 'pen', label: 'Pension', ownerId: 'joint', kind: 'pension', amountPerYear: 30_000, from: JAN, to: null, colaCategory: 'none', taxable: true });
    expect(row(now, 'income').figure).toBe('$30k a year from Jan 2027');
  });

  it('reads None yet on a category or income group whose lines have all ended, under a None yet header', () => {
    const old = { year: 2025, month: 12 };
    const plan = emptyPlan('p', '2026-12-01');
    plan.budget = [{ id: 'g', category: 'groceries', label: 'Groceries', amount: 1_500, frequency: 'monthly', essential: true, deductible: false, start: old, end: old, scope: 'everywhere' }];
    plan.income = [{ id: 'rent', label: 'Rent', ownerId: 'joint', kind: 'rental', amountPerYear: 30_000, from: old, to: old, colaCategory: 'general', taxable: true }];
    const ex = row(plan, 'expenses');
    expect(ex.figure).toBe('None yet');
    expect(ex.subsections.find((x) => x.id === 'expenses-groceries')!.figure).toBe('None yet');
    const income = row(plan, 'income');
    expect(income.figure).toBe('None yet');
    expect(income.subsections.find((x) => x.id === 'income-other')!.figure).toBe('None yet');
    expect(income.subsections.find((x) => x.id === 'income-work')!.figure).toBe('None yet');
  });

  it('says None yet when nothing ever runs', () => {
    const plan = emptyPlan('p', '2026-12-01');
    expect(row(plan, 'expenses').figure).toBe('None yet');
    expect(row(plan, 'income').figure).toBe('None yet');
  });

  it('leaves a plan with lines running now as it was', () => {
    const plan = exampleHousehold();
    const s = planSections(plan, { year: 2026, month: 11 });
    expect(s.find((x) => x.id === 'expenses')!.figure).toBe('$5,120 a month');
    expect(s.find((x) => x.id === 'income')!.figure).toBe('$430k a year now');
  });
});
