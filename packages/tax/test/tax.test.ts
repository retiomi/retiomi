// Criterion 13: federal income tax, capital gains, investment surtax, benefit taxation and state tax for a
// fixture year match a hand worksheet within $50. Criterion 13a runs a projection and stays in the engine's tests.

import { describe, expect, it } from 'vitest';
import { bracketTax, computeTax, emptyTaxInputs, selectTaxYear, taxOnAdditionalIncome, taxableBenefits, type TaxRules } from '../src/index.js';
import { FEDERAL_2026, STATE_CA_2026, fixturePacks } from '../../engine/test/fixtures/packs.js';

const packs = fixturePacks();
const si = packs['us']!.socialInsurance!;

function rules(year = 2026, state = true): TaxRules {
  return { year, federal: FEDERAL_2026, federalIndex: 1, state: state ? STATE_CA_2026 : null, stateIndex: 1, stateJurisdiction: state ? 'us-ca' : 'us', socialInsurance: si };
}

describe('taxes (criterion 13)', () => {
  it('married joint 2026 worksheet: ordinary, stacked gains, benefit taxation, state', () => {
    const inputs = { ...emptyTaxInputs('marriedJoint'), pensions: 80_000, taxDeferredWithdrawals: 50_000, interest: 5_000, ordinaryDividends: 2_000, qualifiedDividends: 20_000, longTermGains: 30_000, socialSecurity: 40_000 };
    const t = computeTax(inputs, rules());
    // Worksheet:
    // other income = 80,000 + 50,000 + 5,000 + 2,000 + 20,000 + 30,000 = 187,000; provisional = 187,000 + 20,000 = 207,000
    // taxable benefits = min(34,000, 0.85 x (207,000 - 44,000) + min(20,000, 0.5 x 12,000)) = 34,000
    expect(t.taxableBenefits).toBe(34_000);
    // AGI 221,000; deduction 30,000; taxable 191,000 of which 50,000 preference; ordinary taxable 141,000
    expect(t.agi).toBe(221_000);
    expect(t.taxableIncome).toBe(191_000);
    // ordinary: 24,000 x 10% + 72,000 x 12% + 45,000 x 22% = 2,400 + 8,640 + 9,900 = 20,940
    expect(t.ordinaryTax).toBeCloseTo(20_940, 6);
    // gains stacked 141,000 -> 191,000: all above the 96,000 zero band, below 600,000: 50,000 x 15% = 7,500
    expect(t.capitalGainsTax).toBeCloseTo(7_500, 6);
    // surtax: MAGI 221,000 under the 250,000 threshold
    expect(t.surtax).toBe(0);
    // state: 221,000 - 34,000 (benefits exempt) - 11,000 = 176,000
    // 200 + 600 + 1,200 + 1,800 + 2,400 + 36,000 x 9.3% = 9,548
    expect(t.stateTax).toBeCloseTo(9_548, 6);
    expect(Math.abs(t.total - 37_988)).toBeLessThan(50);
    expect(t.total).toBeCloseTo(37_988, 6);
    expect(t.effectiveRatePct).toBeCloseTo((37_988 / 227_000) * 100, 6);
    // marginal: one more dollar of ordinary income is taxed at 22% federal + 9.3% state
    expect(t.marginalRatePct).toBeCloseTo(31.3, 6);
  });

  it('seniors 2026 worksheet: additional deductions, bonus phase-out, surtax', () => {
    const inputs = { ...emptyTaxInputs('marriedJoint'), seniors: 2, pensions: 200_000, qualifiedDividends: 60_000, longTermGains: 40_000 };
    const t = computeTax(inputs, rules(2026, false));
    // AGI 300,000; deductions 30,000 + 2 x 1,600 + bonus (12,000 - 6% x 150,000 = 3,000) = 36,200
    expect(t.deductions).toBeCloseTo(36_200, 6);
    expect(t.taxableIncome).toBeCloseTo(263_800, 6);
    // ordinary taxable 163,800: 2,400 + 8,640 + 67,800 x 22% = 25,956
    expect(t.ordinaryTax).toBeCloseTo(25_956, 6);
    // gains 163,800 -> 263,800 at 15% = 15,000
    expect(t.capitalGainsTax).toBeCloseTo(15_000, 6);
    // surtax 3.8% x min(100,000, 300,000 - 250,000) = 1,900
    expect(t.surtax).toBeCloseTo(1_900, 6);
    expect(t.total).toBeCloseTo(42_856, 6);
    expect(t.stateTax).toBe(0);
  });

  it('early withdrawals carry the federal penalty plus the state add-on; a zero-rate state table levies nothing', () => {
    const t = computeTax({ ...emptyTaxInputs('single'), taxDeferredWithdrawals: 50_000, earlyWithdrawals: 50_000 }, rules());
    expect(t.penalties).toBeCloseTo(5_000 + 1_250, 6);
    const nv = computeTax({ ...emptyTaxInputs('single'), taxDeferredWithdrawals: 50_000 }, { ...rules(), state: packs['us/nv']!.taxes!.years[0]!, stateJurisdiction: 'us-nv' });
    expect(nv.stateTax).toBe(0);
  });

  it('benefit taxable share follows the two-base formula', () => {
    expect(taxableBenefits(30_000, 10_000, 'single', si.taxation)).toBe(0); // provisional 25,000
    expect(taxableBenefits(30_000, 15_000, 'single', si.taxation)).toBeCloseTo(2_500, 6); // 0.5 x (30,000 - 25,000)
    expect(taxableBenefits(30_000, 40_000, 'single', si.taxation)).toBeCloseTo(Math.min(25_500, 0.85 * (55_000 - 34_000) + 4_500), 6);
  });

  it('indexes brackets and deductions by general inflation after the last table year when the table says so', () => {
    const sel = selectTaxYear(packs['us']!.taxes!, 2036, 3);
    expect(sel.table.year).toBe(2026);
    expect(sel.index).toBeCloseTo(Math.pow(1.03, 10), 9);
    expect(bracketTax(24_000 * sel.index, FEDERAL_2026.brackets.marriedJoint, sel.index)).toBeCloseTo(2_400 * sel.index, 6);
    const unindexed = selectTaxYear({ ...packs['us']!.taxes!, indexBracketsAfterLastYear: false }, 2036, 3);
    expect(unindexed.index).toBe(1);
  });

  it('taxOnAdditionalIncome prices extra ordinary income with every knock-on effect', () => {
    const base = { ...emptyTaxInputs('marriedJoint'), pensions: 80_000, socialSecurity: 40_000 };
    const extra = taxOnAdditionalIncome(base, rules(), 10_000);
    const direct = computeTax({ ...base, taxDeferredWithdrawals: 10_000 }, rules()).total - computeTax(base, rules()).total;
    expect(extra).toBeCloseTo(direct, 9);
    expect(extra).toBeGreaterThan(1_200); // 12% federal plus state plus more benefits becoming taxable
  });
});
