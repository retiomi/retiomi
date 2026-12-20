// The example household: the synthetic "Household A" fixture from the build contracts, as the demo's quickest start
// and the E2E seed. test/example.test.ts asserts it equals packages/engine/test/fixtures/household.ts field for field
// apart from the display labels (readable here, ids in the fixture) and the medigap premium override below, so the
// two copies cannot drift in anything the engine computes with.
//
// The shipped US pack carries no supplemental-plan (medigap) rate table yet, so the 65+ segments carry a typed
// premium override; the engine names the override as the basis on its card.

import { emptyUsPlan, US_MODULE_ID, type Account, type BudgetLine, type Plan, type ReturnProfile, type UsPlan } from '@planner/engine';

export const EXAMPLE_MEDIGAP_OVERRIDE_MONTHLY = 200;

export function exampleReturnProfile(): ReturnProfile {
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

function line(id: string, label: string, category: BudgetLine['category'], amount: number, scope: BudgetLine['scope'], essential: boolean): BudgetLine {
  return { id, category, label, amount, frequency: 'monthly', essential, deductible: false, start: null, end: null, scope };
}

export function exampleHousehold(): Plan {
  const accounts: Account[] = [
    {
      id: 'brokerage', label: 'Brokerage', ownerId: 'joint', taxTreatment: 'taxable', balance: 2_400_000, returnKey: 'equity',
      taxable: { costBasis: 1_500_000, turnoverPct: 3, dividendYieldPct: 1.5, qualifiedSharePct: 90 }, contributions: [],
    },
    { id: 'ira-1', label: 'Pretax retirement, Person 1', ownerId: 'person-1', taxTreatment: 'taxDeferred', balance: 900_000, returnKey: 'equity', contributions: [] },
    { id: 'ira-2', label: 'Pretax retirement, Person 2', ownerId: 'person-2', taxTreatment: 'taxDeferred', balance: 600_000, returnKey: 'equity', contributions: [] },
    { id: 'roth-1', label: 'Tax free retirement, Person 1', ownerId: 'person-1', taxTreatment: 'taxFree', balance: 200_000, returnKey: 'equity', contributions: [] },
    { id: 'cash', label: 'Cash', ownerId: 'joint', taxTreatment: 'cash', balance: 150_000, returnKey: 'cash', contributions: [] },
  ];
  const us: UsPlan = {
    version: 1,
    filingStatus: 'marriedJoint',
    benefits: [
      { id: 'benefit-person-1', personId: 'person-1', piaMonthly: 3_400, claimAge: 70 },
      { id: 'benefit-person-2', personId: 'person-2', piaMonthly: 2_900, claimAge: 67 },
    ],
    accountRules: [],
    coverage: {
      segments: [
        { personId: 'person-1', fromAge: 0, toAge: 64, coverage: 'marketplace', tier: 'silver', healthBand: 'good' },
        { personId: 'person-1', fromAge: 65, toAge: 130, coverage: 'medicare', medigapLetter: 'G', healthBand: 'good', medigapPremiumOverrideMonthly: EXAMPLE_MEDIGAP_OVERRIDE_MONTHLY },
        { personId: 'person-2', fromAge: 0, toAge: 64, coverage: 'marketplace', tier: 'silver', healthBand: 'good' },
        { personId: 'person-2', fromAge: 65, toAge: 130, coverage: 'medicare', medigapLetter: 'G', healthBand: 'good', medigapPremiumOverrideMonthly: EXAMPLE_MEDIGAP_OVERRIDE_MONTHLY },
      ],
      assumeEnhancedCreditsExtended: false,
    },
  };
  return {
    id: 'plan-a',
    name: 'Household A',
    schemaVersion: 2,
    parentId: null,
    createdOn: '2026-01-01',
    household: {
      people: [
        { id: 'person-1', label: 'Person 1', birth: { year: 1969, month: 3 }, retirement: { year: 2029, month: 6 }, longevityAge: 95 },
        { id: 'person-2', label: 'Person 2', birth: { year: 1971, month: 7 }, retirement: { year: 2029, month: 6 }, longevityAge: 95 },
      ],
      homeLocationId: 'us/ca/fremont',
      taxResidence: 'us-ca',
      relocations: [],
    },
    accounts,
    realEstate: [
      {
        id: 'home', label: 'Home', locationId: 'us/ca/fremont', value: 1_600_000, purchasePrice: 900_000, purchaseDate: { year: 2012, month: 5 }, isPrimaryHome: true,
        mortgage: { balance: 400_000, ratePct: 3, paymentMonthly: 2_800 }, insuranceAnnual: 2_400, maintenancePctOfValue: 1,
      },
    ],
    income: [
      { id: 'work-1', label: 'Salary, Person 1', ownerId: 'person-1', kind: 'work', amountPerYear: 250_000, from: { year: 2026, month: 1 }, to: { year: 2029, month: 5 }, colaCategory: 'general', taxable: true },
      { id: 'work-2', label: 'Salary, Person 2', ownerId: 'person-2', kind: 'work', amountPerYear: 180_000, from: { year: 2026, month: 1 }, to: { year: 2029, month: 5 }, colaCategory: 'general', taxable: true },
    ],
    budget: [
      line('groceries', 'Groceries', 'groceries', 1_400, 'follows-me', true),
      line('dining', 'Dining out', 'dining', 900, 'follows-me', false),
      line('utilities', 'Utilities', 'utilities', 450, 'home', true),
      line('transport', 'Transport', 'transport', 700, 'follows-me', false),
      line('leisure', 'Leisure', 'leisure', 800, 'follows-me', false),
      line('insurance', 'Insurance', 'insurance', 350, 'home', true),
      line('subscriptions', 'Subscriptions', 'subscriptions', 120, 'everywhere', false),
      line('gifts', 'Gifts', 'gifts', 400, 'everywhere', false),
    ],
    oneTime: [],
    transfers: [],
    calendar: { patterns: [], overrides: [] },
    itineraries: [],
    modules: { [US_MODULE_ID]: us },
    assumptions: {
      inflationProfile: {
        preset: 'official',
        ratesPct: { general: 3, housing: 3, healthcare: 3, food: 3, insurance: 3, utilities: 3, travel: 3, education: 3, leisure: 3, transport: 3 },
        benefitColaPct: 3,
        housingAppreciationPct: 4,
      },
      returnProfile: exampleReturnProfile(),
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
    goals: [
      { id: 'goal-stop', statement: 'Both of us stop working in mid 2029, while we are in our late fifties', kind: 'stop-working', priority: 'must', setOn: '2026-11-01', backedBy: [{ entity: 'retirement', id: 'person-1' }, { entity: 'retirement', id: 'person-2' }] },
      // the example household pays for its travel from the leisure line; the engine fixture has no travel line of its own
      { id: 'goal-travel', statement: 'Travel abroad for a month or two every year while we are healthy', kind: 'travel', priority: 'want', setOn: '2026-11-01', backedBy: [{ entity: 'budget', id: 'leisure' }] },
    ],
    packOverrides: [],
  };
}

/** A plan with nothing filled in yet: the start of a new household. */
export function emptyPlan(id: string, createdOn: string): Plan {
  const ex = exampleHousehold();
  return {
    id,
    name: 'My plan',
    schemaVersion: 2,
    parentId: null,
    createdOn,
    household: { people: [], homeLocationId: 'us/ca/fremont', taxResidence: 'us-ca', relocations: [] },
    accounts: [],
    realEstate: [],
    income: [],
    budget: [],
    oneTime: [],
    transfers: [],
    calendar: { patterns: [], overrides: [] },
    itineraries: [],
    modules: { [US_MODULE_ID]: emptyUsPlan('marriedJoint') },
    assumptions: ex.assumptions,
    withdrawal: ex.withdrawal,
    legacy: { amountTodayDollars: 0 },
    ltc: { approach: 'self-fund' },
    decisions: [],
    goals: [],
    packOverrides: [],
  };
}
