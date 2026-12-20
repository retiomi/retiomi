// Decision 75 on the dashboard: the spending charts show debt payments as their own band and count them when income
// falls short, and the "why" waterfall names the interest on debts apart from spending.
import { describe, expect, it } from 'vitest';
import { contractHousehold, runProjection } from '@planner/engine';
import { loadPackDir } from '@planner/packs/node';
import { fileURLToPath } from 'node:url';
import { attributionParts, expensesByGroup, firstShortfallYear, incomeVsExpenses } from '../src/dashboard/viewmodel.js';

const packs = loadPackDir(fileURLToPath(new URL('../../../packs/', import.meta.url)), { now: '2026-11-07' }).packs;
const base = contractHousehold('conversion-window')!;
const plan = { ...base, debts: [{ id: 'car', label: 'Car', kind: 'auto' as const, balance: 30_000, ratePct: 7, paymentMonthly: 600 }] };
const p = runProjection(plan, packs, { band: 'expected', startYear: 2026 });

describe('the dashboard with debts', () => {
  it('shows debt payments as their own spending band and counts them in the shortfall', () => {
    const g = expensesByGroup(p, 'general');
    const debts = g.series.find((s) => s.key === 'debts')!;
    expect(debts.label).toBe('Debt payments');
    expect(debts.values[0]).toBeGreaterThan(6_000);
    const v = incomeVsExpenses(p, 'general');
    expect(v.outFuture[0]).toBeCloseTo(v.expensesFuture[0]! + v.debtPaymentsFuture[0]!, 6);
    const y = firstShortfallYear(p);
    if (y !== null) {
      const row = p.years.find((r) => r.year === y)!;
      expect(row.expenses + row.healthcare + row.oneTime + row.debtPayments).toBeGreaterThan(row.income);
    }
    expect(expensesByGroup(runProjection(base, packs, { band: 'expected', startYear: 2026 }), 'general').series.some((s) => s.key === 'debts')).toBe(false);
  });

  it('names the interest on debts in the why waterfall, apart from spending', () => {
    const parts = attributionParts(p);
    const interest = parts.find((x) => x.label === 'Interest on debts')!;
    expect(interest.value).toBeCloseTo(-p.attribution.horizon.spendingByGroup.debt, 6);
    const total = parts.reduce((s, x) => s + x.value, 0);
    const a = p.attribution.horizon;
    expect(total).toBeCloseTo(a.closing - a.opening, 2);
  });
});
