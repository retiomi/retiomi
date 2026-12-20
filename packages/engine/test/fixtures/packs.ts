// Synthetic fixture pack set: every table the engine reads, small but complete, with fake but well-formed
// provenance. This is test data, not a real pack: the numbers are round and chosen so hand worksheets are easy.

import type { AgeCurvePoint, FilingStatus, IrmaaBracket, Licence, Pack, Sourced, TaxYear } from '@planner/packs';

const URL = 'https://example.invalid/fixture-tables';
const LICENCE: Licence = 'CC0-1.0';
const AS_OF = '2026-01-01';

export function src(value: number, asOf = AS_OF): Sourced {
  return { value, source: 'Synthetic fixture table', sourceUrl: URL, asOf, licence: LICENCE };
}

const prov = { source: 'Synthetic fixture table', sourceUrl: URL, licence: LICENCE } as const;

function byFiling(mj: number, single: number): Record<FilingStatus, number> {
  return { marriedJoint: mj, single, marriedSeparate: single, headOfHousehold: single };
}

function brackets(mj: [number | null, number][]): Record<FilingStatus, { upTo: number | null; rate: number }[]> {
  const mjB = mj.map(([upTo, rate]) => ({ upTo, rate }));
  const singleB = mj.map(([upTo, rate]) => ({ upTo: upTo === null ? null : upTo / 2, rate }));
  return { marriedJoint: mjB, single: singleB, marriedSeparate: singleB, headOfHousehold: singleB };
}

/** The fixture's tax world predates payroll tax (Decision 101): the section is present at zero rates so a wage-earning
 *  fixture household projects, and its pinned figures stay what they test. Payroll tax is tested on the shipped packs. */
const NO_PAYROLL: Pick<TaxYear, 'payrollTax'> = {
  payrollTax: { socialSecurityRatePct: 0, medicareRatePct: 0, wageBase: 184_500, source: 'Fixture: zero payroll rates.', sourceUrl: 'https://example.org/fixture', asOf: '2026-11-25' },
};

export const FEDERAL_2026: TaxYear = {
  year: 2026,
  brackets: brackets([
    [24_000, 10],
    [96_000, 12],
    [200_000, 22],
    [400_000, 24],
    [500_000, 32],
    [750_000, 35],
    [null, 37],
  ]),
  standardDeduction: byFiling(30_000, 15_000),
  additionalSeniorDeduction: byFiling(1_600, 2_000),
  seniorBonusDeduction: { amount: 6_000, phaseOutStart: byFiling(150_000, 75_000), phaseOutRatePct: 6, appliesToYear: 2028 },
  capitalGainsBrackets: brackets([
    [96_000, 0],
    [600_000, 15],
    [null, 20],
  ]),
  netInvestmentIncomeTax: { rate: 3.8, threshold: byFiling(250_000, 200_000) },
  ...NO_PAYROLL,
  socialSecurityBenefits: 'federal-formula',
  retirementIncome: 'ordinary',
  ...prov,
};

export const STATE_CA_2026: TaxYear = {
  year: 2026,
  brackets: brackets([
    [20_000, 1],
    [50_000, 2],
    [80_000, 4],
    [110_000, 6],
    [140_000, 8],
    [700_000, 9.3],
    [840_000, 10.3],
    [1_400_000, 11.3],
    [null, 12.3],
  ]),
  standardDeduction: byFiling(11_000, 5_500),
  socialSecurityBenefits: 'exempt',
  retirementIncome: 'ordinary',
  earlyWithdrawalPenaltyPct: 2.5,
  ...prov,
};

export const STATE_NV_2026: TaxYear = {
  year: 2026,
  brackets: brackets([[null, 0]]),
  standardDeduction: byFiling(0, 0),
  socialSecurityBenefits: 'exempt',
  retirementIncome: 'ordinary',
  ...prov,
};

export function ageCurve(): AgeCurvePoint[] {
  const points: AgeCurvePoint[] = [];
  for (let age = 0; age <= 64; age++) {
    points.push({ age, factor: age < 21 ? 0.765 : Math.round((1 + ((age - 21) * 2) / 43) * 1000) / 1000 });
  }
  return points;
}

function irmaa(year: number): IrmaaBracket[] {
  const mj: [number | null, number, number][] = [
    [220_000, 200, 0],
    [276_000, 280, 14],
    [344_000, 400, 36],
    [412_000, 520, 58],
    [750_000, 640, 80],
    [null, 680, 87],
  ];
  const out: IrmaaBracket[] = [];
  for (const [upTo, partB, partD] of mj) {
    out.push({ year, filing: 'marriedJoint', magiUpTo: upTo, partBMonthly: partB, partDSurcharge: partD });
    out.push({ year, filing: 'single', magiUpTo: upTo === null ? null : upTo / 2, partBMonthly: partB, partDSurcharge: partD });
  }
  return out;
}

const RMD_DIVISORS: [number, number][] = [
  [72, 27.4], [73, 26.5], [74, 25.5], [75, 24.6], [76, 23.7], [77, 22.9], [78, 22.0], [79, 21.1], [80, 20.2], [81, 19.4],
  [82, 18.5], [83, 17.7], [84, 16.8], [85, 16.0], [86, 15.2], [87, 14.4], [88, 13.7], [89, 12.9], [90, 12.2], [91, 11.5],
  [92, 10.8], [93, 10.1], [94, 9.5], [95, 8.9], [96, 8.4], [97, 7.8], [98, 7.3], [99, 6.8], [100, 6.4], [101, 6.0],
  [102, 5.6], [103, 5.2], [104, 4.9], [105, 4.6], [106, 4.3], [107, 4.1], [108, 3.9], [109, 3.7], [110, 3.5], [111, 3.4],
  [112, 3.3], [113, 3.1], [114, 3.0], [115, 2.9], [116, 2.8], [117, 2.7], [118, 2.5], [119, 2.3], [120, 2.0],
];

export function fixturePacks(): Record<string, Pack> {
  const us: Pack = {
    meta: { id: 'us', name: 'Fixture country', country: 'us', parentId: null, currency: 'USD', asOf: AS_OF, maintainers: ['fixture'], licence: 'project-authored-CC-BY-4.0', taxJurisdiction: 'us' },
    prices: {
      housingRent1br: src(1), housingRent2br: src(1), housingRent3br: src(1), groceries: src(1), dining: src(1),
      localTransport: src(1), utilities: src(1), leisure: src(1), healthcareOop: src(1), overall: src(1),
    },
    healthcare: {
      system: 'aca-marketplace',
      subsidy: {
        fpl: { rows: [{ year: 2025, base: 15_650, perAdditionalPerson: 5_500 }], ...prov },
        laws: [
          {
            lawAsOf: '2021-03-11', label: 'Enhanced credits (fixture)', appliesFromYear: 2021, appliesToYear: 2025, eligibilityCliffFplPct: null, extendable: true,
            applicablePercentage: [
              { fplFrom: 0, fplTo: 150, pctFrom: 0, pctTo: 0 },
              { fplFrom: 150, fplTo: 200, pctFrom: 0, pctTo: 2 },
              { fplFrom: 200, fplTo: 250, pctFrom: 2, pctTo: 4 },
              { fplFrom: 250, fplTo: 300, pctFrom: 4, pctTo: 6 },
              { fplFrom: 300, fplTo: 400, pctFrom: 6, pctTo: 8.5 },
              { fplFrom: 400, fplTo: null, pctFrom: 8.5, pctTo: 8.5 },
            ],
            ...prov,
          },
          {
            lawAsOf: '2010-03-23', label: 'Baseline credits (fixture)', appliesFromYear: 2026, appliesToYear: null, eligibilityCliffFplPct: 400,
            applicablePercentage: [
              { fplFrom: 100, fplTo: 133, pctFrom: 2, pctTo: 2 },
              { fplFrom: 133, fplTo: 150, pctFrom: 3, pctTo: 4 },
              { fplFrom: 150, fplTo: 200, pctFrom: 4, pctTo: 6.5 },
              { fplFrom: 200, fplTo: 250, pctFrom: 6.5, pctTo: 8.5 },
              { fplFrom: 250, fplTo: 300, pctFrom: 8.5, pctTo: 9.5 },
              { fplFrom: 300, fplTo: 400, pctFrom: 9.5, pctTo: 9.5 },
            ],
            ...prov,
          },
        ],
      },
      medicare: {
        premiums: [{ year: 2026, partB: src(200), partBDeductible: src(280), partDBase: src(40) }],
        irmaa: irmaa(2026),
        medigap: [
          { letter: 'G', ageFrom: 65, ageTo: 69, monthly: src(180) },
          { letter: 'G', ageFrom: 70, ageTo: 74, monthly: src(210) },
          { letter: 'G', ageFrom: 75, ageTo: 79, monthly: src(240) },
          { letter: 'G', ageFrom: 80, ageTo: 130, monthly: src(280) },
          { letter: 'N', ageFrom: 65, ageTo: 69, monthly: src(140) },
          { letter: 'N', ageFrom: 70, ageTo: 74, monthly: src(165) },
          { letter: 'N', ageFrom: 75, ageTo: 79, monthly: src(190) },
          { letter: 'N', ageFrom: 80, ageTo: 130, monthly: src(220) },
        ],
        eligibilityAge: 65,
      },
      utilisation: {
        rows: [
          { band: 'good', annualOopExpected: src(1_200), annualOopLow: 900, annualOopHigh: 2_000, ltcRisk: 'low' },
          { band: 'managed', annualOopExpected: src(3_500), annualOopLow: 2_000, annualOopHigh: 7_000, ltcRisk: 'medium' },
          { band: 'complex', annualOopExpected: src(9_000), annualOopLow: 5_000, annualOopHigh: 20_000, ltcRisk: 'high' },
        ],
      },
    },
    inflation: {
      livedPreset: {
        general: src(4.0), housing: src(5.0), healthcare: src(6.0), food: src(4.5), insurance: src(7.0),
        utilities: src(5.0), travel: src(4.0), education: src(5.0), leisure: src(3.5), transport: src(3.5),
      },
      official: src(3.0),
    },
    taxes: { jurisdiction: 'us', level: 'national', indexBracketsAfterLastYear: true, years: [FEDERAL_2026] },
    ltc: { homeCareMonthly: src(6_000), assistedLivingMonthly: src(5_500), nursingPrivateMonthly: src(11_000) },
    socialInsurance: {
      fullRetirementAge: [
        { birthYearFrom: 1900, birthYearTo: 1954, fraYears: 66, fraMonths: 0 },
        { birthYearFrom: 1955, birthYearTo: 1955, fraYears: 66, fraMonths: 2 },
        { birthYearFrom: 1956, birthYearTo: 1956, fraYears: 66, fraMonths: 4 },
        { birthYearFrom: 1957, birthYearTo: 1957, fraYears: 66, fraMonths: 6 },
        { birthYearFrom: 1958, birthYearTo: 1958, fraYears: 66, fraMonths: 8 },
        { birthYearFrom: 1959, birthYearTo: 1959, fraYears: 66, fraMonths: 10 },
        { birthYearFrom: 1960, birthYearTo: null, fraYears: 67, fraMonths: 0 },
      ],
      earlyReductionPctPerMonthFirst36: 5 / 9,
      earlyReductionPctPerMonthBeyond36: 5 / 12,
      delayedCreditPctPerMonth: 2 / 3,
      earliestClaimAge: 62,
      latestCreditAge: 70,
      spousalMaxPctOfPrimary: 50,
      survivorPctOfPrimary: 100,
      taxation: { base1: { single: 25_000, marriedJoint: 32_000 }, base2: { single: 34_000, marriedJoint: 44_000 }, pct1: 50, pct2: 85 },
      rmdStartAge: [
        { birthYearFrom: 1900, birthYearTo: 1950, age: 72 },
        { birthYearFrom: 1951, birthYearTo: 1959, age: 73 },
        { birthYearFrom: 1960, birthYearTo: null, age: 75 },
      ],
      rmdDivisor: RMD_DIVISORS.map(([age, divisor]) => ({ age, divisor })),
      earlyWithdrawalAge: 59.5,
      earlyWithdrawalPenaltyPct: 10,
      ...prov,
    },
    returns: {
      rows: [
        { assetClass: 'us-equity', nominalMeanPct: 10, realMeanPct: 6.9, deviationPct: 16, periodFrom: 1926, periodTo: 2025, ...prov },
        { assetClass: 'bonds', nominalMeanPct: 5, realMeanPct: 2, deviationPct: 6, periodFrom: 1926, periodTo: 2025, ...prov },
        { assetClass: 'cash', nominalMeanPct: 3, realMeanPct: 0, deviationPct: 1, periodFrom: 1926, periodTo: 2025, ...prov },
      ],
      presets: [
        { id: 'equity-80', label: '80% equity', equitySharePct: 80, nominalMeanPct: 7.5, deviationPct: 12 },
        { id: 'cash', label: 'cash', equitySharePct: 0, nominalMeanPct: 3, deviationPct: 0.5 },
        // added by engine-analytics for the equity-share levers: all-equity mean and deviation (synthetic)
        { id: 'equity-100', label: '100% equity', equitySharePct: 100, nominalMeanPct: 8.3, deviationPct: 15.5 },
      ],
    },
  };

  const ca: Pack = {
    meta: { id: 'us/ca', name: 'Fixture region', country: 'us', region: 'ca', parentId: 'us', currency: 'USD', asOf: AS_OF, maintainers: ['fixture'], licence: 'project-authored-CC-BY-4.0', taxJurisdiction: 'us-ca' },
    prices: {
      housingRent1br: src(1.8), housingRent2br: src(1.9), housingRent3br: src(2.0), groceries: src(1.2), dining: src(1.25),
      localTransport: src(1.15), utilities: src(1.2), leisure: src(1.2), healthcareOop: src(1.15), overall: src(1.3),
    },
    housing: {
      medianPurchasePrice: src(1_200_000),
      medianRentByBedrooms: { '1': src(2_600), '2': src(3_200), '3': src(4_000) },
      propertyTax: { rate: src(1.1), assessment: 'purchase-price-capped', annualAssessmentCapPct: src(2), reassessOnSale: true },
      insuranceAnnual: src(2_400),
      maintenancePctOfValue: src(1),
      appreciationAnnualPct: src(4),
    },
    healthcare: {
      system: 'aca-marketplace',
      marketplace: {
        ratingAreas: [
          { id: 'us-ca-8', name: 'Fixture rating area 8', counties: ['alameda'] },
          { id: 'us-ca-9', name: 'Fixture rating area 9', counties: ['fixture county'] },
        ],
        ageCurve: { points: ageCurve(), source: 'Synthetic fixture age curve', sourceUrl: URL, asOf: AS_OF, licence: LICENCE },
        plans: [
          { id: 'fx-bronze-1', issuer: 'Fixture Health', metal: 'bronze', ratingAreaId: 'us-ca-8', year: 2026, baseRate21: src(330), tobaccoFactor: 1.2, deductible: 7_000, oopMax: 9_450, oopMaxFamily: 18_900, benchmark: false },
          { id: 'fx-silver-1', issuer: 'Fixture Health', metal: 'silver', ratingAreaId: 'us-ca-8', year: 2026, baseRate21: src(400), tobaccoFactor: 1.2, deductible: 5_000, oopMax: 9_200, oopMaxFamily: 18_400, benchmark: false },
          { id: 'fx-silver-2', issuer: 'Fixture Mutual', metal: 'silver', ratingAreaId: 'us-ca-8', year: 2026, baseRate21: src(420), tobaccoFactor: 1.2, deductible: 4_500, oopMax: 9_200, oopMaxFamily: 18_400, benchmark: true },
          { id: 'fx-gold-1', issuer: 'Fixture Health', metal: 'gold', ratingAreaId: 'us-ca-8', year: 2026, baseRate21: src(520), tobaccoFactor: 1.2, deductible: 1_500, oopMax: 7_000, oopMaxFamily: 14_000, benchmark: false },
          { id: 'fx-silver-9', issuer: 'Fixture Health', metal: 'silver', ratingAreaId: 'us-ca-9', year: 2026, baseRate21: src(380), tobaccoFactor: 1.2, deductible: 5_000, oopMax: 9_200, oopMaxFamily: 18_400, benchmark: true },
        ],
      },
    },
    taxes: { jurisdiction: 'us-ca', level: 'subnational', indexBracketsAfterLastYear: true, years: [STATE_CA_2026] },
  };

  const fremont: Pack = {
    meta: { id: 'us/ca/fremont', name: 'Fixture city', country: 'us', region: 'ca', parentId: 'us/ca', currency: 'USD', asOf: '2026-03-01', maintainers: ['fixture'], licence: 'project-authored-CC-BY-4.0', county: 'alameda' },
    prices: { groceries: src(1.3, '2026-03-01'), dining: src(1.35, '2026-03-01'), healthcareOop: src(1.2, '2026-03-01') },
  };

  const cheaptown: Pack = {
    meta: { id: 'us/ca/cheaptown', name: 'Fixture cheap city', country: 'us', region: 'ca', parentId: 'us/ca', currency: 'USD', asOf: AS_OF, maintainers: ['fixture'], licence: 'project-authored-CC-BY-4.0', county: 'fixture county' },
    // groceries and dining at 0.45 of the fixture home (1.3 and 1.35); everything else inherits the region.
    prices: { groceries: src(0.585), dining: src(0.6075) },
  };

  const nv: Pack = {
    meta: { id: 'us/nv', name: 'Fixture zero-tax region', country: 'us', region: 'nv', parentId: 'us', currency: 'USD', asOf: AS_OF, maintainers: ['fixture'], licence: 'project-authored-CC-BY-4.0', taxJurisdiction: 'us-nv' },
    prices: { overall: src(1.0), groceries: src(1.0), dining: src(1.0), localTransport: src(1.0), utilities: src(1.0), leisure: src(1.0), healthcareOop: src(1.0), housingRent2br: src(1.1) },
    housing: {
      propertyTax: { rate: src(0.6), assessment: 'market-value', reassessOnSale: false },
      insuranceAnnual: src(1_800),
      maintenancePctOfValue: src(1),
    },
    taxes: { jurisdiction: 'us-nv', level: 'subnational', indexBracketsAfterLastYear: true, years: [STATE_NV_2026] },
  };

  return { us, 'us/ca': ca, 'us/ca/fremont': fremont, 'us/ca/cheaptown': cheaptown, 'us/nv': nv };
}

// A synthetic flat-tax country for the conversion sweep (criterion 29): a national flat rate with no deduction, no
// gains brackets and no surtax, one region that adds a flat state rate and one that levies none, so the marginal
// rate at conversion and at withdrawal is known exactly. Everything else is inherited from the US fixture shapes.
export const FLAT_FEDERAL_PCT = 25;
export const FLAT_STATE_PCT = 10;

function flatYear(rate: number): TaxYear {
  return {
    year: 2026,
    brackets: brackets([[null, rate]]),
    standardDeduction: byFiling(0, 0),
    socialSecurityBenefits: 'exempt',
    retirementIncome: 'ordinary',
    ...NO_PAYROLL,
    ...prov,
  };
}

/** The fixture packs plus the flat-tax country `flatland` and its regions `flatland/taxed` and `flatland/free`. */
export function flatPacks(): Record<string, Pack> {
  const base = fixturePacks();
  const us = base['us'] as Pack;
  const flatland: Pack = {
    meta: { id: 'flatland', name: 'Fixture flat-tax country', country: 'flatland', parentId: null, currency: 'USD', asOf: AS_OF, maintainers: ['fixture'], licence: 'project-authored-CC-BY-4.0', taxJurisdiction: 'flat' },
    prices: us.prices!,
    inflation: us.inflation!,
    taxes: { jurisdiction: 'flat', level: 'national', indexBracketsAfterLastYear: false, years: [flatYear(FLAT_FEDERAL_PCT)] },
    socialInsurance: us.socialInsurance!,
    returns: us.returns!,
  };
  const taxed: Pack = {
    meta: { id: 'flatland/taxed', name: 'Fixture flat-tax region', country: 'flatland', region: 'taxed', parentId: 'flatland', currency: 'USD', asOf: AS_OF, maintainers: ['fixture'], licence: 'project-authored-CC-BY-4.0', taxJurisdiction: 'flat-taxed' },
    taxes: { jurisdiction: 'flat-taxed', level: 'subnational', indexBracketsAfterLastYear: false, years: [flatYear(FLAT_STATE_PCT)] },
  };
  const free: Pack = {
    meta: { id: 'flatland/free', name: 'Fixture zero-tax region', country: 'flatland', region: 'free', parentId: 'flatland', currency: 'USD', asOf: AS_OF, maintainers: ['fixture'], licence: 'project-authored-CC-BY-4.0', taxJurisdiction: 'flat-free' },
    taxes: { jurisdiction: 'flat-free', level: 'subnational', indexBracketsAfterLastYear: false, years: [flatYear(0)] },
  };
  return { ...base, flatland, 'flatland/taxed': taxed, 'flatland/free': free };
}

/** The fixture packs with the state's Medicaid fact set: not expanded (the coverage gap) unless asked. */
export function notExpandedPacks(expanded = false): Record<string, Pack> {
  const packs = fixturePacks();
  const ca = packs['us/ca'] as Pack;
  const medicaid = { expanded, ...(expanded ? { adultLimitFplPct: 138 } : {}), source: 'fixture', sourceUrl: 'https://example.org/medicaid', asOf: '2026-11-15', licence: 'gov-open-data' as const };
  packs['us/ca'] = { ...ca, healthcare: { ...ca.healthcare!, medicaid } };
  return packs;
}
