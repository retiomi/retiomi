// Synthetic fixture household from the build contracts, plus a simple one-person household for the golden ledger.

import { DEFAULT_INCOME_CEILING, emptyUsPlan, usPlan, type Account, type BudgetLine, type HealthSegment, type Plan, type ReturnProfile, type WithdrawalPolicy } from '../../src/index.js';

export function fixtureReturnProfile(): ReturnProfile {
  return {
    preset: 'custom',
    perAccount: {
      equity: {
        pessimistic: { nominalMeanPct: 5.5, deviationPct: 12 },
        expected: { nominalMeanPct: 7.5, deviationPct: 12 },
        optimistic: { nominalMeanPct: 9.5, deviationPct: 12 },
      },
      cash: {
        pessimistic: { nominalMeanPct: 3.0, deviationPct: 0.5 },
        expected: { nominalMeanPct: 3.0, deviationPct: 0.5 },
        optimistic: { nominalMeanPct: 3.0, deviationPct: 0.5 },
      },
    },
    equitySharePct: { equity: 80, cash: 0 },
  };
}

function line(id: string, category: BudgetLine['category'], amount: number, scope: BudgetLine['scope'], essential: boolean): BudgetLine {
  return { id, category, label: id, amount, frequency: 'monthly', essential, deductible: false, start: null, end: null, scope };
}

export function fixtureHousehold(): Plan {
  const accounts: Account[] = [
    {
      id: 'brokerage', label: 'brokerage', ownerId: 'joint', taxTreatment: 'taxable', balance: 2_400_000, returnKey: 'equity',
      taxable: { costBasis: 1_500_000, turnoverPct: 3, dividendYieldPct: 1.5, qualifiedSharePct: 90 }, contributions: [],
    },
    { id: 'ira-1', label: 'ira-1', ownerId: 'person-1', taxTreatment: 'taxDeferred', balance: 900_000, returnKey: 'equity', contributions: [] },
    { id: 'ira-2', label: 'ira-2', ownerId: 'person-2', taxTreatment: 'taxDeferred', balance: 600_000, returnKey: 'equity', contributions: [] },
    { id: 'roth-1', label: 'roth-1', ownerId: 'person-1', taxTreatment: 'taxFree', balance: 200_000, returnKey: 'equity', contributions: [] },
    { id: 'cash', label: 'cash', ownerId: 'joint', taxTreatment: 'cash', balance: 150_000, returnKey: 'cash', contributions: [] },
  ];
  return {
    id: 'plan-a',
    name: 'Household A',
    schemaVersion: 2,
    parentId: null,
    createdOn: '2026-01-01',
    household: {
      people: [
        { id: 'person-1', label: 'person-1', birth: { year: 1969, month: 3 }, retirement: { year: 2029, month: 6 }, longevityAge: 95 },
        { id: 'person-2', label: 'person-2', birth: { year: 1971, month: 7 }, retirement: { year: 2029, month: 6 }, longevityAge: 95 },
      ],
      homeLocationId: 'us/ca/fremont',
      taxResidence: 'us-ca',
      relocations: [],
    },
    accounts,
    realEstate: [
      {
        id: 'home', label: 'home', locationId: 'us/ca/fremont', value: 1_600_000, purchasePrice: 900_000, purchaseDate: { year: 2012, month: 5 }, isPrimaryHome: true,
        mortgage: { balance: 400_000, ratePct: 3, paymentMonthly: 2_800 }, insuranceAnnual: 2_400, maintenancePctOfValue: 1,
      },
    ],
    income: [
      { id: 'work-1', label: 'work-1', ownerId: 'person-1', kind: 'work', amountPerYear: 250_000, from: { year: 2026, month: 1 }, to: { year: 2029, month: 5 }, colaCategory: 'general', taxable: true },
      { id: 'work-2', label: 'work-2', ownerId: 'person-2', kind: 'work', amountPerYear: 180_000, from: { year: 2026, month: 1 }, to: { year: 2029, month: 5 }, colaCategory: 'general', taxable: true },
    ],
    budget: [
      line('groceries', 'groceries', 1_400, 'follows-me', true),
      line('dining', 'dining', 900, 'follows-me', false),
      line('utilities', 'utilities', 450, 'home', true),
      line('transport', 'transport', 700, 'follows-me', false),
      line('leisure', 'leisure', 800, 'follows-me', false),
      line('insurance', 'insurance', 350, 'home', true),
      line('subscriptions', 'subscriptions', 120, 'everywhere', false),
      line('gifts', 'gifts', 400, 'everywhere', false),
    ],
    oneTime: [],
    transfers: [],
    calendar: { patterns: [], overrides: [] },
    itineraries: [],
    modules: {
      us: {
        version: 1,
        filingStatus: 'marriedJoint',
        benefits: [
          { id: 'benefit-person-1', personId: 'person-1', piaMonthly: 3_400, claimAge: 70 },
          { id: 'benefit-person-2', personId: 'person-2', piaMonthly: 2_900, claimAge: 67 },
        ],
        accountRules: [],
        coverage: {
          segments: ['person-1', 'person-2'].flatMap((personId): HealthSegment[] => [
            // a usual care cost the household typed, so the tests that pin whole-plan figures do not move with the age default
            { personId, fromAge: 0, toAge: 64, coverage: 'marketplace', tier: 'silver', oopOverrideAnnual: 1_440 },
            { personId, fromAge: 65, toAge: 130, coverage: 'medicare', medigapLetter: 'G', oopOverrideAnnual: 1_440 },
          ]),
          assumeEnhancedCreditsExtended: false,
        },
      },
    },
    assumptions: {
      inflationProfile: {
        preset: 'official',
        ratesPct: { general: 3, housing: 3, healthcare: 3, food: 3, insurance: 3, utilities: 3, travel: 3, education: 3, leisure: 3, transport: 3 },
        benefitColaPct: 3,
        housingAppreciationPct: 4,
      },
      returnProfile: fixtureReturnProfile(),
      forecastMode: 'expected',
      displayDollars: 'today',
      deflator: 'general',
      monteCarloPaths: 1000,
      monteCarloSeed: 42,
    },
    withdrawal: { order: ['cash', 'taxable', 'taxDeferred', 'taxFree'], withinTier: 'lowestGrowthFirst' },
    legacy: { amountTodayDollars: 0 },
    ltc: { approach: 'self-fund' },
    decisions: [],
    packOverrides: [],
  };
}

/**
 * One person, one taxable account (plus the required zero-return cash account the ledger flows through), a flat
 * everywhere budget, a flat taxable pension, no healthcare, no real estate. The golden ledger reproduces it by hand.
 */
export function simpleHousehold(longevityAge: number): Plan {
  const base = fixtureHousehold();
  return {
    ...base,
    id: 'plan-simple',
    name: 'Household S',
    household: {
      people: [{ id: 'person-1', label: 'person-1', birth: { year: 1966, month: 1 }, retirement: { year: 2025, month: 12 }, longevityAge }],
      homeLocationId: 'us/ca/fremont',
      taxResidence: 'us-ca',
      relocations: [],
    },
    accounts: [
      {
        id: 'taxable', label: 'taxable', ownerId: 'person-1', taxTreatment: 'taxable', balance: 1_000_000, returnKey: 'equity',
        taxable: { costBasis: 200_000, turnoverPct: 0, dividendYieldPct: 0, qualifiedSharePct: 0 }, contributions: [],
      },
      { id: 'cash', label: 'cash', ownerId: 'person-1', taxTreatment: 'cash', balance: 0, returnKey: 'zero', contributions: [] },
    ],
    realEstate: [],
    income: [{ id: 'pension', label: 'pension', ownerId: 'person-1', kind: 'pension', amountPerYear: 60_000, from: { year: 2026, month: 1 }, to: null, colaCategory: 'none', taxable: true }],
    budget: [line('living', 'other', 4_000, 'everywhere', true)],
    modules: { us: emptyUsPlan('single') },
    assumptions: {
      ...base.assumptions,
      returnProfile: {
        preset: 'custom',
        perAccount: {
          equity: { pessimistic: { nominalMeanPct: 6, deviationPct: 10 }, expected: { nominalMeanPct: 6, deviationPct: 10 }, optimistic: { nominalMeanPct: 6, deviationPct: 10 } },
          zero: { pessimistic: { nominalMeanPct: 0, deviationPct: 0 }, expected: { nominalMeanPct: 0, deviationPct: 0 }, optimistic: { nominalMeanPct: 0, deviationPct: 0 } },
        },
      },
    },
  };
}

/**
 * A retired couple (same birth dates as the fixture) with modest income on the marketplace with the enhanced
 * credits assumed extended, so their expected contribution is zero and the credit equals the benchmark until a
 * taxable withdrawal pushes income up. Used for the income-coupling and conversion-credit tests.
 */
export function lowIncomeCouple(): Plan {
  const base = fixtureHousehold();
  return {
    ...base,
    id: 'plan-low',
    name: 'Household L',
    household: {
      ...base.household,
      people: base.household.people.map((p) => ({ ...p, retirement: { year: 2025, month: 12 } })),
    },
    accounts: [
      {
        id: 'brokerage', label: 'brokerage', ownerId: 'joint', taxTreatment: 'taxable', balance: 600_000, returnKey: 'equity',
        taxable: { costBasis: 500_000, turnoverPct: 0, dividendYieldPct: 1, qualifiedSharePct: 100 }, contributions: [],
      },
      { id: 'ira-1', label: 'ira-1', ownerId: 'person-1', taxTreatment: 'taxDeferred', balance: 1_000_000, returnKey: 'equity', contributions: [] },
      { id: 'roth-1', label: 'roth-1', ownerId: 'person-1', taxTreatment: 'taxFree', balance: 500_000, returnKey: 'equity', contributions: [] },
      { id: 'cash', label: 'cash', ownerId: 'joint', taxTreatment: 'cash', balance: 400_000, returnKey: 'cash', contributions: [] },
    ],
    realEstate: [],
    // a small pension keeps the couple between 100% and 150% of the poverty guideline: over the line where the credit starts (Decision 92), under the one where a contribution begins
    income: [{ id: 'pension', label: 'pension', ownerId: 'person-1', kind: 'pension', amountPerYear: 14_000, from: { year: 2026, month: 1 }, to: null, colaCategory: 'general', taxable: true }],
    budget: [line('living', 'other', 2_000, 'everywhere', true)],
    modules: { us: { ...usPlan(base), benefits: [], coverage: { ...usPlan(base).coverage, assumeEnhancedCreditsExtended: true } } },
  };
}

/** The plan with no healthcare segments, for tests that isolate tax and account arithmetic from premiums. */
export function noHealthcare(plan: Plan): Plan {
  return { ...plan, modules: { us: { ...usPlan(plan), coverage: { segments: [], assumeEnhancedCreditsExtended: false } } } };
}

type CeilingPolicy = Extract<WithdrawalPolicy, { kind: 'incomeCeiling' }>;

/** An account whose balance does not grow, so every dollar that moves in a test is the engine's doing. */
export function flatAccount(id: string, taxTreatment: Account['taxTreatment'], balance: number, ownerId = 'person-1'): Account {
  return { id, label: id, ownerId, taxTreatment, balance, returnKey: 'flat', contributions: [] };
}

/** The plan with one withdrawal phase from the start: the income ceiling with this policy. */
export function withCeilingPolicy(plan: Plan, policy: CeilingPolicy): Plan {
  return { ...plan, strategy: { withdrawal: [{ id: 'ceiling', start: { kind: 'start' }, policy }] } };
}

/**
 * Decision 107's household: one person aged 60 in the first year, retired, on marketplace cover until 65, living on
 * cash, with one tax-deferred and one tax-free account and no other income. Nothing grows. The income ceiling runs
 * at its defaults from the start, so with no Medicaid expansion every marketplace year would end under the line
 * where the premium credit starts.
 */
export function floorHousehold(over: { accounts?: Account[]; policy?: CeilingPolicy; birthYear?: number } = {}): Plan {
  const b = fixtureHousehold();
  const us = usPlan(b);
  const flat = { nominalMeanPct: 0, deviationPct: 0 };
  return withCeilingPolicy(
    {
      ...b,
      id: 'plan-h',
      household: { ...b.household, people: [{ ...b.household.people[0]!, birth: { year: over.birthYear ?? 1966, month: 1 }, retirement: { year: 2025, month: 12 } }] },
      accounts: over.accounts ?? [flatAccount('ira', 'taxDeferred', 500_000), flatAccount('roth', 'taxFree', 100_000), flatAccount('cash', 'cash', 300_000)],
      realEstate: [],
      income: [],
      budget: b.budget.slice(0, 1).map((l) => ({ ...l, amount: 1_500, scope: 'everywhere' as const })),
      assumptions: { ...b.assumptions, returnProfile: { ...b.assumptions.returnProfile, perAccount: { ...b.assumptions.returnProfile.perAccount, flat: { pessimistic: flat, expected: flat, optimistic: flat } } } },
      modules: { us: { ...us, filingStatus: 'single', benefits: [], accountRules: [], coverage: { segments: us.coverage.segments.filter((s) => s.personId === 'person-1'), assumeEnhancedCreditsExtended: false } } },
    },
    over.policy ?? { ...DEFAULT_INCOME_CEILING },
  );
}

/** The plan with a usual care cost typed on every coverage row. These scenario tests were tuned on a household whose
 *  care was 862 a year for each person; typing it keeps the scenario they assert, whatever the age default in the
 *  shipped packs becomes at its next refresh. */
export function withTypedCare(plan: Plan, annual = 862): Plan {
  for (const seg of usPlan(plan).coverage.segments) seg.oopOverrideAnnual = annual;
  return plan;
}
