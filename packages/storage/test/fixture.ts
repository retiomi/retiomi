// Synthetic fixture household. Type-only import of the engine's Plan so the fixture
// stays honest about the shape; the storage package itself treats it as an opaque JSON object.
import type { Plan } from '../../engine/src/model.js';

/** A string that appears nowhere else; tests search raw stored bytes for it to prove nothing is plaintext. */
export const DISTINCTIVE = 'Household A brokerage marker 2400000';

export const householdA: Plan = {
  id: 'plan-1',
  name: DISTINCTIVE,
  schemaVersion: 2,
  parentId: null,
  createdOn: '2026-01-15',
  household: {
    people: [
      {
        id: 'person-1',
        label: 'you',
        birth: { year: 1969, month: 3 },
        retirement: { year: 2029, month: 6 },
        longevityAge: 95,
      },
      {
        id: 'person-2',
        label: 'spouse',
        birth: { year: 1971, month: 7 },
        retirement: { year: 2029, month: 6 },
        longevityAge: 95,
      },
    ],
    homeLocationId: 'us/ca/fremont',
    taxResidence: 'us-ca',
    relocations: [],
  },
  accounts: [
    {
      id: 'brokerage',
      label: 'brokerage',
      ownerId: 'joint',
      taxTreatment: 'taxable',
      balance: 2_400_000,
      taxable: { costBasis: 1_500_000, turnoverPct: 3, dividendYieldPct: 1.5, qualifiedSharePct: 90 },
      contributions: [],
    },
    { id: 'ira-1', label: 'ira-1', ownerId: 'person-1', taxTreatment: 'taxDeferred', balance: 900_000, contributions: [] },
    { id: 'ira-2', label: 'ira-2', ownerId: 'person-2', taxTreatment: 'taxDeferred', balance: 600_000, contributions: [] },
    { id: 'roth-1', label: 'roth-1', ownerId: 'person-1', taxTreatment: 'taxFree', balance: 200_000, contributions: [] },
    { id: 'cash', label: 'cash', ownerId: 'joint', taxTreatment: 'cash', balance: 150_000, contributions: [] },
  ],
  realEstate: [
    {
      id: 'home',
      label: 'home',
      locationId: 'us/ca/fremont',
      value: 1_600_000,
      purchasePrice: 900_000,
      purchaseDate: { year: 2012, month: 5 },
      isPrimaryHome: true,
      mortgage: { balance: 400_000, ratePct: 3, paymentMonthly: 2800 },
      insuranceAnnual: 2400,
      maintenancePctOfValue: 1,
    },
  ],
  income: [
    { id: 'work-1', label: 'work', ownerId: 'person-1', kind: 'work', amountPerYear: 250_000, from: { year: 2026, month: 1 }, to: { year: 2029, month: 6 }, colaCategory: 'general', taxable: true },
    { id: 'work-2', label: 'work', ownerId: 'person-2', kind: 'work', amountPerYear: 180_000, from: { year: 2026, month: 1 }, to: { year: 2029, month: 6 }, colaCategory: 'general', taxable: true },
  ],
  budget: [
    { id: 'b-groceries', category: 'groceries', label: 'groceries', amount: 1400, frequency: 'monthly', essential: true, deductible: false, start: null, end: null, scope: 'follows-me' },
    { id: 'b-dining', category: 'dining', label: 'dining', amount: 900, frequency: 'monthly', essential: false, deductible: false, start: null, end: null, scope: 'follows-me' },
    { id: 'b-utilities', category: 'utilities', label: 'utilities', amount: 450, frequency: 'monthly', essential: true, deductible: false, start: null, end: null, scope: 'home' },
    { id: 'b-transport', category: 'transport', label: 'transport', amount: 700, frequency: 'monthly', essential: false, deductible: false, start: null, end: null, scope: 'follows-me' },
    { id: 'b-leisure', category: 'leisure', label: 'leisure', amount: 800, frequency: 'monthly', essential: false, deductible: false, start: null, end: null, scope: 'follows-me' },
    { id: 'b-insurance', category: 'insurance', label: 'insurance', amount: 350, frequency: 'monthly', essential: true, deductible: false, start: null, end: null, scope: 'home' },
    { id: 'b-subscriptions', category: 'subscriptions', label: 'subscriptions', amount: 120, frequency: 'monthly', essential: false, deductible: false, start: null, end: null, scope: 'everywhere' },
    { id: 'b-gifts', category: 'gifts', label: 'gifts', amount: 400, frequency: 'monthly', essential: false, deductible: false, start: null, end: null, scope: 'everywhere' },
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
        { id: 'benefit-person-1', personId: 'person-1', piaMonthly: 3400, claimAge: 70 },
        { id: 'benefit-person-2', personId: 'person-2', piaMonthly: 2900, claimAge: 67 },
      ],
      accountRules: [],
      coverage: { segments: [], assumeEnhancedCreditsExtended: false },
    },
  },
  assumptions: {
    inflationProfile: {
      preset: 'official',
      ratesPct: { general: 3, housing: 3, healthcare: 3, food: 3, insurance: 3, utilities: 3, travel: 3, education: 3, leisure: 3, transport: 3 },
      benefitColaPct: 3,
      housingAppreciationPct: 3,
    },
    returnProfile: {
      preset: 'reference',
      perAccount: {
        brokerage: { pessimistic: { nominalMeanPct: 5.5, deviationPct: 12 }, expected: { nominalMeanPct: 7.5, deviationPct: 12 }, optimistic: { nominalMeanPct: 9.5, deviationPct: 12 } },
        cash: { pessimistic: { nominalMeanPct: 3, deviationPct: 0.5 }, expected: { nominalMeanPct: 3, deviationPct: 0.5 }, optimistic: { nominalMeanPct: 3, deviationPct: 0.5 } },
      },
      equitySharePct: { brokerage: 80, 'ira-1': 80, 'ira-2': 80, 'roth-1': 80, cash: 0 },
    },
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

/** The shape the app stores: the plan plus memory and decisions. The vault is generic; this is one example. */
export interface StoredHousehold {
  plan: Plan;
  memory: { key: string; value: string }[];
}

export const stored: StoredHousehold = { plan: householdA, memory: [{ key: 'tone', value: 'brief' }] };

export const utf8 = new TextEncoder();
export const FAST = { iterations: 1000 }; // tests that derive many keys; the default stays 600,000
