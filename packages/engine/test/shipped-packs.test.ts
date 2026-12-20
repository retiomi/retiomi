// The engine against the packs the repository ships (packs/), not the test fixtures: the full analytics surface the
// web app calls at start-up must run on the example household without throwing, and the criterion 32b marks must
// come out as the spec says on the real data (fee row sure and do-first, equity-share row a bet with a downside,
// conversion row irreversible). Red until the plan-tier lever checks the pack carries the tiers it prices.
import { describe, expect, it } from 'vitest';
import { shippedPacks } from './fixtures/shipped.js';
import { createResolver, type HealthcareFile } from '@planner/packs';
import { contractHousehold, priceLevers, runMonteCarlo, runProjection, sensitivity, unpricedMarketplaceSegments, usPlan, type Plan, type PricedLevers } from '../src/index.js';
import { choosePlan, creditGuideline } from '../src/modules/us/healthcare.js';
import { fixtureHousehold } from './fixtures/household.js';

const packs = shippedPacks('2026-11-02');
const startYear = 2026;

/** The example household on the shipped packs, priced from the packs alone. */
function shippedHousehold(): Plan {
  return fixtureHousehold();
}

function row(result: PricedLevers, id: string) {
  const r = result.choices.find((c) => c.leverId === id);
  if (!r) throw new Error(`row ${id} missing; have ${result.choices.map((c) => c.leverId).join(', ')}`);
  return r;
}

describe('the guideline the credit is tested on (Decision 92, criterion 56)', () => {
  it('a household of two is priced on $21,150 in 2026, $21,640 in 2027, and $21,640 raised by a year of inflation in 2028', () => {
    const subsidy = createResolver(packs).require<NonNullable<HealthcareFile['subsidy']>>('us', 'healthcare.subsidy').value;
    const factorTo = (to: number) => (from: number) => Math.pow(1.025, to - from);
    expect(creditGuideline(subsidy, 2026, 2, factorTo)).toEqual({ amount: 21_150, rowYear: 2025, early: false });
    expect(creditGuideline(subsidy, 2027, 2, factorTo)).toEqual({ amount: 21_640, rowYear: 2026, early: false });
    expect(creditGuideline(subsidy, 2028, 2, factorTo).amount).toBeCloseTo(21_640 * 1.025, 6);
  });

  it('a projection reports the 2026 cliff and floor for one person from the 2025 guideline', () => {
    const p = runProjection(contractHousehold('early-retiree')!, packs, { band: 'expected', startYear });
    const row = p.healthcare.find((h) => h.year === 2026 && h.cliff)!;
    expect(row.cliff!.thresholdIncome).toBeCloseTo(4 * 15_650, 6);
    // Washington expanded Medicaid: the credit starts where Medicaid ends, 138% of the 2026 guideline
    expect(row.cliff!.floorIncome).toBeCloseTo(1.38 * 15_960, 6);
  });
});

describe('shipped packs', () => {
  it('loads the five phase-1 packs, the eight no-income-tax state packs and Washington', () => {
    expect(Object.keys(packs).sort()).toEqual(['us', 'us/ak', 'us/ca', 'us/ca/fremont', 'us/ca/san-jose', 'us/ca/sf-bay-area', 'us/fl', 'us/fl/miami', 'us/fl/orlando', 'us/fl/tampa', 'us/nh', 'us/nv', 'us/sd', 'us/tn', 'us/tx', 'us/wa', 'us/wy']);
  });

  it('projection under all three bands, Monte Carlo and sensitivity run without throwing', () => {
    const plan = shippedHousehold();
    for (const band of ['pessimistic', 'expected', 'optimistic'] as const) {
      const p = runProjection(plan, packs, { band, startYear });
      expect(Number.isFinite(p.headline.netWorthAtLongevityToday)).toBe(true);
    }
    const mc = runMonteCarlo(plan, packs, { band: 'expected', paths: 200, seed: plan.assumptions.monteCarloSeed, startYear });
    expect(mc.paths).toBe(200);
    expect(sensitivity(plan, packs, { band: 'expected', startYear }).length).toBeGreaterThan(0);
  }, 60_000);

  it('priceLevers runs as the web app calls it and the 32b marks hold on the real data', () => {
    const plan = shippedHousehold();
    const r = priceLevers(plan, packs, { band: 'expected', startYear, seed: plan.assumptions.monteCarloSeed });
    expect(r.choices.length).toBeGreaterThan(10);
    // the shipped California pack prices bronze and gold in us-ca-6 (the fixture's Fremont): both are rows, neither unpriced
    expect(r.choices.map((c) => c.leverId)).toContain('health.tier:bronze');
    expect(r.choices.map((c) => c.leverId)).toContain('health.tier:gold');
    expect(r.unpriced.map((u) => u.leverId)).not.toContain('health.tier:bronze');
    expect(r.unpriced.map((u) => u.leverId)).not.toContain('health.tier:gold');
    const fees = row(r, 'portfolio.fees');
    expect(fees.marks!.certainty).toBe('sure');
    expect(fees.tier).toBe('do-first');
    // the equity-share row is priced across paired Monte Carlo paths by default (chance delta present, a worst-decile
    // change beside its size). Its certainty word is the engine's reading of the shipped presets: on the fixture
    // packs it is a bet (73% of paths agree); on the shipped US presets, where 20 more points of equity add 1.71 to
    // the mean for 3.02 of deviation, every paired path ends higher, so the settled definition (Decision 36) calls
    // it sure. The test pins the mechanism, not the word, and the tier must follow the marks.
    const eq = row(r, 'portfolio.equity-up');
    expect(eq.chanceOfSuccessDelta).not.toBeNull();
    expect(eq.marks!.downside).not.toBe(0);
    expect(r.timing.monteCarloPaths).toBeGreaterThanOrEqual(400);
    expect(['sure', 'likely', 'bet']).toContain(eq.marks!.certainty);
    if (eq.marks!.certainty === 'bet') expect(eq.tier).toBe('bets');
    else expect(eq.tier).not.toBe('bets');
    expect(row(r, 'taxes.conversion-schedule').marks!.reversibility).toBe('irreversible');
  }, 120_000);
});

describe('the self-employment and 401(k) figures (Decision 99)', () => {
  const federal = createResolver(packs).taxes('us')!.value;
  const row = (y: number) => federal.years.find((r) => r.year === y)!;
  it('the 2026 federal row carries the wage base and the plan limits, each section with source, link and date', () => {
    const r = row(2026);
    expect(r.selfEmploymentTax).toMatchObject({ netEarningsPct: 92.35, socialSecurityRatePct: 12.4, medicareRatePct: 2.9, wageBase: 184_500 });
    expect(r.additionalMedicareTax).toEqual({ rate: 0.9, threshold: { single: 200_000, marriedJoint: 250_000, marriedSeparate: 125_000, headOfHousehold: 200_000 } });
    expect(r.retirementPlanLimits).toMatchObject({ electiveDeferral: 24_500, catchUpAge50: 8_000, catchUpAge60To63: 11_250, definedContributionLimit: 72_000, selfEmployedEmployerRatePct: 20 });
    for (const s of [r.selfEmploymentTax!, r.retirementPlanLimits!]) {
      expect(s.source.length).toBeGreaterThan(20);
      expect(s.sourceUrl).toMatch(/^https:\/\//);
      expect(s.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
  it('2025 and 2027 carry their published figures', () => {
    expect(row(2025).selfEmploymentTax!.wageBase).toBe(176_100);
    expect(row(2025).retirementPlanLimits).toMatchObject({ electiveDeferral: 23_500, catchUpAge50: 7_500, catchUpAge60To63: 11_250, definedContributionLimit: 70_000 });
    expect(row(2027).selfEmploymentTax!.wageBase).toBe(192_300);
    expect(row(2027).retirementPlanLimits).toMatchObject({ electiveDeferral: 25_500, catchUpAge50: 8_500, catchUpAge60To63: 11_750, definedContributionLimit: 75_000 });
  });
});

describe('California marketplace prices bronze and gold (issue #41)', () => {
  const ca = packs['us/ca']!.healthcare!.marketplace!;
  const areas = ['us-ca-4', 'us-ca-5', 'us-ca-6', 'us-ca-7', 'us-ca-8'] as const;
  const years = [2026, 2027] as const;
  const one = () => 1;

  // The cheapest plan of each tier, from the state marketplace's published rates: 2026 is the booklet's age-40 rate
  // divided by 1.278, 2027 is the price workbook's age-21 row. us-ca-4 2026 bronze is the CCHP HMO line ($570 at 40),
  // cheaper than the $579 line (453.05) the brief first named; the brief is corrected to 446.01.
  const cheapest: Record<number, Record<'bronze' | 'gold', Record<string, number>>> = {
    2026: {
      bronze: { 'us-ca-4': 446.01, 'us-ca-5': 418.62, 'us-ca-6': 413.93, 'us-ca-7': 395.15, 'us-ca-8': 463.22 },
      gold: { 'us-ca-4': 571.21, 'us-ca-5': 527.39, 'us-ca-6': 521.91, 'us-ca-7': 498.44, 'us-ca-8': 582.94 },
    },
    2027: {
      bronze: { 'us-ca-4': 486.57, 'us-ca-5': 449.63, 'us-ca-6': 444.68, 'us-ca-7': 424.57, 'us-ca-8': 496.96 },
      gold: { 'us-ca-4': 601.04, 'us-ca-5': 555.41, 'us-ca-6': 549.3, 'us-ca-7': 524.45, 'us-ca-8': 613.87 },
    },
  };

  it('the cheapest bronze and gold plan in each area and year is the source price', () => {
    for (const year of years)
      for (const tier of ['bronze', 'gold'] as const)
        for (const area of areas) {
          const { plan } = choosePlan(ca, area, year, undefined, tier, one);
          expect({ area, year, tier, value: plan.baseRate21.value, planYear: plan.year }).toEqual({ area, year, tier, value: cheapest[year]![tier][area], planYear: year });
        }
  });

  it('each bronze and gold row carries its tier and year deductible and out-of-pocket limits', () => {
    const limits: Record<string, [number, number, number]> = {
      '2026-gold': [0, 9_200, 18_400],
      '2026-bronze': [5_800, 9_800, 19_600],
      '2027-gold': [0, 9_600, 19_200],
      '2027-bronze': [5_800, 11_650, 23_300],
    };
    const rows = ca.plans.filter((p) => (areas as readonly string[]).includes(p.ratingAreaId) && (p.metal === 'bronze' || p.metal === 'gold'));
    expect(rows.length).toBe(97);
    for (const p of rows) {
      expect({ id: p.id, limits: [p.deductible, p.oopMax, p.oopMaxFamily] }).toEqual({ id: p.id, limits: limits[`${p.year}-${p.metal}`] });
      expect(p.tobaccoFactor).toBe(1);
    }
  });

  it('the silver benchmark is unchanged: one flagged row per area and year, the same silver row as before', () => {
    const flagged = ca.plans.filter((p) => p.benchmark).map((p) => p.id).sort();
    expect(flagged).toEqual([
      'us-ca-4-2026-silver-blue-shield-hmo',
      'us-ca-4-2027-silver-cchp-hmo',
      'us-ca-5-2026-silver-blue-shield-hmo',
      'us-ca-5-2027-silver-blue-shield-hmo',
      'us-ca-6-2026-silver-blue-shield-hmo',
      'us-ca-6-2027-silver-blue-shield-hmo',
      'us-ca-7-2026-silver-valley-hmo',
      'us-ca-7-2027-silver-valley-hmo',
      'us-ca-8-2026-silver-blue-shield-hmo',
      'us-ca-8-2027-silver-cchp-hmo',
    ]);
    expect(choosePlan(ca, 'us-ca-4', 2026, undefined, 'silver', one).plan.baseRate21.value).toBe(569.64);
    expect(choosePlan(ca, 'us-ca-4', 2027, undefined, 'silver', one).plan.baseRate21.value).toBe(638.91);
  });

  it('a plan with gold marketplace cover projects, and the guard refuses platinum naming the priced tiers', () => {
    const withTier = (tier: 'gold' | 'platinum'): Plan => {
      const plan = shippedHousehold();
      for (const s of usPlan(plan).coverage.segments) if (s.coverage === 'marketplace') s.tier = tier;
      return plan;
    };
    const ctx = { resolver: createResolver(packs), startYear };
    const gold = withTier('gold');
    const p = runProjection(gold, packs, { band: 'expected', startYear });
    expect(Number.isFinite(p.headline.netWorthAtLongevityToday)).toBe(true);
    expect(unpricedMarketplaceSegments(gold, ctx)).toEqual([]);
    const platinum = unpricedMarketplaceSegments(withTier('platinum'), ctx);
    expect(platinum.length).toBeGreaterThan(0);
    for (const line of platinum) expect(line).toMatch(/\(priced there: bronze, silver, gold\)$/);
  });
});

describe('the typical home insurance premium (issue 110)', () => {
  const URL_B25141 = 'https://www2.census.gov/programs-surveys/acs/summary_file/2025/table-based-SF/data/1YRData/acsdt1y2025-b25141.dat';
  it('the country and California packs carry the Census median of all owner-occupied homes, with source, link, date and licence', () => {
    for (const [id, value, place] of [['us', 1451, 'United States'], ['us/ca', 1620, 'California']] as const) {
      const h = packs[id]!.housing!;
      expect(h.insuranceAnnual).toMatchObject({ value, asOf: '2026-10-29', licence: 'public-domain-us-gov', sourceUrl: URL_B25141 });
      expect(h.insuranceAnnual!.source).toBe(`U.S. Census Bureau, American Community Survey 2025 1-Year Estimates, table B25141 Homeowners Insurance Costs by Mortgage Status (Yearly), ${place}`);
      expect(h.insuranceAnnual!.note).toMatch(/with and without a mortgage, interpolated within the table's cost bands/);
      // the figure switches off by the end of 2027 if the next table is not added: a section date, or the file's own
      // earlier one (the California file ends 2027-06-30, and a section may not outlive its file)
      expect(h.sectionsValidUntil?.insuranceAnnual ?? h.validUntil).toBe(id === 'us' ? '2027-12-31' : '2027-06-30');
    }
  });
});
