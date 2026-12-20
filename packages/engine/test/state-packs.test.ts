// The shipped state packs with no broad income tax (Alaska, Florida, Nevada, New Hampshire, South Dakota, Tennessee,
// Texas, Wyoming): the fixture household resident there, and the household moving there from California, pays no
// state income tax in any year, while the federal bill is untouched. Washington (Decision 55) has its own checks below:
// a capital gains excise now and an income tax from 2028, so it is never offered as a no-income-tax move.
import { describe, expect, it } from 'vitest';
import { shippedPacks } from './fixtures/shipped.js';
import { runProjection, type Plan, usPlan } from '../src/index.js';
import { noIncomeTaxPacks } from '../src/levers/catalogue/housing/no-income-tax-probe.js';
import { fixtureHousehold } from './fixtures/household.js';

const packs = shippedPacks('2026-11-06');
const startYear = 2026;

export const NO_INCOME_TAX_STATES = ['ak', 'fl', 'nv', 'nh', 'sd', 'tn', 'tx', 'wy'] as const;

/**
 * The fixture household on the shipped packs, with healthcare held the same in every state so withdrawals, and so the
 * federal bill, do not move with it: the pre-65 segments become employer coverage with a typed premium (marketplace
 * premiums differ by state, Decision 57; state-healthcare.test.ts covers them), and the 65+ segments type a
 * supplemental premium because supplemental rates differ by state too (Decision 58).
 */
function shippedHousehold(): Plan {
  const plan = fixtureHousehold();
  for (const s of usPlan(plan).coverage.segments) {
    if (s.fromAge < 65) {
      s.coverage = 'employer';
      s.employerPremiumMonthly = 600;
      delete s.tier;
    } else {
      s.medigapPremiumOverrideMonthly = 200;
    }
  }
  return plan;
}

function residentOf(state: string): Plan {
  const plan = shippedHousehold();
  plan.household.homeLocationId = `us/${state}`;
  plan.household.taxResidence = `us-${state}`;
  return plan;
}

function movingTo(state: string, year: number): Plan {
  const plan = shippedHousehold();
  plan.household.relocations = [{ id: 'move', when: { year, month: 1 }, homeLocationId: `us/${state}`, taxResidence: `us-${state}` }];
  return plan;
}

describe('each state pack carries its Medicaid fact (Decision 92)', () => {
  it('six expanded to 138% and four have not, each with a source', () => {
    const expanded = ['ak', 'ca', 'nv', 'nh', 'sd', 'wa'];
    const not = ['fl', 'tn', 'tx', 'wy'];
    for (const st of [...expanded, ...not]) {
      const m = packs[`us/${st}`]!.healthcare!.medicaid!;
      expect(m, st).toBeDefined();
      expect(m.expanded, st).toBe(expanded.includes(st));
      expect(m.adultLimitFplPct, st).toBe(expanded.includes(st) ? 138 : undefined);
      expect(m.sourceUrl, st).toMatch(/^https:\/\/www\.medicaid\.gov\//);
    }
  });
});

describe('state packs with no income tax', () => {
  it('ship a region pack and a tax table for each state', () => {
    for (const st of NO_INCOME_TAX_STATES) {
      expect(packs[`us/${st}`]?.meta.taxJurisdiction).toBe(`us-${st}`);
      expect(packs[`us/${st}`]?.taxes?.jurisdiction).toBe(`us-${st}`);
    }
  });

  it.each(NO_INCOME_TAX_STATES)('a household resident in us/%s pays no state tax in any year and no penalty add-on', (st) => {
    const p = runProjection(residentOf(st), packs, { band: 'expected', startYear });
    expect(p.years.length).toBeGreaterThan(30);
    for (const y of p.years) {
      expect(y.taxes.jurisdiction).toBe(`us-${st}`);
      expect(y.taxes.stateTax).toBe(0);
      expect(y.taxes.total).toBeCloseTo(y.taxes.ordinaryTax + y.taxes.capitalGainsTax + y.taxes.surtax + y.taxes.additionalMedicareTax + y.taxes.payrollTax + y.taxes.penalties, 6);
    }
    expect(p.warnings.filter((w) => w.includes(`taxes.us-${st}`))).toEqual([]);
  });

  it.each(NO_INCOME_TAX_STATES)('moving from California to us/%s ends state tax from the year of the move', (st) => {
    const moveYear = 2031;
    const p = runProjection(movingTo(st, moveYear), packs, { band: 'expected', startYear });
    const before = p.years.filter((y) => y.year < moveYear);
    const after = p.years.filter((y) => y.year >= moveYear);
    expect(before.length).toBeGreaterThan(0);
    expect(after.length).toBeGreaterThan(0);
    for (const y of before) expect(y.taxes.jurisdiction).toBe('us-ca');
    expect(before.some((y) => y.taxes.stateTax > 0)).toBe(true);
    for (const y of after) {
      expect(y.taxes.jurisdiction).toBe(`us-${st}`);
      expect(y.taxes.stateTax).toBe(0);
    }
  });

  it('the federal bill is the same whichever no-tax state the household lives in', () => {
    const [first, ...rest] = NO_INCOME_TAX_STATES;
    const base = runProjection(residentOf(first), packs, { band: 'expected', startYear });
    for (const st of rest) {
      const p = runProjection(residentOf(st), packs, { band: 'expected', startYear });
      expect(p.years.length).toBe(base.years.length);
      for (let i = 0; i < p.years.length; i++) {
        expect(p.years[i]!.taxes.ordinaryTax).toBeCloseTo(base.years[i]!.taxes.ordinaryTax, 6);
        expect(p.years[i]!.taxes.capitalGainsTax).toBeCloseTo(base.years[i]!.taxes.capitalGainsTax, 6);
      }
    }
  });
});

describe('Washington (Decision 55)', () => {
  it('ships a region pack whose tables state the excise and the 2028 income tax', () => {
    const t = packs['us/wa']!.taxes!;
    expect(packs['us/wa']!.meta.taxJurisdiction).toBe('us-wa');
    expect(t.years.map((y) => y.year)).toEqual([2025, 2028]);
    for (const y of t.years) {
      expect(y.realEstateGainsExempt).toBe(true);
      expect(y.capitalGainsExcise?.brackets).toEqual([{ upTo: 1_000_000, rate: 7 }, { upTo: null, rate: 9.9 }]);
    }
  });

  it('the fixture household resident there pays no state tax: its gains stay under the deduction and its income under $1,000,000', () => {
    const p = runProjection(residentOf('wa'), packs, { band: 'expected', startYear });
    expect(p.years.length).toBeGreaterThan(30);
    for (const y of p.years) {
      expect(y.taxes.jurisdiction).toBe('us-wa');
      expect(y.taxes.stateTax).toBe(0);
    }
    expect(p.warnings.filter((w) => w.includes('taxes.us-wa'))).toEqual([]);
  });

  it('a large brokerage gain there is taxed by the excise in the year it is realised', () => {
    const plan = residentOf('wa');
    const brokerage = plan.accounts.find((a) => a.taxTreatment === 'taxable');
    expect(brokerage).toBeDefined();
    const base = runProjection(residentOf('wa'), packs, { band: 'expected', startYear });
    brokerage!.balance = 3_000_000;
    brokerage!.taxable!.costBasis = 300_000;
    plan.oneTime.push({ id: 'big', label: 'Boat', category: 'other', amount: 1_500_000, when: { year: 2027, month: 6 }, fromAccountId: brokerage!.id });
    const p = runProjection(plan, packs, { band: 'expected', startYear });
    const y2027 = p.years.find((y) => y.year === 2027)!;
    expect(base.years.find((y) => y.year === 2027)!.taxes.stateTax).toBe(0);
    expect(y2027.taxes.stateTax).toBeGreaterThan(0);
  });

  it('is never offered as a no-income-tax move; the eight states still are', () => {
    const ids = noIncomeTaxPacks(shippedHousehold(), { packs, startYear } as never).map((c) => c.packId).sort();
    expect(ids).not.toContain('us/wa');
    for (const st of NO_INCOME_TAX_STATES) expect(ids).toContain(`us/${st}`);
  });
});
