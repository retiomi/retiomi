// Decision 92 (criterion 56): the marketplace income test, completed. Tax-exempt interest is cash outside taxable
// income that the income tests still count; the credit reads the guideline published the year before; under 100% of
// it there is no credit, and in a state that expanded Medicaid the year is priced as Medicaid; a year whose trials
// land on both sides of a line is committed with no credit and marked.

import { describe, expect, it } from 'vitest';
import type { MedicaidFact, Pack } from '@planner/packs';
import { computeTax, emptyTaxInputs, runProjection, type Plan, type Projection, type TaxRules, usPlan } from '../src/index.js';
import { creditGuideline, incomeBand } from '../src/modules/us/healthcare.js';
import { fixtureHousehold, lowIncomeCouple } from './fixtures/household.js';
import { FEDERAL_2026, fixturePacks } from './fixtures/packs.js';

const opts = { band: 'expected' as const, startYear: 2026 };
const YEAR = 2027;

const fact = (expanded: boolean): MedicaidFact => ({ expanded, ...(expanded ? { adultLimitFplPct: 138 } : {}), source: 'fixture', sourceUrl: 'https://example.org/medicaid', asOf: '2026-11-15', licence: 'gov-open-data' });

/** The fixture packs with the state's Medicaid fact set: expanded (the California case), not (the Florida case), or absent. */
function packsWith(medicaid: 'expanded' | 'not-expanded' | 'absent'): Record<string, Pack> {
  const packs = fixturePacks();
  const ca = packs['us/ca'] as Pack;
  if (medicaid !== 'absent') packs['us/ca'] = { ...ca, healthcare: { ...ca.healthcare!, medicaid: fact(medicaid === 'expanded') } };
  return packs;
}

/** A retired couple on marketplace cover whose only tested income is a pension: they live on tax-free savings. */
function pensionCouple(pensionPerYear: number): Plan {
  const b = lowIncomeCouple();
  return {
    ...b,
    accounts: [
      { id: 'roth-1', label: 'roth-1', ownerId: 'person-1', taxTreatment: 'taxFree', balance: 3_000_000, returnKey: 'equity', contributions: [] },
      { id: 'cash', label: 'cash', ownerId: 'joint', taxTreatment: 'cash', balance: 1_000, returnKey: 'cash', contributions: [] },
    ],
    income: pensionPerYear > 0 ? [{ id: 'pension', label: 'pension', ownerId: 'person-1', kind: 'pension', amountPerYear: pensionPerYear, from: { year: 2026, month: 1 }, to: null, colaCategory: 'none', taxable: true }] : [],
  };
}

const rowsOf = (p: Projection, year: number) => p.healthcare.filter((h) => h.year === year && h.coverage === 'marketplace');
const sum = (p: Projection, year: number, key: 'credit' | 'netPremium' | 'grossPremium' | 'outOfPocket') => rowsOf(p, year).reduce((s, h) => s + h[key], 0);
const warningsFor = (p: Projection, year: number, pattern: RegExp) => p.warnings.filter((w) => w.includes(String(year)) && pattern.test(w));

describe('tax-exempt interest (Decision 92)', () => {
  it('leaves the cash received unchanged, leaves taxable income, and stays in the income the credit is tested on', () => {
    // a $1,000,000 account yielding 3%, with and without a 40% tax-exempt share
    const base = fixtureHousehold();
    const plan: Plan = { ...base, accounts: base.accounts.map((a) => (a.taxTreatment === 'taxable' ? { ...a, balance: 1_000_000, taxable: { costBasis: 1_000_000, turnoverPct: 0, dividendYieldPct: 3, qualifiedSharePct: 0 } } : a)) };
    const withShare: Plan = { ...plan, accounts: plan.accounts.map((a) => (a.taxable ? { ...a, taxable: { ...a.taxable, taxExemptSharePct: 40 } } : a)) };
    const a = runProjection(plan, fixturePacks(), opts).years[0]!;
    const b = runProjection(withShare, fixturePacks(), opts).years[0]!;
    const distributedA = a.taxes.recognised.dividends + a.taxExemptInterest;
    const distributedB = b.taxes.recognised.dividends + b.taxExemptInterest;
    expect(a.taxExemptInterest).toBe(0);
    expect(distributedA).toBeGreaterThan(29_000);
    expect(distributedB).toBeCloseTo(distributedA, 0);
    expect(b.taxExemptInterest).toBeCloseTo(0.4 * distributedB, 6);
    expect(a.taxes.taxableIncome - b.taxes.taxableIncome).toBeCloseTo(b.taxExemptInterest, 0);
    expect(b.magi).toBeCloseTo(a.magi, 0);
  });

  it('counts toward the surcharge income and the taxed share of benefits, by hand', () => {
    const rules: TaxRules = { year: 2026, federal: FEDERAL_2026, federalIndex: 1, state: null, stateIndex: 1, stateJurisdiction: 'us', socialInsurance: fixturePacks()['us']!.socialInsurance! };
    const base = { ...emptyTaxInputs('marriedJoint'), socialSecurity: 40_000, pensions: 20_000 };
    // the same $30,000 distribution: all ordinary, or $12,000 of it tax-exempt
    const ordinary = computeTax({ ...base, ordinaryDividends: 30_000 }, rules);
    const exempt = computeTax({ ...base, ordinaryDividends: 18_000, taxExemptInterest: 12_000 }, rules);
    // provisional income = 50,000 + 20,000 = 70,000 either way: 0.85 x (70,000 - 44,000) + 6,000 = 28,100 taxed
    expect(ordinary.taxableBenefits).toBeCloseTo(28_100, 6);
    expect(exempt.taxableBenefits).toBeCloseTo(28_100, 6);
    expect(ordinary.agi - exempt.agi).toBeCloseTo(12_000, 6);
    expect(ordinary.taxableIncome - exempt.taxableIncome).toBeCloseTo(12_000, 6);
    expect(exempt.magiMarketplace).toBeCloseTo(ordinary.magiMarketplace, 6);
    expect(exempt.magiMedicare).toBeCloseTo(ordinary.magiMedicare, 6);
    // left out of the formula it would tax less of the benefit: 0.85 x (58,000 - 44,000) + 6,000 = 17,900
    expect(computeTax({ ...base, ordinaryDividends: 18_000 }, rules).taxableBenefits).toBeCloseTo(17_900, 6);
  });

  it('refuses a share outside 0 to 100, naming the path', () => {
    const plan = lowIncomeCouple();
    const bad: Plan = { ...plan, accounts: plan.accounts.map((a) => (a.taxable ? { ...a, taxable: { ...a.taxable, taxExemptSharePct: 140 } } : a)) };
    expect(() => runProjection(bad, fixturePacks(), opts)).toThrow(/accounts\.brokerage\.taxable\.taxExemptSharePct/);
  });
});

describe('the guideline year (Decision 92)', () => {
  const subsidy = (rows: { year: number; base: number; perAdditionalPerson: number }[]) => ({ fpl: { rows, source: 's', sourceUrl: 'https://example.org', licence: 'gov-open-data' as const }, laws: [] });
  const factorTo = (to: number) => (from: number) => Math.pow(1.03, to - from);

  it('reads the row of the year before the coverage year, raised by inflation only when the row is older', () => {
    const s = subsidy([{ year: 2025, base: 15_650, perAdditionalPerson: 5_500 }, { year: 2026, base: 15_960, perAdditionalPerson: 5_680 }]);
    expect(creditGuideline(s, 2026, 2, factorTo).amount).toBeCloseTo(21_150, 6);
    expect(creditGuideline(s, 2027, 2, factorTo).amount).toBeCloseTo(21_640, 6);
    expect(creditGuideline(s, 2028, 2, factorTo).amount).toBeCloseTo(21_640 * 1.03, 6);
  });

  it('a coverage year earlier than every row uses the earliest row as it stands, with one warning', () => {
    const s = subsidy([{ year: 2026, base: 15_650, perAdditionalPerson: 5_500 }]);
    expect(creditGuideline(s, 2026, 2, factorTo)).toEqual({ amount: 21_150, rowYear: 2026, early: true });
    const packs = fixturePacks();
    const us = packs['us'] as Pack;
    packs['us'] = { ...us, healthcare: { ...us.healthcare!, subsidy: { ...us.healthcare!.subsidy!, fpl: { ...us.healthcare!.subsidy!.fpl, rows: [{ year: 2026, base: 15_650, perAdditionalPerson: 5_500 }] } } } };
    const p = runProjection(lowIncomeCouple(), packs, opts);
    expect(p.warnings.filter((w) => /no poverty guideline is published before 2026/.test(w))).toHaveLength(1);
    expect(p.warnings.filter((w) => /no poverty guideline is published before 2027/.test(w))).toHaveLength(0);
  });
});

describe('the low-income floor (Decision 92)', () => {
  it('income of zero or less is under both lines', () => {
    expect(incomeBand(0, 21_150, null, null)).toBe('underFloor');
    expect(incomeBand(-500, 21_150, null, null)).toBe('underFloor');
    expect(incomeBand(0, 21_150, 29_000, null)).toBe('medicaid');
    expect(incomeBand(21_150, 21_150, null, 84_600)).toBe('credit');
    expect(incomeBand(84_601, 21_150, null, 84_600)).toBe('overCliff');
  });

  it('a state that has not expanded: under 100% there is no credit and the full premium is paid, with one warning naming the year', () => {
    const p = runProjection(pensionCouple(15_000), packsWith('not-expanded'), opts);
    expect(p.years.find((y) => y.year === YEAR)!.magi).toBeLessThan(rowsOf(p, YEAR)[0]!.cliff!.floorIncome!);
    expect(sum(p, YEAR, 'credit')).toBe(0);
    expect(sum(p, YEAR, 'netPremium')).toBeCloseTo(sum(p, YEAR, 'grossPremium'), 6);
    expect(sum(p, YEAR, 'grossPremium')).toBeGreaterThan(20_000);
    expect(rowsOf(p, YEAR).every((h) => h.medicaid === undefined)).toBe(true);
    const w = warningsFor(p, YEAR, /under the line where the premium credit starts/);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/has not expanded Medicaid/);
  });

  it('a state that expanded: under its line the year is priced as Medicaid, the rows say so, with one warning', () => {
    const p = runProjection(pensionCouple(15_000), packsWith('expanded'), opts);
    expect(rowsOf(p, YEAR).length).toBe(2);
    expect(sum(p, YEAR, 'netPremium')).toBe(0);
    expect(sum(p, YEAR, 'credit')).toBe(0);
    expect(sum(p, YEAR, 'outOfPocket')).toBe(0);
    expect(rowsOf(p, YEAR).every((h) => h.medicaid === true)).toBe(true);
    expect(warningsFor(p, YEAR, /priced as on Medicaid/)).toHaveLength(1);
  });

  it('over both lines both states are priced on the credit as before', () => {
    // $32,000: over 138% of the 2027 guideline for two (about $30,960 on the fixture rows)
    for (const kind of ['expanded', 'not-expanded'] as const) {
      const p = runProjection(pensionCouple(32_000), packsWith(kind), opts);
      expect(sum(p, YEAR, 'credit')).toBeGreaterThan(10_000);
      expect(rowsOf(p, YEAR).every((h) => h.medicaid === undefined && h.unsettled === undefined)).toBe(true);
      expect(warningsFor(p, YEAR, /premium credit starts|Medicaid/)).toHaveLength(0);
    }
    const a = runProjection(pensionCouple(32_000), packsWith('expanded'), opts);
    const b = runProjection(pensionCouple(32_000), packsWith('not-expanded'), opts);
    expect(sum(a, YEAR, 'credit')).toBeCloseTo(sum(b, YEAR, 'credit'), 6);
  });

  it('a location with no Medicaid fact is treated as not expanded and the warning says the fact is missing', () => {
    const p = runProjection(pensionCouple(15_000), packsWith('absent'), opts);
    expect(sum(p, YEAR, 'credit')).toBe(0);
    expect(sum(p, YEAR, 'netPremium')).toBeGreaterThan(20_000);
    const w = warningsFor(p, YEAR, /premium credit starts/);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/missing/);
  });

  it('no income at all is under the floor in one state and Medicaid in the other', () => {
    const fl = runProjection(pensionCouple(0), packsWith('not-expanded'), opts);
    const ca = runProjection(pensionCouple(0), packsWith('expanded'), opts);
    expect(sum(fl, YEAR, 'credit')).toBe(0);
    expect(sum(fl, YEAR, 'netPremium')).toBeGreaterThan(20_000);
    expect(rowsOf(ca, YEAR).every((h) => h.medicaid === true)).toBe(true);
  });
});

describe('a year that does not settle (Decision 92)', () => {
  /** Living on tax-deferred savings: with the credit the draw is under the floor, without it the premium takes it over. */
  function gapCouple(): Plan {
    const b = lowIncomeCouple();
    return {
      ...b,
      accounts: [
        { id: 'ira-1', label: 'ira-1', ownerId: 'person-1', taxTreatment: 'taxDeferred', balance: 2_000_000, returnKey: 'equity', contributions: [] },
        { id: 'cash', label: 'cash', ownerId: 'joint', taxTreatment: 'cash', balance: 1_000, returnKey: 'cash', contributions: [] },
      ],
      income: [],
      budget: b.budget.map((l) => ({ ...l, amount: 1_000 })),
    };
  }

  it('is committed at the full premium with no credit, marked unsettled, with a warning naming the year and the line', () => {
    const p = runProjection(gapCouple(), packsWith('not-expanded'), opts);
    const unsettledYears = [...new Set(p.healthcare.filter((h) => h.unsettled).map((h) => h.year))];
    expect(unsettledYears.length).toBeGreaterThan(0);
    for (const year of unsettledYears) {
      expect(sum(p, year, 'credit')).toBe(0);
      expect(sum(p, year, 'netPremium')).toBeCloseTo(sum(p, year, 'grossPremium'), 6);
      const w = warningsFor(p, year, /did not settle/);
      expect(w).toHaveLength(1);
      expect(w[0]).toMatch(/the line where the premium credit starts/);
      // the floor warning belongs to a cover the year was not committed at as settled
      expect(rowsOf(p, year).every((h) => h.unsettled === true)).toBe(true);
    }
  });

  it('no year is committed with a credit, or as Medicaid, at an income that does not earn it', () => {
    for (const kind of ['expanded', 'not-expanded'] as const) {
      const p = runProjection(gapCouple(), packsWith(kind), opts);
      for (const h of p.healthcare.filter((x) => x.cliff)) {
        const magi = p.years.find((y) => y.year === h.year)!.magi;
        if (h.credit > 0) expect(magi, `${kind} ${h.year}`).toBeGreaterThanOrEqual(h.cliff!.floorIncome!);
        if (h.medicaid) expect(magi, `${kind} ${h.year}`).toBeLessThan(h.cliff!.floorIncome!);
      }
    }
  });

  it('a cover is committed only after a trial of that cover landed in its own band: income just under the floor earns no credit', () => {
    // the income the last trial's cover earned is a credit, but run on that credit the year's income slips under the floor
    const p = lowIncomeCouple();
    p.income = [];
    p.accounts = p.accounts.filter((a) => ['ira-1', 'cash'].includes(a.id)).map((a) => ({ ...a, balance: a.id === 'cash' ? 1_000 : 3_000_000 }));
    usPlan(p).accountRules = [{ accountId: 'ira-1', penaltyExempt: true }, { accountId: 'cash', penaltyExempt: true }];
    p.budget[0]!.amount = 1474;
    usPlan(p).coverage.assumeEnhancedCreditsExtended = false;
    const out = runProjection(p, fixturePacks(), opts);
    let marketplaceRows = 0;
    for (const h of out.healthcare.filter((x) => x.cliff)) {
      marketplaceRows++;
      const magi = out.years.find((y) => y.year === h.year)!.magi;
      if (h.credit > 0) expect(magi, `${h.year}`).toBeGreaterThanOrEqual(h.cliff!.floorIncome!);
    }
    expect(marketplaceRows).toBeGreaterThan(0);
  });

  it('a coverage year earlier than every guideline row does not crash in a state that expanded Medicaid', () => {
    const ps = packsWith('expanded');
    const us = ps['us'] as Pack;
    ps['us'] = { ...us, healthcare: { ...us.healthcare!, subsidy: { ...us.healthcare!.subsidy!, fpl: { ...us.healthcare!.subsidy!.fpl, rows: [{ year: 2028, base: 15_650, perAdditionalPerson: 5_500 }] } } } };
    const out = runProjection(lowIncomeCouple(), ps, opts);
    expect(out.warnings.some((w) => /no poverty guideline is published before 2026/.test(w))).toBe(true);
    // the Medicaid line for 2026 is 138% of the earliest row as it stands
    const h = out.healthcare.find((x) => x.year === 2026 && x.cliff)!;
    expect(h.cliff!.floorIncome).toBeCloseTo(1.38 * (15_650 + 5_500), 6);
  });

  it('a year no candidate cover settles is committed with no credit: taxable savings whose tested income falls as cover gets dearer', () => {
    // paying the premium shrinks the balance that earns the tested interest, so the dearer candidate is the one with the credit
    const p = lowIncomeCouple();
    p.income = [];
    p.accounts = p.accounts.filter((a) => ['brokerage', 'cash'].includes(a.id));
    p.accounts[0]!.balance = 981_100;
    p.accounts[0]!.taxable = { costBasis: 2_000_000, turnoverPct: 0, dividendYieldPct: 3, qualifiedSharePct: 0, taxExemptSharePct: 100 };
    p.accounts[1]!.balance = 1_000;
    usPlan(p).coverage.assumeEnhancedCreditsExtended = false;
    const out = runProjection(p, packsWith('expanded'), opts);
    const h = out.healthcare.find((x) => x.year === 2026 && x.cliff)!;
    expect(h.unsettled).toBe(true);
    expect(h.credit).toBe(0);
    expect(h.medicaid).toBeUndefined();
    for (const r of out.healthcare.filter((x) => x.cliff)) {
      const magi = out.years.find((y) => y.year === r.year)!.magi;
      if (r.credit > 0) expect(magi, `${r.year}`).toBeGreaterThanOrEqual(r.cliff!.floorIncome!);
      if (r.medicaid) expect(magi, `${r.year}`).toBeLessThan(r.cliff!.floorIncome!);
    }
  });

  it('a marketplace row reports the income the committed year ended with', () => {
    for (const plan of [gapCouple(), pensionCouple(32_000)]) {
      const out = runProjection(plan, packsWith('not-expanded'), opts);
      const rows = out.healthcare.filter((x) => x.cliff);
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) {
        const magi = out.years.find((y) => y.year === r.year)!.magi;
        expect(r.cliff!.projectedIncome, `${r.year}`).toBe(magi);
        expect(r.cliff!.distance, `${r.year}`).toBe(r.cliff!.thresholdIncome - magi);
      }
    }
  });
});
