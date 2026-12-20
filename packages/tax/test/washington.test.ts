// Washington (Decision 55): a capital gains excise on long-term gains other than real estate, with its own deduction
// indexed from the year the pack states it and fixed rate thresholds, and from 2028 a tax on income above a household
// deduction whose base leaves out real-estate gains and which credits the excise paid. Worksheets by hand.
import { describe, expect, it } from 'vitest';
import { computeTax, emptyTaxInputs, type TaxRules } from '../src/index.js';
import type { TaxYear } from '@planner/packs';
import { FEDERAL_2026, fixturePacks } from '../../engine/test/fixtures/packs.js';

const si = fixturePacks()['us']!.socialInsurance!;
const zero = [{ upTo: null, rate: 0 }];
const all = <T>(v: T) => ({ single: v, marriedJoint: v, marriedSeparate: v, headOfHousehold: v });
const excise = { standardDeduction: 278_000, deductionAsOfYear: 2025, deductionIndexed: true, brackets: [{ upTo: 1_000_000, rate: 7 }, { upTo: null, rate: 9.9 }], creditAgainstIncomeTax: true };
const source = { source: 'test', sourceUrl: 'https://example.org', licence: 'gov-open-data' as const };

const WA_2025: TaxYear = { year: 2025, brackets: all(zero), standardDeduction: all(0), socialSecurityBenefits: 'federal-formula', retirementIncome: 'ordinary', realEstateGainsExempt: true, capitalGainsExcise: excise, ...source };
const WA_2028: TaxYear = { ...WA_2025, year: 2028, brackets: all([{ upTo: null, rate: 9.9 }]), standardDeduction: all(1_000_000) };

function rules(state: TaxYear, stateExciseIndex = 1): TaxRules {
  return { year: state.year, federal: FEDERAL_2026, federalIndex: 1, state, stateIndex: 1, stateExciseIndex, stateJurisdiction: 'us-wa', socialInsurance: si, payroll: { socialSecurityRatePct: 0, medicareRatePct: 0, wageBase: 0 } };
}
const mj = (over: Partial<ReturnType<typeof emptyTaxInputs>>) => ({ ...emptyTaxInputs('marriedJoint'), ...over });

describe('Washington capital gains excise', () => {
  it('taxes long-term gains other than real estate above the deduction; wages and dividends are untouched', () => {
    // gains 500,000 of which 200,000 from selling a home: 300,000 - 278,000 = 22,000 x 7% = 1,540
    const t = computeTax(mj({ wages: 100_000, qualifiedDividends: 50_000, longTermGains: 500_000, realEstateGains: 200_000 }), rules(WA_2025));
    expect(t.stateTax).toBeCloseTo(1_540, 6);
    expect(computeTax(mj({ wages: 400_000, qualifiedDividends: 90_000, longTermGains: 270_000 }), rules(WA_2025)).stateTax).toBe(0);
  });

  it('adds 2.9% on Washington gains above $1,000,000 after the deduction, a threshold not indexed', () => {
    // 2,000,000 - 278,000 = 1,722,000: 1,000,000 x 7% + 722,000 x 9.9% = 70,000 + 71,478 = 141,478
    expect(computeTax(mj({ longTermGains: 2_000_000 }), rules(WA_2025)).stateTax).toBeCloseTo(141_478, 6);
    // indexing moves the deduction only: 278,000 x 1.03 = 286,340; 2,000,000 - 286,340 = 1,713,660 -> 70,000 + 713,660 x 9.9%
    expect(computeTax(mj({ longTermGains: 2_000_000 }), rules(WA_2025, 1.03)).stateTax).toBeCloseTo(70_000 + 713_660 * 0.099, 6);
    // and the deduction alone: 300,000 - 286,340 = 13,660 x 7% = 956.20
    expect(computeTax(mj({ longTermGains: 300_000 }), rules(WA_2025, 1.03)).stateTax).toBeCloseTo(956.2, 6);
  });

  it('a gains loss year owes nothing', () => {
    expect(computeTax(mj({ longTermGains: -50_000 }), rules(WA_2025)).stateTax).toBe(0);
  });
});

describe('Washington income tax from 2028', () => {
  it('taxes income above the household deduction at 9.9%', () => {
    // AGI 1,500,000 - 1,000,000 = 500,000 x 9.9% = 49,500
    expect(computeTax(mj({ wages: 1_500_000 }), rules(WA_2028)).stateTax).toBeCloseTo(49_500, 6);
    expect(computeTax(mj({ wages: 900_000, qualifiedDividends: 90_000 }), rules(WA_2028)).stateTax).toBe(0);
  });

  it('leaves real-estate gains out of the base', () => {
    // AGI 1,700,000 less 500,000 home-sale gain = 1,200,000: 200,000 x 9.9% = 19,800; the excise exempts the home too
    expect(computeTax(mj({ wages: 1_200_000, longTermGains: 500_000, realEstateGains: 500_000 }), rules(WA_2028)).stateTax).toBeCloseTo(19_800, 6);
  });

  it('credits the excise against the income tax, so the household pays the larger of the two', () => {
    // income tax: 2,300,000 - 1,000,000 = 1,300,000 x 9.9% = 128,700; excise 141,478; credit 128,700
    expect(computeTax(mj({ wages: 300_000, longTermGains: 2_000_000 }), rules(WA_2028)).stateTax).toBeCloseTo(141_478, 6);
    // income tax 1,800,000 x 9.9% = 178,200 against excise (500,000 - 278,000) x 7% = 15,540: pays 178,200
    expect(computeTax(mj({ wages: 2_300_000, longTermGains: 500_000 }), rules(WA_2028)).stateTax).toBeCloseTo(178_200, 6);
  });
});
