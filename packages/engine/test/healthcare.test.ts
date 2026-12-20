// Criteria 6 (premium to the dollar, with and without credit), 6a (income coupling across the cliff), 6b (cliff
// report), 7 (65+ premiums with the two-year lookback and the single-filer switch after a death).

import { describe, expect, it } from 'vitest';
import { createResolver, type HealthcareFile } from '@planner/packs';
import { marketplaceYear, medicareYear, runProjection, type Plan, usPlan } from '../src/index.js';
import { findRatingArea } from '../src/modules/us/healthcare.js';
import { fixtureHousehold, lowIncomeCouple } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

const packs = fixturePacks();
const resolver = createResolver(packs);
const marketplace = resolver.require<NonNullable<HealthcareFile['marketplace']>>('us/ca/fremont', 'healthcare.marketplace');
const subsidy = resolver.require<Required<NonNullable<HealthcareFile['subsidy']>>>('us/ca/fremont', 'healthcare.subsidy');
const medicare = resolver.require<NonNullable<HealthcareFile['medicare']>>('us/ca/fremont', 'healthcare.medicare');
const one = () => 1;

// Hand worksheet (fixtures/packs.ts): age factors 56 -> 2.628, 54 -> 2.535; benchmark silver base 420.
const AGE56 = 2.628;
const AGE54 = 2.535;
const BENCHMARK = 420 * AGE56 + 420 * AGE54; // 2168.46 per month
const FPL2 = 15_650 + 5_500; // 21,150 for two people

function mp(magi: number | null, extra: Partial<Parameters<typeof marketplaceYear>[0]> = {}) {
  return marketplaceYear({
    year: 2026,
    marketplace: marketplace.value,
    subsidy: subsidy.value,
    ratingAreaId: 'us-ca-8',
    persons: [
      { personId: 'person-1', ratingAge: 56, tobacco: false },
      { personId: 'person-2', ratingAge: 54, tobacco: false },
    ],
    tier: 'silver',
    householdSize: 2,
    magi,
    assumeEnhancedCreditsExtended: false,
    healthcareFactor: one,
    generalFactor: one,
    generalFactorTo: () => one,
    medicaid: null,
    marketplaceBasis: marketplace.basis,
    subsidyBasis: subsidy.basis,
    guidelineBasis: subsidy.basis,
    ...extra,
  });
}

describe('marketplace premium calculator (criterion 6)', () => {
  it('without a credit the net premium is the gross age-curve premium, to the dollar', () => {
    const r = mp(300_000);
    expect(r.grossMonthly).toBeCloseTo(2168.46, 2);
    expect(r.benchmarkMonthly).toBeCloseTo(BENCHMARK, 6);
    expect(r.creditMonthly).toBe(0);
    expect(r.netMonthly).toBeCloseTo(2168.46, 2);
    expect(r.planId).toBe('fx-silver-2');
    expect(r.cliff.thresholdIncome).toBeCloseTo(4 * FPL2, 6);
    expect(r.cliff.distance).toBeCloseTo(4 * FPL2 - 300_000, 6);
  });

  it('with a credit: contribution = applicable percentage x income, credit = benchmark - contribution', () => {
    // 60,000 / 21,150 = 283.688% FPL -> row 250-300 (8.5 -> 9.5): 8.5 + 0.67376 = 9.17376%
    const pct = 8.5 + ((60_000 / FPL2) * 100 - 250) / 50;
    const contributionMonthly = (pct / 100) * 60_000 / 12; // 458.69
    const r = mp(60_000);
    expect(r.creditMonthly).toBeCloseTo(BENCHMARK - contributionMonthly, 2);
    expect(r.netMonthly).toBeCloseTo(contributionMonthly, 2);
    expect(Math.round(r.netMonthly)).toBe(459);
    expect(Math.round(r.creditMonthly)).toBe(1710);
  });

  it('tobacco factor and a named plan change the gross; the credit still follows the benchmark', () => {
    const t = mp(60_000, { persons: [{ personId: 'person-1', ratingAge: 56, tobacco: true }, { personId: 'person-2', ratingAge: 54, tobacco: false }] });
    expect(t.grossMonthly).toBeCloseTo(420 * AGE56 * 1.2 + 420 * AGE54, 6);
    const gold = mp(60_000, { planId: 'fx-gold-1', tier: undefined });
    expect(gold.grossMonthly).toBeCloseTo(520 * (AGE56 + AGE54), 6);
    const silverCredit = mp(60_000).creditMonthly;
    expect(gold.creditMonthly).toBeCloseTo(silverCredit, 6);
    expect(gold.netMonthly).toBeCloseTo(520 * (AGE56 + AGE54) - silverCredit, 6);
    const bronze = mp(60_000, { tier: 'bronze' });
    expect(bronze.planId).toBe('fx-bronze-1');
  });

  it('above the cliff the credit is zero; below the lowest row it is zero; Decision 18 extends the enhanced law', () => {
    expect(mp(4 * FPL2 + 1).creditMonthly).toBe(0);
    expect(mp(4 * FPL2 - 1).creditMonthly).toBeGreaterThan(0);
    expect(mp(FPL2 * 0.9).creditMonthly).toBe(0);
    const enhanced = mp(60_000, { assumeEnhancedCreditsExtended: true });
    expect(enhanced.law.label).toContain('Enhanced');
    const pct = 4 + (((60_000 / FPL2) * 100 - 250) / 50) * 2; // row 250-300: 4 -> 6
    expect(enhanced.netMonthly).toBeCloseTo((pct / 100) * 60_000 / 12, 2);
    const highEnhanced = mp(300_000, { assumeEnhancedCreditsExtended: true });
    expect(highEnhanced.creditMonthly).toBeCloseTo(BENCHMARK - (8.5 / 100) * 300_000 / 12, 2);
    // no cliff: the threshold is where the contribution meets the benchmark, i.e. 8.5% x income = 12 x benchmark
    expect(highEnhanced.cliff.thresholdIncome).toBeCloseTo((BENCHMARK * 12) / 0.085, 0);
  });

  it('the projection carries the same figure into the ledger (fixture household 2026, above the cliff)', () => {
    const p = runProjection(fixtureHousehold(), packs, { band: 'expected', startYear: 2026 });
    const rows = p.healthcare.filter((h) => h.year === 2026);
    expect(rows.map((r) => r.coverage)).toEqual(['marketplace', 'marketplace']);
    expect(rows[0]!.netPremium / 12).toBeCloseTo(420 * AGE56, 2);
    expect(rows[1]!.netPremium / 12).toBeCloseTo(420 * AGE54, 2);
    expect(rows[0]!.credit).toBe(0);
    expect(rows[0]!.cliff!.thresholdIncome).toBeCloseTo(4 * FPL2, 6);
    // out-of-pocket: good band 1,200 x healthcareOop index 1.2 (city), under the plan's individual maximum
    expect(rows[0]!.outOfPocket).toBeCloseTo(1_200 * 1.2, 6);
    expect(rows[0]!.basis.some((b) => b.path.includes('fx-silver-2'))).toBe(true);
  });

  it('fails loudly when the location declares no county or the county is in no rating area', () => {
    const plan = fixtureHousehold();
    usPlan(plan).coverage.segments = usPlan(plan).coverage.segments.map((s) => (s.coverage === 'marketplace' ? { ...s, locationId: 'us/ca' } : s));
    expect(() => runProjection(plan, packs, { band: 'expected', startYear: 2026 })).toThrow(/names no county and the pack has no statewide area/);
    const broken = fixturePacks();
    broken['us/ca/fremont']!.meta.county = 'nowhere county';
    expect(() => runProjection(fixtureHousehold(), broken, { band: 'expected', startYear: 2026 })).toThrow(/no rating area lists county "nowhere county"/);
  });

  it('a statewide area prices a location with no county, and a county no other area lists (Decision 57)', () => {
    const mp = fixturePacks()['us/ca']!.healthcare!.marketplace!;
    const withState = { ...mp, ratingAreas: [...mp.ratingAreas, { id: 'us-ca-state', name: 'California statewide average', counties: [], statewide: true as const }] };
    expect(findRatingArea(withState, undefined).id).toBe('us-ca-state');
    expect(findRatingArea(withState, 'nowhere county').id).toBe('us-ca-state');
    expect(findRatingArea(withState, mp.ratingAreas[0]!.counties[0]!).id).toBe(mp.ratingAreas[0]!.id);
    // an area with no counties that is not statewide never matches
    expect(() => findRatingArea({ ...mp, ratingAreas: [{ id: 'x', name: 'x', counties: [] }] }, undefined)).toThrow(/no statewide area/);
  });
});

describe('income coupling (criterion 6a) and cliff report (criterion 6b)', () => {
  function premiumsByYear(p: ReturnType<typeof runProjection>): Map<number, number> {
    const out = new Map<number, number>();
    for (const h of p.healthcare) out.set(h.year, (out.get(h.year) ?? 0) + h.netPremium);
    return out;
  }

  it('a withdrawal that lifts one year across the threshold changes that year only; from a tax-free account the credit is restored', () => {
    const a = runProjection(lowIncomeCouple(), packs, { band: 'expected', startYear: 2026 });
    const planB: Plan = { ...lowIncomeCouple(), oneTime: [{ id: 'roof', label: 'roof', amount: 400_000, when: { year: 2031, month: 6 }, category: 'other', fromAccountId: 'ira-1' }] };
    const planC: Plan = { ...lowIncomeCouple(), oneTime: [{ id: 'roof', label: 'roof', amount: 400_000, when: { year: 2031, month: 6 }, category: 'other', fromAccountId: 'roth-1' }] };
    const b = runProjection(planB, packs, { band: 'expected', startYear: 2026 });
    const c = runProjection(planC, packs, { band: 'expected', startYear: 2026 });
    const pa = premiumsByYear(a);
    const pb = premiumsByYear(b);
    const pc = premiumsByYear(c);
    expect(a.years.find((y) => y.year === 2031)!.magi).toBeLessThan(a.healthcare.find((h) => h.year === 2031)!.cliff!.thresholdIncome);
    expect(b.years.find((y) => y.year === 2031)!.magi).toBeGreaterThan(a.years.find((y) => y.year === 2031)!.magi + 390_000);
    expect(pb.get(2031)!).toBeGreaterThan(pa.get(2031)! + 10_000);
    // Every other pre-65 (marketplace) year is unchanged. 65+ years are allowed to differ: the smaller account
    // changes the required distributions and so the income-related surcharge, which is the point of criterion 7.
    const marketplaceYears = [...new Set(a.healthcare.filter((h) => h.coverage === 'marketplace').map((h) => h.year))];
    expect(marketplaceYears.length).toBeGreaterThan(5);
    for (const year of marketplaceYears) {
      if (year === 2031) continue;
      expect(pb.get(year), `premium ${year}`).toBeCloseTo(pa.get(year)!, 6);
    }
    // Same withdrawal from the tax-free account: income unchanged, credit restored, every marketplace year equal to A.
    for (const year of marketplaceYears) expect(pc.get(year), `premium ${year}`).toBeCloseTo(pa.get(year)!, 6);
    expect(c.years.find((y) => y.year === 2031)!.magi).toBeCloseTo(a.years.find((y) => y.year === 2031)!.magi, 6);
    const creditA = a.healthcare.filter((h) => h.year === 2031).reduce((s, h) => s + h.credit, 0);
    const creditB = b.healthcare.filter((h) => h.year === 2031).reduce((s, h) => s + h.credit, 0);
    const creditC = c.healthcare.filter((h) => h.year === 2031).reduce((s, h) => s + h.credit, 0);
    expect(creditA).toBeGreaterThan(0);
    expect(creditB).toBeLessThan(creditA * 0.1);
    expect(creditC).toBeCloseTo(creditA, 6);
  });

  it('reports the threshold income and distance for every pre-65 marketplace year and nothing for 65+ years', () => {
    const p = runProjection(fixtureHousehold(), packs, { band: 'expected', startYear: 2026 });
    for (const h of p.healthcare) {
      if (h.coverage === 'marketplace') {
        expect(h.cliff).toBeDefined();
        const fpl = (15_650 + 5_500) * Math.pow(1.03, h.year - 2026);
        expect(h.cliff!.thresholdIncome).toBeCloseTo(4 * fpl, 6);
        expect(h.cliff!.distance).toBeCloseTo(h.cliff!.thresholdIncome - h.cliff!.projectedIncome, 6);
        const row = p.years.find((y) => y.year === h.year)!;
        expect(h.cliff!.projectedIncome).toBeCloseTo(row.magi, 0);
      } else {
        expect(h.cliff).toBeUndefined();
      }
    }
    expect(p.healthcare.filter((h) => h.cliff).length).toBe(8 + 10);
  });
});

describe('65+ premiums (criterion 7)', () => {
  function med(filing: 'single' | 'marriedJoint', magi: number, age = 66) {
    return medicareYear({ year: 2026, medicare: medicare.value, filing, magiTwoYearsPrior: magi, medigapLetter: 'G', age, advantage: false, healthcareFactor: one, generalFactor: one, startFactor: 1, medicareBasis: medicare.basis });
  }

  it('program premium + supplemental rate + income-related surcharge, to the dollar against the fixture tables', () => {
    const base = med('marriedJoint', 100_000);
    expect(base.partBStandardMonthly).toBe(200);
    expect(base.partDMonthly).toBe(40);
    expect(base.medigapMonthly).toBe(180);
    expect(base.surchargeMonthly).toBe(0);
    expect(base.grossMonthly).toBe(420);
    const mj = med('marriedJoint', 250_000);
    expect(mj.surchargeMonthly).toBe(80 + 14);
    expect(mj.grossMonthly).toBe(514);
    const single = med('single', 250_000);
    expect(single.surchargeMonthly).toBe(440 + 80);
    expect(single.grossMonthly).toBe(940);
    expect(med('marriedJoint', 220_000).surchargeMonthly).toBe(0);
    expect(med('marriedJoint', 220_001).surchargeMonthly).toBe(94);
    expect(med('marriedJoint', 1_000_000).surchargeMonthly).toBe(480 + 87);
    expect(med('marriedJoint', 100_000, 72).medigapMonthly).toBe(210);
    expect(medicareYear({ year: 2026, medicare: medicare.value, filing: 'single', magiTwoYearsPrior: 0, age: 70, advantage: true, healthcareFactor: one, generalFactor: one, startFactor: 1, medicareBasis: medicare.basis }).grossMonthly).toBe(200);
  });

  it('uses the income of two years earlier and switches to single-filer thresholds the first full year after the first death', () => {
    // Both on the 65+ program, flat 250,000 joint pension, zero inflation so thresholds stay put.
    const plan = fixtureHousehold();
    plan.household.people = [
      { id: 'person-1', label: 'person-1', birth: { year: 1960, month: 3 }, retirement: { year: 2025, month: 12 }, longevityAge: 80 },
      { id: 'person-2', label: 'person-2', birth: { year: 1961, month: 7 }, retirement: { year: 2025, month: 12 }, longevityAge: 95 },
    ];
    usPlan(plan).benefits = [];
    plan.realEstate = [];
    plan.income = [{ id: 'pension', label: 'pension', ownerId: 'joint', kind: 'pension', amountPerYear: 250_000, from: { year: 2026, month: 1 }, to: null, colaCategory: 'none', taxable: true }];
    plan.accounts = [{ id: 'cash', label: 'cash', ownerId: 'joint', taxTreatment: 'cash', balance: 2_000_000, returnKey: 'zero', contributions: [] }];
    plan.assumptions.returnProfile = { preset: 'custom', perAccount: { zero: { pessimistic: { nominalMeanPct: 0, deviationPct: 0 }, expected: { nominalMeanPct: 0, deviationPct: 0 }, optimistic: { nominalMeanPct: 0, deviationPct: 0 } } } };
    const zero = { general: 0, housing: 0, healthcare: 0, food: 0, insurance: 0, utilities: 0, travel: 0, education: 0, leisure: 0, transport: 0 };
    plan.assumptions.inflationProfile = { preset: 'custom', ratesPct: zero, benefitColaPct: 0, housingAppreciationPct: 0 };
    usPlan(plan).coverage.segments = [
      { personId: 'person-1', fromAge: 65, toAge: 130, coverage: 'medicare', medigapLetter: 'G' },
      { personId: 'person-2', fromAge: 65, toAge: 130, coverage: 'medicare', medigapLetter: 'G' },
    ];
    plan.budget = [];
    const p = runProjection(plan, packs, { band: 'expected', startYear: 2026 });
    // MAGI is 250,000 every year (pension only); person-1 dies at the end of 2040 (born 1960, longevity 80).
    const row = (year: number, id: string) => p.healthcare.find((h) => h.year === year && h.personId === id)!;
    expect(p.years.find((y) => y.year === 2030)!.magi).toBeCloseTo(250_000, 6);
    expect(row(2030, 'person-1').surcharge).toBeCloseTo(94 * 12, 6);
    expect(row(2040, 'person-2').surcharge).toBeCloseTo(94 * 12, 6);
    expect(p.years.find((y) => y.year === 2040)!.filingStatus).toBe('marriedJoint');
    expect(p.years.find((y) => y.year === 2041)!.filingStatus).toBe('single');
    expect(p.healthcare.filter((h) => h.year === 2041).map((h) => h.personId)).toEqual(['person-2']);
    expect(row(2041, 'person-2').surcharge).toBeCloseTo(520 * 12, 6);
    // person-2 is 80 in 2041: supplemental G at 80+ is 280, so 200 + 40 + 280 + 520
    expect(row(2041, 'person-2').grossPremium).toBeCloseTo(1_040 * 12, 6);
    expect(row(2040, 'person-2').grossPremium).toBeCloseTo((200 + 40 + 240 + 94) * 12, 6);
    // Lookback: a one-off windfall in 2034 raises the 2036 surcharge and no other year's.
    const spike: Plan = { ...plan, income: [...plan.income, { id: 'bonus', label: 'bonus', ownerId: 'joint', kind: 'windfall', amountPerYear: 200_000, from: { year: 2034, month: 3 }, to: null, colaCategory: 'none', taxable: true }] };
    const q = runProjection(spike, packs, { band: 'expected', startYear: 2026 });
    const sur = (year: number) => q.healthcare.find((h) => h.year === year && h.personId === 'person-1')!.surcharge;
    expect(sur(2034)).toBeCloseTo(94 * 12, 6);
    expect(sur(2035)).toBeCloseTo(94 * 12, 6);
    expect(sur(2036)).toBeCloseTo((440 + 80) * 12, 6); // 450,000 -> bracket 412,000-750,000
    expect(sur(2037)).toBeCloseTo(94 * 12, 6);
    expect(q.conversions.lifetimeSurcharges).toBeGreaterThan(p.conversions.lifetimeSurcharges);
  });
});

describe('supplemental rates by place (Decision 58)', () => {
  const src = (value: number) => ({ value, source: 'state rate guide', sourceUrl: 'https://example.gov/g', asOf: '2026-06-01', licence: 'public-domain-us-gov' as const });
  function sixtySix(): Plan {
    return fixtureHousehold();
  }
  // the first medicare year of a person in the base run, read the same way in every run
  let firstYear = 0;
  function g2026(p: ReturnType<typeof runProjection>, personId: string) {
    if (firstYear === 0) firstYear = p.healthcare.find((h) => h.personId === personId && h.coverage === 'medicare')!.year;
    return p.healthcare.find((h) => h.year === firstYear && h.personId === personId && h.coverage === 'medicare');
  }

  it('the nearest pack with a rate for the letter and age wins over the national list, and the basis names it', () => {
    const packs = fixturePacks();
    const base = runProjection(sixtySix(), packs, { band: 'expected', startYear: 2026 });
    const withState = fixturePacks();
    withState['us/ca']!.healthcare = { ...withState['us/ca']!.healthcare!, supplemental: { rates: [{ letter: 'G', ageFrom: 65, ageTo: 130, monthly: src(500) }] } };
    const p = runProjection(sixtySix(), withState, { band: 'expected', startYear: 2026 });
    const id = base.healthcare.find((h) => h.coverage === 'medicare')!.personId;
    const before = g2026(base, id)!;
    const after = g2026(p, id)!;
    expect(after.grossPremium).toBeGreaterThan(before.grossPremium);
    expect(after.basis.some((b) => b.path.startsWith('healthcare.supplemental.rates[G]') && b.packId === 'us/ca')).toBe(true);
    // a letter the place does not list falls through to the national list
    const nOnly = fixturePacks();
    nOnly['us/ca']!.healthcare = { ...nOnly['us/ca']!.healthcare!, supplemental: { rates: [{ letter: 'N', ageFrom: 65, ageTo: 130, monthly: src(999) }] } };
    expect(g2026(runProjection(sixtySix(), nOnly, { band: 'expected', startYear: 2026 }), id)!.grossPremium).toBeCloseTo(before.grossPremium, 6);
  });
});

describe('care priced from its shape (Decision 59)', () => {
  const src = (value: number) => ({ value, source: 'program table', sourceUrl: 'https://example.gov/t', asOf: '2026-01-01', licence: 'public-domain-us-gov' as const });
  const run = (plan: Plan, p = fixturePacks()) => runProjection(plan, p, { band: 'expected', startYear: 2026 });
  const capPacks = () => {
    const p = fixturePacks();
    const med = p['us']!.healthcare!.medicare!;
    med.premiums = med.premiums.map((r) => ({ ...r, partDOutOfPocketThreshold: src(2100), advantageMoopInNetwork: src(9250) }));
    return p;
  };

  it('an at-cap person pays the marketplace plan maximum every marketplace year; the band is not read', () => {
    const plan = fixtureHousehold();
    for (const s of usPlan(plan).coverage.segments) if (s.coverage === 'marketplace') s.careLevel = 'at-cap';
    const rows = run(plan).healthcare.filter((h) => h.coverage === 'marketplace');
    const base = run(fixtureHousehold()).healthcare.filter((h) => h.coverage === 'marketplace');
    expect(rows.length).toBeGreaterThan(0);
    rows.forEach((r, k) => expect(r.outOfPocket).toBeGreaterThan(base[k]!.outOfPocket));
    // the at-cap figure is the plan's individual maximum, the same as the cap the band is bounded by
    expect(new Set(rows.filter((r) => r.year === rows[0]!.year).map((r) => Math.round(r.outOfPocket))).size).toBe(1);
  });

  it('a cap year prices that year alone at the cap', () => {
    const plan = fixtureHousehold();
    const base = run(plan).healthcare.filter((h) => h.coverage === 'marketplace' && h.personId === 'person-1');
    const year = base[0]!.year;
    usPlan(plan).coverage.segments.find((s) => s.personId === 'person-1' && s.coverage === 'marketplace')!.capYears = [year];
    const rows = run(plan).healthcare.filter((h) => h.coverage === 'marketplace' && h.personId === 'person-1');
    expect(rows[0]!.outOfPocket).toBeGreaterThan(base[0]!.outOfPocket);
    expect(rows[1]!.outOfPocket).toBeCloseTo(base[1]!.outOfPocket, 6);
  });

  it('Medicare with a supplemental plan caps at the Part B deductible plus the Part D threshold; Advantage at its in-network maximum', () => {
    const plan = fixtureHousehold();
    for (const s of usPlan(plan).coverage.segments) if (s.coverage === 'medicare') s.careLevel = 'at-cap';
    const med = run(plan, capPacks()).healthcare.find((h) => h.coverage === 'medicare')!;
    const first = med.year;
    // fixture Part B deductible 280, threshold 2100, both inflated from 2026 by the fixture's healthcare rate
    expect(med.outOfPocket / (280 + 2100)).toBeGreaterThan(1);
    expect(med.basis.some((b) => b.path.endsWith('partBDeductible+partDOutOfPocketThreshold'))).toBe(true);
    const adv = fixtureHousehold();
    for (const s of usPlan(adv).coverage.segments) if (s.coverage === 'medicare') Object.assign(s, { coverage: 'medicare-advantage', careLevel: 'at-cap', medigapLetter: undefined });
    const a = run(adv, capPacks()).healthcare.find((h) => h.coverage === 'medicare-advantage' && h.year === first)!;
    expect(a.outOfPocket / med.outOfPocket).toBeCloseTo(9250 / 2380, 6);
  });

  it('cover with no cap known prices at the complex high end and warns; an employer maximum the household gives is the cap', () => {
    const plan = fixtureHousehold();
    for (const s of usPlan(plan).coverage.segments) if (s.coverage === 'marketplace') Object.assign(s, { coverage: 'employer', employerPremiumMonthly: 500, careLevel: 'at-cap', tier: undefined });
    const p = run(plan);
    expect(p.warnings.some((w) => w.includes('no out-of-pocket cap'))).toBe(true);
    for (const s of usPlan(plan).coverage.segments) if (s.coverage === 'employer') s.employerOopMaxAnnual = 6000;
    const q = run(plan);
    expect(q.warnings.some((w) => w.includes('no out-of-pocket cap'))).toBe(false);
    expect(q.healthcare.find((h) => h.coverage === 'employer' && h.year === 2026)!.outOfPocket).toBeCloseTo(6000, 6);
  });
});
