// Issue 62: the December tax settlement finds the tax that pays exactly its own tax in a few passes at any marginal
// rate below 100%, and a year that cannot settle (a cliff) warns with the size of the gap.

import { describe, expect, it } from 'vitest';
import { shippedPacks } from './fixtures/shipped.js';
import { runProjection, settleTax, usPlan, type Plan } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';
import { noHealthcare } from './fixtures/household.js';

describe('settleTax (issue 62)', () => {
  it('settles a linear tax within 4 passes, where the plain loop needed more than 12', () => {
    const r = settleTax((x) => 10_000 + 0.31 * x, 10_000);
    expect(r.converged).toBe(true);
    expect(r.amount).toBeCloseTo(10_000 / 0.69, 2);
    expect(r.passes).toBeLessThanOrEqual(4);
  });
  it('settles a marginal rate near 100%', () => {
    const r = settleTax((x) => 1_000 + 0.95 * x, 0);
    expect(r.converged).toBe(true);
    expect(r.amount).toBeCloseTo(20_000, 2);
    expect(r.passes).toBeLessThanOrEqual(6);
  });
  it('settles across a bracket edge exactly', () => {
    // 20% of income below 20,000, 50% above; base income 18,000 plus the amount paid: the answer is 6,000
    const step = (x: number) => (18_000 + x < 20_000 ? 0.2 * (18_000 + x) : 4_000 + 0.5 * (18_000 + x - 20_000));
    const r = settleTax(step, 0);
    expect(r.converged).toBe(true);
    expect(r.amount).toBeCloseTo(6_000, 2);
    expect(r.passes).toBeLessThanOrEqual(8);
  });
  it('stops at the cap and reports the gap on a cliff with no answer', () => {
    const r = settleTax((x) => (x < 5_000 ? 6_000 : 4_000), 0);
    expect(r.converged).toBe(false);
    expect(r.passes).toBe(30);
    expect(r.gap).toBeGreaterThanOrEqual(1_000); // the jump is 2,000; any estimate leaves at least half of it
  });
  it('accepts an answer only within half a cent of the true one, even near a 100% rate (Codex round 1 on #65)', () => {
    const r = settleTax((x) => 1_000 + 0.95 * x, 19_999.95);
    expect(r.converged).toBe(true);
    expect(Math.abs(r.amount - 20_000)).toBeLessThan(0.005);
  });
  it('evaluates the step at most 30 times, and reports each evaluation as a pass (Codex round 1 on #65)', () => {
    let calls = 0;
    const r = settleTax((x) => {
      calls++;
      return x < 5_000 ? 6_000 : 4_000;
    }, 6_000);
    expect(r.converged).toBe(false);
    expect(calls).toBeLessThanOrEqual(30);
    expect(r.passes).toBe(calls);
  });
  it('certifies an answer just past a bracket edge rather than trusting the slope below it (Codex round 2 on #65)', () => {
    const r = settleTax((x) => (x <= 1_000 ? 800.0039 + 0.2 * x : 1_000.0039 + 0.95 * (x - 1_000)), 999.9805);
    expect(r.converged).toBe(true);
    expect(Math.abs(r.amount - 1_000.078)).toBeLessThan(0.005);
  });
  it('settles near the answer at a 95% rate within 6 passes (Codex round 4 on #65)', () => {
    const r = settleTax((x) => 1_000 + 0.95 * x, 19_999.96);
    expect(r.converged).toBe(true);
    expect(Math.abs(r.amount - 20_000)).toBeLessThan(0.005);
    expect(r.passes).toBeLessThanOrEqual(6);
  });
  it('does not divide by zero when two passes see the same amount', () => {
    const r = settleTax(() => 7_000, 7_000);
    expect(r.converged).toBe(true);
    expect(r.amount).toBe(7_000);
  });
});

describe('a conversion whose tax is paid from the converted account (Codex round 1 on #65)', () => {
  it('records as tax-deferred withdrawals exactly what was taken from the tax-deferred accounts', () => {
    const p: Plan = noHealthcare(fixtureHousehold());
    p.realEstate = [];
    p.budget = [];
    for (const x of p.household.people) x.longevityAge = 2026 - x.birth.year;
    p.accounts.find((a) => a.id === 'cash')!.balance = 0;
    p.income = [{ id: 'p', label: 'p', ownerId: 'person-1', kind: 'pension', amountPerYear: 150_000, from: { year: 2026, month: 1 }, to: null, colaCategory: 'none', taxable: true }];
    p.transfers = [{ id: 'c', kind: 'conversion', fromAccountId: 'ira-1', toAccountId: 'roth-1', amount: 300_000, when: { year: 2026, month: 1 }, taxFromAccountId: 'ira-1' }] as Plan['transfers'];
    const y = runProjection(p, shippedPacks('2026-11-22'), { band: 'expected', startYear: 2026, yearlyReturnPct: () => 0 }).years[0]!;
    const paid = 1_200_000 - y.balancesEnd['ira-1']! - y.balancesEnd['ira-2']!;
    expect(Math.abs(paid - y.taxes.recognised.taxDeferredWithdrawals)).toBeLessThan(0.005);
  });
});

describe('the projection (issue 62)', () => {
  // the engine fixture with only tax-deferred money: every bill is paid by a taxable withdrawal
  const plan = fixtureHousehold();
  for (const a of plan.accounts) if (a.taxTreatment !== 'taxDeferred') a.balance = 0;
  // the old loop charged each person 862 a year of care at this home's price index of 1.06; typed here so the
  // comparison is on the same bill
  for (const seg of usPlan(plan).coverage.segments) seg.oopOverrideAnnual = 862 * 1.06;
  // The old loop predates the Additional Medicare Tax (#21), and this household's $430k of wages pays it through 2028,
  // which also leaves less to earn on afterwards; the comparison runs on the tables without it, as the loop did. The
  // same goes for payroll tax (Decision 101): the loop predates it, so its rates are zero here.
  const packs = shippedPacks('2026-11-22');
  for (const row of packs['us']!.taxes!.years) {
    delete row.additionalMedicareTax;
    if (row.payrollTax) row.payrollTax = { ...row.payrollTax, socialSecurityRatePct: 0, medicareRatePct: 0 };
  }
  const r = runProjection(plan, packs, { band: 'expected', startYear: 2026 });
  it('warns of no unsettled year', () => {
    expect(r.warnings.filter((w) => w.includes('tax settlement'))).toEqual([]);
  });
  it('records each year within a dollar of what the old loop recorded', () => {
    // captured from the 12-pass loop before this change (its own error was a few cents)
    const before: Record<number, number> = { 2026: 113813.44, 2029: 37964.85, 2033: 14480.15, 2034: 37690.76, 2035: 38738.28, 2036: 28682.04, 2037: 29138.16, 2038: 25605.83, 2046: 30909.72 };
    for (const [year, tax] of Object.entries(before)) expect(Math.abs(r.years.find((y) => y.year === +year)!.taxes.total - tax), year).toBeLessThan(1);
  });
});
