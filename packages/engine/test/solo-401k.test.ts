// Self-employment income and the Solo 401(k) (Decision 99), projected on the shipped 2026 tables. Worksheets by hand:
// profit P, net earnings 92.35% of P, self-employment tax 15.3% of that (below the wage base), half of it deducted;
// the plan's earnings base E = P less that half.

import { describe, expect, it } from 'vitest';
import { runProjection, soloPlanAmounts, usPlan, usPlanProblems, type IncomeStream, type Plan, type SoloPlan } from '../src/index.js';
import { selectPlanLimits, selectSelfEmploymentRules } from '@planner/tax';
import { fixtureHousehold, noHealthcare } from './fixtures/household.js';
import { shippedPacks } from './fixtures/shipped.js';

const packs = shippedPacks('2026-11-23');
const opts = { band: 'expected' as const, startYear: 2026 };

/** One person born in the given year, $110,000 of profit a year through 2030, a tax-deferred and a tax-free account. */
function business(birthYear: number, profit = 110_000, to: IncomeStream['to'] = { year: 2030, month: 12 }): Plan {
  const base = noHealthcare(fixtureHousehold());
  return {
    ...base,
    household: { ...base.household, people: [{ id: 'person-1', label: 'owner', birth: { year: birthYear, month: 6 }, retirement: { year: 2031, month: 1 }, longevityAge: 90 }] },
    accounts: [
      { id: 'cash', label: 'cash', ownerId: 'person-1', taxTreatment: 'cash', balance: 200_000, returnKey: 'cash', contributions: [] },
      { id: 'ira', label: 'ira', ownerId: 'person-1', taxTreatment: 'taxDeferred', balance: 100_000, returnKey: 'equity', contributions: [] },
      { id: 'roth', label: 'roth', ownerId: 'person-1', taxTreatment: 'taxFree', balance: 100_000, returnKey: 'equity', contributions: [] },
    ],
    realEstate: [],
    income: [{ id: 'business', label: 'Consulting', ownerId: 'person-1', kind: 'selfEmployment', amountPerYear: profit, from: { year: 2026, month: 1 }, to, colaCategory: 'none', taxable: true }],
    modules: { us: { ...(base.modules['us'] as object), filingStatus: 'single', benefits: [] } },
    // no growth, so the year's income is the profit alone
    assumptions: { ...base.assumptions, returnProfile: { preset: 'custom', perAccount: { cash: flat, equity: flat } } },
  };
}

const flat = { pessimistic: { nominalMeanPct: 0, deviationPct: 0 }, expected: { nominalMeanPct: 0, deviationPct: 0 }, optimistic: { nominalMeanPct: 0, deviationPct: 0 } };
const year = (plan: Plan, y = 2026) => runProjection(plan, packs, opts).years.find((r) => r.year === y)!;

describe('self-employment income (Decision 99)', () => {
  it('is ordinary income under Work, charged self-employment tax with half of it deducted', () => {
    const y = year(business(1975));
    expect(y.incomeBySource.work).toBeCloseTo(110_000, 6);
    // not wages: wages are what other taxes on pay will read
    expect(y.wages).toBe(0);
    expect(y.taxes.selfEmploymentTax).toBeCloseTo(15_542.505, 6);
    expect(y.taxes.agi).toBeCloseTo(102_228.7475, 6);
    expect(y.taxes.total).toBeCloseTo(y.taxes.ordinaryTax + y.taxes.capitalGainsTax + y.taxes.surtax + y.taxes.penalties + y.taxes.stateTax + 15_542.505, 6);
  });

  it('sits in the attribution surcharges line, so the year still adds up', () => {
    const p = runProjection(business(1975), packs, opts);
    const a = p.attribution.byYear.find((r) => r.year === 2026)!;
    const y = p.years.find((r) => r.year === 2026)!;
    expect(a.taxes.surcharges).toBeCloseTo(y.taxes.surtax + y.taxes.selfEmploymentTax, 6);
    expect(a.taxes.income + a.taxes.capitalGains + a.taxes.surcharges + a.taxes.penalties + a.taxes.state).toBeCloseTo(y.taxes.total, 6);
  });

  it('a joint self-employment stream is refused, naming the path', () => {
    const plan = business(1975);
    plan.income[0] = { ...plan.income[0]!, ownerId: 'joint' };
    expect(() => runProjection(plan, packs, opts)).toThrow(/income\[0\]\.ownerId/);
  });
});

/** The plan with one solo plan on the business income. */
function withSolo(plan: Plan, solo: Partial<SoloPlan> = {}): Plan {
  usPlan(plan).soloPlans = [{ id: 'solo', incomeId: 'business', accountId: 'ira', deferral: 'max', employer: 'max', ...solo }];
  return plan;
}

const federal = packs['us']!.taxes!;
const limits2026 = selectPlanLimits(federal, 2026, 3)!;
const se2026 = selectSelfEmploymentRules(federal, 2026, 3)!;
const amounts = (profit: number, age: number, deferral: SoloPlan['deferral'] = 'max', employer: SoloPlan['employer'] = 'max') =>
  soloPlanAmounts({ profit, wages: 0, age, deferral, employer, limits: limits2026, selfEmployment: se2026 });

describe('the Solo 401(k) (Decision 99)', () => {
  it('the worked case: $110,000 at age 51 pays $32,500 employee and $20,445.75 employer, all pre-tax', () => {
    // E = 110,000 - 7,771.2525 = 102,228.7475; employer 20% x E = 20,445.7495; employee 24,500 + 8,000 = 32,500
    const a = amounts(110_000, 51);
    expect(a.employee).toBeCloseTo(32_500, 6);
    expect(a.employer).toBeCloseTo(20_445.7495, 6);
    const p = runProjection(withSolo(business(1975)), packs, opts);
    const y = p.years.find((r) => r.year === 2026)!;
    expect(y.balancesEnd['ira']! - 100_000).toBeCloseTo(52_945.7495, 4);
    expect(y.contributionsOwn).toBeCloseTo(52_945.7495, 4);
    // adjusted gross income falls by the whole contribution and the half deduction
    expect(y.taxes.agi).toBeCloseTo(110_000 - 7_771.2525 - 52_945.7495, 4);
    // paid in equal parts over the twelve months the business pays
    const jan = p.months.find((m) => m.year === 2026 && m.month === 1)!;
    expect(jan.contributions.taxDeferred).toBeCloseTo(52_945.7495 / 12, 4);
  });

  it('the combined limit caps the employer part', () => {
    // 400,000 at 45: employee 24,500; employer 20% x E is far above, cut to 72,000 - 24,500 = 47,500
    const a = amounts(400_000, 45);
    expect(a.employee).toBeCloseTo(24_500, 6);
    expect(a.employer).toBeCloseTo(47_500, 6);
  });

  it('the catch-up is employee money: employer money never exceeds the combined limit less regular deferrals', () => {
    // 500,000 at 55 with no deferral: the employer part alone stops at 72,000, never 72,000 + 8,000
    expect(amounts(500_000, 55, 0).employer).toBeLessThanOrEqual(72_000 + 1e-9);
    expect(amounts(500_000, 55, 0).employer).toBeCloseTo(72_000, 6);
    // a deferral of 10,000 leaves 62,000 for the employer; at the full 32,500 (8,000 of it catch-up), 47,500
    expect(amounts(500_000, 55, 10_000).employer).toBeCloseTo(62_000, 6);
    const full = amounts(500_000, 55);
    expect(full.employee).toBeCloseTo(32_500, 6);
    expect(full.employer).toBeCloseTo(47_500, 6);
  });

  it('a small profit caps both parts at earnings', () => {
    // 20,000 at 55: net 18,470, tax 2,825.91, half 1,412.955; E = 18,587.045; employer 3,717.409; employee E - employer
    const a = amounts(20_000, 55);
    expect(a.employer).toBeCloseTo(3_717.409, 6);
    expect(a.employee).toBeCloseTo(14_869.636, 6);
    expect(a.employee + a.employer).toBeCloseTo(18_587.045, 6);
  });

  it('the catch-up follows the owner\'s age at the end of the year', () => {
    expect(amounts(200_000, 62, 'max', 'none').employee).toBeCloseTo(35_750, 6);
    expect(amounts(200_000, 64, 'max', 'none').employee).toBeCloseTo(32_500, 6);
    expect(amounts(200_000, 49, 'max', 'none').employee).toBeCloseTo(24_500, 6);
    expect(amounts(200_000, 49, 'max', 'none').employer).toBe(0);
    // and in a projection: born June 1964, 62 at the end of 2026
    const y = year(withSolo(business(1964, 200_000), { employer: 'none' }));
    expect(y.contributionsOwn).toBeCloseTo(35_750, 6);
  });

  it('a part year uses that year\'s profit and pays over the months the business pays', () => {
    // 55,000 of profit: half tax 3,885.62625, E = 51,114.37375, employer 10,222.87475, employee 32,500
    const p = runProjection(withSolo(business(1975, 110_000, { year: 2026, month: 6 })), packs, opts);
    const y = p.years.find((r) => r.year === 2026)!;
    expect(y.contributionsOwn).toBeCloseTo(32_500 + 10_222.87475, 4);
    const month = (m: number) => p.months.find((r) => r.year === 2026 && r.month === m)!.contributions.taxDeferred;
    expect(month(6)).toBeCloseTo((32_500 + 10_222.87475) / 6, 4);
    expect(month(7)).toBe(0);
  });

  it('a Roth solo plan is paid in but not deducted', () => {
    const y = year(withSolo(business(1975), { accountId: 'roth' }));
    expect(y.balancesEnd['roth']! - 100_000).toBeCloseTo(52_945.7495, 4);
    expect(y.balancesEnd['ira']).toBeCloseTo(100_000, 6);
    expect(y.taxes.agi).toBeCloseTo(110_000 - 7_771.2525, 4);
  });

  it('a bad solo plan names the path', () => {
    const couple = (): Plan => {
      const plan = withSolo(business(1975));
      plan.household.people.push({ id: 'person-2', label: 'spouse', birth: { year: 1976, month: 1 }, retirement: { year: 2031, month: 1 }, longevityAge: 90 });
      plan.accounts.push({ id: 'ira-2', label: 'ira-2', ownerId: 'person-2', taxTreatment: 'taxDeferred', balance: 0, returnKey: 'equity', contributions: [] });
      plan.income.push({ id: 'salary', label: 'salary', ownerId: 'person-1', kind: 'work', amountPerYear: 50_000, from: { year: 2026, month: 1 }, to: null, colaCategory: 'none', taxable: true });
      return plan;
    };
    expect(usPlanProblems(usPlan(couple()), couple())).toEqual([]);
    const onWork = couple();
    usPlan(onWork).soloPlans![0]!.incomeId = 'salary';
    expect(usPlanProblems(usPlan(onWork), onWork).join('; ')).toMatch(/^modules\.us\.soloPlans\[0\]\.incomeId: /);
    const spouse = couple();
    usPlan(spouse).soloPlans![0]!.accountId = 'ira-2';
    expect(usPlanProblems(usPlan(spouse), spouse).join('; ')).toMatch(/^modules\.us\.soloPlans\[0\]\.accountId: /);
    const cash = couple();
    usPlan(cash).soloPlans![0]!.accountId = 'cash';
    expect(usPlanProblems(usPlan(cash), cash).join('; ')).toMatch(/^modules\.us\.soloPlans\[0\]\.accountId: /);
    // a projection refuses it
    expect(() => runProjection(onWork, packs, opts)).toThrow(/soloPlans\[0\]\.incomeId/);
    // one plan per person: a second plan for the same person would give them a second set of limits (push review)
    const twice = couple();
    twice.accounts.push({ id: 'roth', label: 'roth', ownerId: 'person-1', taxTreatment: 'taxFree', balance: 0, returnKey: 'equity', contributions: [] });
    usPlan(twice).soloPlans!.push({ id: 'solo-2', incomeId: 'business', accountId: 'roth', deferral: 'max', employer: 'max' });
    expect(usPlanProblems(usPlan(twice), twice)).toEqual(['modules.us.soloPlans[1].incomeId: "person-1" already has a solo plan; one per person']);
  });

  it('a typed deferral above the limit is cut to it, with one warning', () => {
    const p = runProjection(withSolo(business(1981), { deferral: 40_000, employer: 'none' }), packs, opts);
    expect(p.years.find((r) => r.year === 2026)!.contributionsOwn).toBeCloseTo(24_500, 6);
    const w = p.warnings.filter((m) => m.includes('soloPlans[0]'));
    expect(w.length).toBe(1);
    expect(w[0]).toMatch(/24,500/);
    // a typed amount under the limit is paid as typed, with no warning
    const under = runProjection(withSolo(business(1981), { deferral: 10_000, employer: 'none' }), packs, opts);
    expect(under.years.find((r) => r.year === 2026)!.contributionsOwn).toBeCloseTo(10_000, 6);
    expect(under.warnings.some((m) => m.includes('soloPlans[0]'))).toBe(false);
  });

  it('the shared-limit warning counts wages from a joint work stream', () => {
    const plan = withSolo(business(1975));
    plan.income.push({ id: 'salary', label: 'salary', ownerId: 'joint', kind: 'work', amountPerYear: 100_000, from: { year: 2026, month: 1 }, to: { year: 2026, month: 12 }, colaCategory: 'none', taxable: true });
    plan.accounts.find((a) => a.id === 'ira')!.contributions.push({ from: { year: 2026, month: 1 }, to: { year: 2026, month: 12 }, amountPerYear: 5_000, inflates: false });
    expect(runProjection(plan, packs, opts).warnings.filter((m) => /^2026: .*employee limit is shared/.test(m)).length).toBe(1);
  });

  it('warns once per person and year when the limit may be shared with an employer plan', () => {
    const shared = /2026: .*owner.* the employee limit is shared/;
    const plan = withSolo(business(1975));
    plan.income.push({ id: 'salary', label: 'salary', ownerId: 'person-1', kind: 'work', amountPerYear: 50_000, from: { year: 2026, month: 1 }, to: { year: 2026, month: 12 }, colaCategory: 'none', taxable: true });
    plan.accounts.find((a) => a.id === 'ira')!.contributions.push({ from: { year: 2026, month: 1 }, to: { year: 2026, month: 12 }, amountPerYear: 5_000, inflates: false });
    const p = runProjection(plan, packs, opts);
    expect(p.warnings.filter((m) => shared.test(m)).length).toBe(1);
    expect(p.warnings.some((m) => /2027: .*the employee limit is shared/.test(m))).toBe(false);
    plan.income = plan.income.filter((s) => s.id !== 'salary');
    expect(runProjection(plan, packs, opts).warnings.some((m) => /the employee limit is shared/.test(m))).toBe(false);
  });
});
