// Self-employment tax (Decision 99): per person, 92.35% of profit taxed at 12.4% up to the year's wage base less that
// person's wages, plus 2.9% on all of it; then 0.9% on the household's part above the filing status's threshold less
// wages. Half of the 15.3% part comes off income before tax. Worksheets by hand on the shipped 2026 federal row.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TaxesFile } from '@planner/packs';
import { computeTax, emptyTaxInputs, selectSelfEmploymentRules, selfEmploymentTax, TaxTableError, type TaxRules } from '../src/index.js';
import { FEDERAL_2026, fixturePacks } from '../../engine/test/fixtures/packs.js';

const federal = JSON.parse(readFileSync(new URL('../../../packs/us/taxes.json', import.meta.url), 'utf8')) as TaxesFile;
const se2026 = selectSelfEmploymentRules(federal, 2026, 3)!;
const si = fixturePacks()['us']!.socialInsurance!;

function rules(selfEmployment = se2026): TaxRules {
  return { year: 2026, federal: FEDERAL_2026, federalIndex: 1, state: null, stateIndex: 1, stateJurisdiction: 'us', socialInsurance: si, payroll: { socialSecurityRatePct: 0, medicareRatePct: 0, wageBase: 0 }, selfEmployment };
}

describe('self-employment tax (Decision 99)', () => {
  it('a simple case: $110,000 profit, no wages, 2026', () => {
    // 110,000 x 92.35% = 101,585; x 15.3% = 15,542.505; half = 7,771.2525
    const r = selfEmploymentTax([{ profit: 110_000, wages: 0 }], 'single', se2026);
    expect(r.tax).toBeCloseTo(15_542.505, 6);
    expect(r.deduction).toBeCloseTo(7_771.2525, 6);
    const t = computeTax({ ...emptyTaxInputs('single'), selfEmployment: [{ profit: 110_000, wages: 0 }] }, rules());
    expect(t.selfEmploymentTax).toBeCloseTo(15_542.505, 6);
    // adjusted gross income 110,000 - 7,771.25 = 102,228.75
    expect(t.agi).toBeCloseTo(102_228.7475, 6);
    // in the year's total and the federal total, on top of the income tax
    expect(t.federalTotal).toBeCloseTo(t.ordinaryTax + t.capitalGainsTax + t.surtax + t.penalties + 15_542.505, 6);
    expect(t.total).toBeCloseTo(t.federalTotal + t.stateTax, 6);
  });

  it('wages use up the wage base and count toward the 0.9% threshold', () => {
    // single, wages 100,000, profit 250,000; net 230,875
    // 12.4% on min(230,875, 184,500 - 100,000 = 84,500) = 10,478
    // 2.9% on 230,875 = 6,695.375
    // 0.9% on 230,875 - (200,000 - 100,000) = 130,875 -> 1,177.875
    const r = selfEmploymentTax([{ profit: 250_000, wages: 100_000 }], 'single', se2026);
    expect(r.socialSecurity).toBeCloseTo(10_478, 6);
    expect(r.medicare).toBeCloseTo(6_695.375, 6);
    expect(r.additional).toBeCloseTo(1_177.875, 6);
    expect(r.tax).toBeCloseTo(18_351.25, 6);
    // half of the 15.3% part only: (10,478 + 6,695.375) / 2
    expect(r.deduction).toBeCloseTo(8_586.6875, 6);
  });

  it('the 0.9% threshold is the household return\'s, reduced by everyone\'s wages', () => {
    // married joint: one spouse wages 200,000, the other profit 100,000 (net 92,350): threshold 250,000 - 200,000 = 50,000
    const r = selfEmploymentTax([{ profit: 0, wages: 200_000 }, { profit: 100_000, wages: 0 }], 'marriedJoint', se2026);
    expect(r.additional).toBeCloseTo((92_350 - 50_000) * 0.009, 6);
    // the spouse's wages do not use up the self-employed person's wage base
    expect(r.socialSecurity).toBeCloseTo(92_350 * 0.124, 6);
  });

  it('wages and self-employment earnings pay the Additional Medicare Tax once, on their sum above the threshold', () => {
    // the shipped 2026 federal row, which carries the wage part (Decision 100) as well as the self-employment part
    const shipped = { ...rules(), federal: federal.years.find((y) => y.year === 2026)! };
    const total = (wages: number) => {
      const t = computeTax({ ...emptyTaxInputs('marriedJoint'), wages, selfEmployment: [{ profit: 0, wages }, { profit: 100_000, wages: 0 }] }, shipped);
      // the self-employment person's 15.3% part on all 92,350 (their own wages are zero); the rest of their tax is 0.9%
      const sePart = t.selfEmploymentTax - 92_350 * 0.153;
      return { wagePart: t.additionalMedicareTax, sePart, all: t.additionalMedicareTax + sePart };
    };
    // wages under the threshold: 180,000 + 92,350 = 272,350, 22,350 over 250,000 -> 201.15, all on the business side
    const under = total(180_000);
    expect(under.wagePart).toBe(0);
    expect(under.all).toBeCloseTo((180_000 + 92_350 - 250_000) * 0.009, 6);
    // wages over it: 50,000 x 0.9% on wages, all 92,350 x 0.9% on earnings, 1,281.15 in all
    const over = total(300_000);
    expect(over.wagePart).toBeCloseTo(450, 6);
    expect(over.sePart).toBeCloseTo(831.15, 6);
    expect(over.all).toBeCloseTo((300_000 + 92_350 - 250_000) * 0.009, 6);
  });

  it('no profit, no tax; profit with no table is refused', () => {
    expect(computeTax(emptyTaxInputs('single'), rules()).selfEmploymentTax).toBe(0);
    expect(computeTax({ ...emptyTaxInputs('single'), wages: 90_000 }, { ...rules(), selfEmployment: null }).selfEmploymentTax).toBe(0);
    expect(() => computeTax({ ...emptyTaxInputs('single'), selfEmployment: [{ profit: 10_000, wages: 0 }] }, { ...rules(), selfEmployment: null })).toThrow(TaxTableError);
  });

  it('after the last table year the wage base grows with general inflation; the 0.9% threshold does not', () => {
    const last = Math.max(...federal.years.filter((y) => y.selfEmploymentTax).map((y) => y.year));
    const later = selectSelfEmploymentRules(federal, last + 2, 3)!;
    const base = selectSelfEmploymentRules(federal, last, 3)!;
    expect(later.wageBase).toBeCloseTo(base.wageBase * 1.03 ** 2, 6);
    expect(later.additionalThreshold).toEqual(base.additionalThreshold);
  });
});
