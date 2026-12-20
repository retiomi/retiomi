// Criterion 13 on the shipped 2026 tables (#21, Decision 100): a working-age joint return in California with wages,
// conversions, short- and long-term gains, harvested losses, gains reaching the 20% band and both surtaxes. Every
// expected figure is worked by hand from the 2026 rows of packs/us/taxes.json and packs/us/ca/taxes.json; the
// worksheet is in the comments. Inputs are invented round numbers.

import { describe, expect, it } from 'vitest';
import type { TaxYear } from '@planner/packs';
import { computeTax, emptyTaxInputs, selectPayrollRules, type TaxInputs, type TaxRules } from '../src/index.js';
import { shippedPacks } from '../../engine/test/fixtures/shipped.js';

const packs = shippedPacks('2026-11-12');
const row = (jurisdiction: 'us' | 'us/ca'): TaxYear => {
  const r = packs[jurisdiction]!.taxes!.years.find((y) => y.year === 2026);
  if (!r) throw new Error(`${jurisdiction} has no 2026 tax row`);
  return r;
};
const FED = row('us');
const CA = row('us/ca');

function rules(state: boolean, federal: TaxYear = FED): TaxRules {
  return { year: 2026, federal, federalIndex: 1, state: state ? CA : null, stateIndex: 1, stateJurisdiction: state ? 'us-ca' : 'us', socialInsurance: packs['us']!.socialInsurance!, payroll: selectPayrollRules(packs['us']!.taxes!, 2026, 0) };
}
const joint = (over: Partial<TaxInputs>): TaxInputs => ({ ...emptyTaxInputs('marriedJoint'), ...over });

describe('working-age 2026 joint return on the shipped tables (criterion 13, #21)', () => {
  it('matches the hand worksheet line by line and in total within $50', () => {
    const t = computeTax(
      joint({ wages: 400_000, selfEmployment: [{ profit: 0, wages: 250_000 }, { profit: 0, wages: 150_000 }], conversions: 60_000, interest: 8_000, ordinaryDividends: 4_000, qualifiedDividends: 16_000, shortTermGains: 12_000, shortTermLosses: 20_000, longTermGains: 250_000, longTermLosses: 30_000 }),
      rules(true),
    );
    // Netting: short-term 12,000 - 20,000 = -8,000; long-term 250,000 - 30,000 = 220,000; the short-term loss offsets
    // the long-term gain: net long-term gain 212,000, nothing left over to deduct or carry.
    expect(t.capitalLossCarryover).toEqual({ shortTerm: 0, longTerm: 0 });
    // AGI = 400,000 + 60,000 + 8,000 + 4,000 + 16,000 + 212,000 = 700,000
    expect(t.agi).toBeCloseTo(700_000, 2);
    // Standard deduction (joint, 2026) 32,200; taxable 667,800, of which 16,000 + 212,000 = 228,000 lower-rate band,
    // ordinary taxable 439,800.
    expect(t.deductions).toBeCloseTo(32_200, 2);
    expect(t.taxableIncome).toBeCloseTo(667_800, 2);
    // Ordinary: 24,800 x 10% = 2,480; 76,000 x 12% = 9,120; 110,600 x 22% = 24,332; 192,150 x 24% = 46,116;
    // 36,250 x 32% = 11,600. Sum 93,648.
    expect(t.ordinaryTax).toBeCloseTo(93_648, 2);
    // Gains stacked 439,800 -> 667,800: 173,900 x 15% (to 613,700) = 26,085; 54,100 x 20% = 10,820. Sum 36,905.
    expect(t.capitalGainsTax).toBeCloseTo(36_905, 2);
    // Investment surtax: investment income 8,000 + 4,000 + 16,000 + 212,000 = 240,000; AGI over 250,000 = 450,000;
    // 3.8% x 240,000 = 9,120.
    expect(t.surtax).toBeCloseTo(9_120, 2);
    // Additional Medicare: 0.9% x (400,000 - 250,000) = 1,350.
    expect(t.additionalMedicareTax).toBeCloseTo(1_350, 2);
    // Payroll (Decision 101), per person: 6.2% x (184,500 + 150,000) = 20,739; 1.45% x 400,000 = 5,800. Sum 26,539.
    expect(t.payrollTax).toBeCloseTo(26_539, 2);
    // Federal: 93,648 + 36,905 + 9,120 + 1,350 + 26,539 = 167,562.
    expect(t.federalTotal).toBeCloseTo(167_562, 2);
    // California: 700,000 - 11,800 = 688,200 taxable, all ordinary (no gains brackets).
    // 22,912 x 1% = 229.12; 31,402 x 2% = 628.04; 31,408 x 4% = 1,256.32; 33,274 x 6% = 1,996.44;
    // 31,398 x 8% = 2,511.84; (688,200 - 150,394) = 537,806 x 9.3% = 50,015.958. Sum 56,637.718.
    expect(t.stateTax).toBeCloseTo(56_637.718, 2);
    // Total 167,562 + 56,637.718 = 224,199.718.
    expect(Math.abs(t.total - 224_199.72)).toBeLessThan(50);
    expect(t.total).toBeCloseTo(224_199.718, 2);
  });

  it('a net short-term gain against a long-term loss is ordinary income', () => {
    const t = computeTax(joint({ wages: 100_000, qualifiedDividends: 10_000, shortTermGains: 5_000, longTermLosses: 2_000 }), rules(false));
    // Net 5,000 - 2,000 = 3,000 short-term: ordinary. AGI 113,000; taxable 80,800; lower-rate band only the 10,000
    // of qualified dividends; ordinary taxable 70,800: 2,480 + 46,000 x 12% = 8,000.
    expect(t.agi).toBeCloseTo(113_000, 2);
    expect(t.ordinaryTax).toBeCloseTo(8_000, 2);
    // 70,800 -> 80,800 is inside the 0% band (to 98,900).
    expect(t.capitalGainsTax).toBeCloseTo(0, 2);
    expect(t.capitalLossCarryover).toEqual({ shortTerm: 0, longTerm: 0 });
  });

  it('a net loss takes $3,000 off ordinary income, short-term loss first, and carries the rest by kind', () => {
    // Short-term loss 10,000 against long-term gain 4,000: net loss 6,000; 3,000 deducted; short-term carry 3,000.
    // AGI 100,000 + 10,000 - 3,000 = 107,000; taxable 74,800; qualified dividends 10,000 stay in the lower-rate band,
    // ordinary taxable 64,800: 2,480 + 40,000 x 12% = 7,280.
    const a = computeTax(joint({ wages: 100_000, qualifiedDividends: 10_000, shortTermLosses: 10_000, longTermGains: 4_000 }), rules(false));
    expect(a.agi).toBeCloseTo(107_000, 2);
    expect(a.ordinaryTax).toBeCloseTo(7_280, 2);
    expect(a.capitalLossCarryover).toEqual({ shortTerm: 3_000, longTerm: 0 });
    // Short-term loss 2,000 and long-term loss 9,000: 3,000 deducted, 2,000 of it short-term first, 1,000 long-term;
    // carry short-term 0, long-term 8,000. Same AGI and ordinary tax as above.
    const b = computeTax(joint({ wages: 100_000, qualifiedDividends: 10_000, shortTermLosses: 2_000, longTermLosses: 9_000 }), rules(false));
    expect(b.agi).toBeCloseTo(107_000, 2);
    expect(b.ordinaryTax).toBeCloseTo(7_280, 2);
    expect(b.capitalLossCarryover).toEqual({ shortTerm: 0, longTerm: 8_000 });
    // Married filing separately, short-term loss 10,000: 1,500 deducted, 8,500 carried. AGI 108,500; deduction 16,100;
    // taxable 92,400; ordinary taxable 82,400: 1,240 + 38,000 x 12% + 32,000 x 22% = 12,840; qualified dividends
    // 82,400 -> 92,400, all above the 49,450 zero band: 10,000 x 15% = 1,500.
    const c = computeTax({ ...emptyTaxInputs('marriedSeparate'), wages: 100_000, qualifiedDividends: 10_000, shortTermLosses: 10_000 }, rules(false));
    expect(c.agi).toBeCloseTo(108_500, 2);
    expect(c.ordinaryTax).toBeCloseTo(12_840, 2);
    expect(c.capitalGainsTax).toBeCloseTo(1_500, 2);
    expect(c.capitalLossCarryover).toEqual({ shortTerm: 8_500, longTerm: 0 });
  });

  it('the deductible loss reduces investment income for the 3.8% surtax (net gain or loss line of the surtax form)', () => {
    // Single, pension 300,000, interest 20,000, short-term loss 10,000: AGI 317,000; over 200,000 by 117,000;
    // investment income 20,000 - 3,000 = 17,000; 3.8% x 17,000 = 646.
    const t = computeTax({ ...emptyTaxInputs('single'), pensions: 300_000, interest: 20_000, shortTermLosses: 10_000 }, rules(false));
    expect(t.agi).toBeCloseTo(317_000, 2);
    expect(t.surtax).toBeCloseTo(646, 2);
  });

  it('the Additional Medicare Tax reads gross wages over the filing status threshold', () => {
    expect(computeTax(joint({ wages: 240_000 }), rules(false)).additionalMedicareTax).toBe(0);
    // 0.9% x (300,000 - 250,000) = 450: pre-tax contributions do not lower the wages it reads.
    const withPreTax = computeTax(joint({ wages: 300_000, preTaxContributions: 20_000 }), rules(false));
    expect(withPreTax.additionalMedicareTax).toBeCloseTo(450, 2);
    // 0.9% x (260,000 - 200,000) = 540
    expect(computeTax({ ...emptyTaxInputs('single'), wages: 260_000 }, rules(false)).additionalMedicareTax).toBeCloseTo(540, 2);
    // A table row without the field charges nothing.
    const { additionalMedicareTax: _dropped, ...without } = FED;
    expect(computeTax(joint({ wages: 400_000 }), rules(false, without)).additionalMedicareTax).toBe(0);
  });
});
