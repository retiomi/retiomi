// Payroll tax (Decision 101): the employee's 6.2% social security on each person's wages up to the year's wage base and
// 1.45% Medicare on all wages, from the shipped federal rows. Worksheets by hand.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TaxesFile } from '@planner/packs';
import { computeTax, emptyTaxInputs, payrollTax, selectPayrollRules, selectSelfEmploymentRules, TaxTableError, type TaxInputs, type TaxRules } from '../src/index.js';
import { FEDERAL_2026, fixturePacks } from '../../engine/test/fixtures/packs.js';

const federal = JSON.parse(readFileSync(new URL('../../../packs/us/taxes.json', import.meta.url), 'utf8')) as TaxesFile;
const p2026 = selectPayrollRules(federal, 2026, 3)!;
const si = fixturePacks()['us']!.socialInsurance!;

function rules(over: Partial<TaxRules> = {}): TaxRules {
  return { year: 2026, federal: FEDERAL_2026, federalIndex: 1, state: null, stateIndex: 1, stateJurisdiction: 'us', socialInsurance: si, payroll: p2026, selfEmployment: selectSelfEmploymentRules(federal, 2026, 3), ...over };
}
const single = (over: Partial<TaxInputs>): TaxInputs => ({ ...emptyTaxInputs('single'), ...over });

describe('payroll tax (Decision 101)', () => {
  it('a single earner of $100,000 in 2026 pays 7,650, all of it in the federal total', () => {
    const t = computeTax(single({ wages: 100_000 }), rules());
    expect(t.payrollTax).toBeCloseTo(7_650, 6);
    const none = computeTax(single({ wages: 100_000 }), rules({ payroll: { ...p2026, socialSecurityRatePct: 0, medicareRatePct: 0 } }));
    expect(t.federalTotal - none.federalTotal).toBeCloseTo(7_650, 6);
    expect(t.total - none.total).toBeCloseTo(7_650, 6);
    // not deductible: income tax is unchanged
    expect(t.ordinaryTax).toBeCloseTo(none.ordinaryTax, 6);
  });

  it('social security stops at the wage base per person; Medicare does not', () => {
    // 2026 base 184,500: 6.2% x (184,500 + 180,000) = 22,599; 1.45% x 430,000 = 6,235
    const r = payrollTax(430_000, [250_000, 180_000], p2026);
    expect(r.socialSecurity).toBeCloseTo(22_599, 6);
    expect(r.medicare).toBeCloseTo(6_235, 6);
    expect(r.tax).toBeCloseTo(28_834, 6);
    // wages no person accounts for are one more person's
    expect(payrollTax(100_000, [], p2026).tax).toBeCloseTo(7_650, 6);
    expect(payrollTax(300_000, [250_000], p2026).socialSecurity).toBeCloseTo((184_500 + 50_000) * 0.062, 6);
  });

  it('wages and self-employment profit pay social security once, up to the base', () => {
    // wages 150,000 and profit 100,000 (92,350 net earnings): payroll on 150,000; self-employment on the 34,500 left
    const t = computeTax(single({ wages: 150_000, selfEmployment: [{ profit: 100_000, wages: 150_000 }] }), rules());
    expect(t.payrollTax).toBeCloseTo(150_000 * 0.0765, 6);
    const seSocialSecurity = 34_500 * 0.124;
    const seMedicare = 92_350 * 0.029;
    const additional = (150_000 + 92_350 - 200_000) * 0.009; // threshold 200,000 less wages, on net earnings
    expect(t.selfEmploymentTax).toBeCloseTo(seSocialSecurity + seMedicare + additional, 6);
  });

  it('wages with no payroll table are refused, naming the year; no wages need no table', () => {
    expect(() => computeTax(single({ wages: 90_000 }), rules({ payroll: null }))).toThrow(TaxTableError);
    expect(() => computeTax(single({ wages: 90_000 }), rules({ payroll: null }))).toThrow(/2026/);
    expect(computeTax(single({ pensions: 90_000 }), rules({ payroll: null })).payrollTax).toBe(0);
  });

  it('past the last row the wage base grows with general inflation and the rates carry forward', () => {
    const r = selectPayrollRules(federal, 2030, 3)!;
    expect(r.wageBase).toBeCloseTo(192_300 * 1.03 ** 3, 6);
    expect(r.socialSecurityRatePct).toBe(6.2);
    expect(r.medicareRatePct).toBe(1.45);
  });

  it('every shipped row states the same wage base for payroll as for self-employment', () => {
    for (const y of federal.years) {
      expect(y.payrollTax, String(y.year)).toBeDefined();
      expect(y.payrollTax!.wageBase, String(y.year)).toBe(y.selfEmploymentTax!.wageBase);
    }
  });
});
