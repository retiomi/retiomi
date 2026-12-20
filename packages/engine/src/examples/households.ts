// Decision 71: eight contract households. Each is a complete plan with no personal numbers, used twice: as a golden
// test that every layer change must reproduce to the cent (packages/engine/test/contract-households.test.ts), and as a
// starting point the app offers ("start from an example"), copied into a new scenario the household then edits.
// Every figure here is made up for the purpose; none describes a real household.

import type { Account, BudgetLine, IncomeStream, Person, Plan, ReturnProfile } from '../model.js';
import { emptyUsPlan, usPlan, US_MODULE_ID, type HealthSegment } from '../modules/us/index.js';

export interface ContractHousehold {
  id: string;
  /** Short name the app shows in its list of examples. */
  title: string;
  /** One plain sentence on who this is and what it is for. */
  summary: string;
  plan: () => Plan;
}

const CREATED_ON = '2026-01-01';

function returns(): ReturnProfile {
  return {
    preset: 'custom',
    perAccount: {
      equity: {
        pessimistic: { nominalMeanPct: 5, deviationPct: 12 },
        expected: { nominalMeanPct: 7, deviationPct: 12 },
        optimistic: { nominalMeanPct: 9, deviationPct: 12 },
      },
      cash: {
        pessimistic: { nominalMeanPct: 3, deviationPct: 0.5 },
        expected: { nominalMeanPct: 3, deviationPct: 0.5 },
        optimistic: { nominalMeanPct: 3, deviationPct: 0.5 },
      },
    },
    equitySharePct: { equity: 70, cash: 0 },
  };
}

function line(id: string, label: string, category: BudgetLine['category'], amount: number, essential: boolean, scope: BudgetLine['scope'] = 'follows-me', start: BudgetLine['start'] = null, end: BudgetLine['end'] = null): BudgetLine {
  return { id, category, label, amount, frequency: 'monthly', essential, deductible: false, start, end, scope };
}

/** A typical monthly budget scaled to `total` dollars a month, in today's dollars. */
function budget(total: number): BudgetLine[] {
  const shares: [string, string, BudgetLine['category'], number, boolean, BudgetLine['scope']][] = [
    ['groceries', 'Groceries', 'groceries', 0.18, true, 'follows-me'],
    ['dining', 'Dining out', 'dining', 0.1, false, 'follows-me'],
    ['utilities', 'Utilities', 'utilities', 0.07, true, 'home'],
    ['transport', 'Transport', 'transport', 0.12, true, 'follows-me'],
    ['insurance', 'Insurance', 'insurance', 0.06, true, 'home'],
    ['leisure', 'Leisure', 'leisure', 0.17, false, 'follows-me'],
    ['travel', 'Travel', 'travel', 0.15, false, 'everywhere'],
    ['gifts', 'Gifts', 'gifts', 0.05, false, 'everywhere'],
    ['other', 'Everything else', 'other', 0.1, false, 'everywhere'],
  ];
  return shares.map(([id, label, cat, share, essential, scope]) => line(id, label, cat, Math.round(total * share), essential, scope));
}

/** A person and, when they have one, the retirement benefit that goes in the US module's section. */
type Member = Person & { benefit?: { piaMonthly: number; claimAge: number } };

function person(id: string, label: string, birthYear: number, birthMonth: number, retire: { year: number; month: number }, pia?: number, claimAge?: number): Member {
  return {
    id,
    label,
    birth: { year: birthYear, month: birthMonth },
    retirement: retire,
    longevityAge: 95,
    ...(pia !== undefined && claimAge !== undefined ? { benefit: { piaMonthly: pia, claimAge } } : {}),
  };
}

function taxable(id: string, label: string, balance: number, basisShare: number): Account {
  return {
    id, label, ownerId: 'joint', taxTreatment: 'taxable', balance, returnKey: 'equity',
    taxable: { costBasis: Math.round(balance * basisShare), turnoverPct: 3, dividendYieldPct: 1.5, qualifiedSharePct: 90 }, contributions: [],
  };
}

function account(id: string, label: string, ownerId: string, taxTreatment: Account['taxTreatment'], balance: number): Account {
  return { id, label, ownerId, taxTreatment, balance, returnKey: taxTreatment === 'cash' ? 'cash' : 'equity', contributions: [] };
}

function work(id: string, ownerId: string, amountPerYear: number, to: { year: number; month: number }): IncomeStream {
  return { id, label: 'Salary', ownerId, kind: 'work', amountPerYear, from: { year: 2026, month: 1 }, to, colaCategory: 'general', taxable: true };
}

/** Marketplace or employer cover before 65, then Medicare with supplement G (priced from the pack where it has a rate). */
function cover(personId: string, before65: 'marketplace' | 'employer', employerUntilAge?: number): HealthSegment[] {
  const out: HealthSegment[] = [];
  if (employerUntilAge !== undefined) {
    out.push({ personId, fromAge: 0, toAge: employerUntilAge, coverage: 'employer', employerPremiumMonthly: 250, employerOopMaxAnnual: 4_000, healthBand: 'good' });
    if (employerUntilAge < 64) out.push({ personId, fromAge: employerUntilAge + 1, toAge: 64, coverage: 'marketplace', tier: 'silver', healthBand: 'good' });
  } else {
    out.push({ personId, fromAge: 0, toAge: 64, coverage: before65, tier: 'silver', healthBand: 'good' });
  }
  out.push({ personId, fromAge: 65, toAge: 130, coverage: 'medicare', medigapLetter: 'G', healthBand: 'good' });
  return out;
}

function base(id: string, name: string, members: Member[], home: string, taxResidence: string): Plan {
  const people = members.map(({ benefit: _benefit, ...p }): Person => p);
  const us = emptyUsPlan(people.length === 2 ? 'marriedJoint' : 'single');
  us.benefits = members.flatMap((m) => (m.benefit ? [{ id: `benefit-${m.id}`, personId: m.id, ...m.benefit }] : []));
  return {
    id,
    name,
    schemaVersion: 2,
    parentId: null,
    createdOn: CREATED_ON,
    household: { people, homeLocationId: home, taxResidence, relocations: [] },
    accounts: [],
    realEstate: [],
    income: [],
    budget: [],
    oneTime: [],
    transfers: [],
    calendar: { patterns: [], overrides: [] },
    itineraries: [],
    modules: { [US_MODULE_ID]: us },
    assumptions: {
      inflationProfile: {
        preset: 'official',
        ratesPct: { general: 2.5, housing: 3, healthcare: 4, food: 2.5, insurance: 3, utilities: 2.5, travel: 3, education: 3, leisure: 2.5, transport: 2.5 },
        benefitColaPct: 2.5,
        housingAppreciationPct: 3.5,
      },
      returnProfile: returns(),
      forecastMode: 'expected',
      displayDollars: 'today',
      deflator: 'general',
      monteCarloPaths: 1000,
      monteCarloSeed: 7,
    },
    withdrawal: { order: ['cash', 'taxable', 'taxDeferred', 'taxFree'], withinTier: 'lowestGrowthFirst' },
    legacy: { amountTodayDollars: 0 },
    ltc: { approach: 'self-fund' },
    decisions: [],
    goals: [],
    packOverrides: [],
  };
}

/** 1. A single person of 45 with $2M taxable, stopping work now: the long taxable bridge. */
function earlyRetiree(): Plan {
  const p = base('example-early-retiree', 'Early retiree, $2M taxable', [person('person-1', 'You', 1981, 4, { year: 2026, month: 6 }, 2_600, 67)], 'us/wa', 'us-wa');
  p.accounts = [taxable('brokerage', 'Brokerage', 2_000_000, 0.6), account('cash', 'Cash', 'joint', 'cash', 60_000), account('ira-1', 'Pretax retirement', 'person-1', 'taxDeferred', 150_000)];
  p.income = [work('work-1', 'person-1', 140_000, { year: 2026, month: 5 })];
  p.budget = budget(5_500);
  usPlan(p).coverage.segments = cover('person-1', 'marketplace');
  p.goals = [{ id: 'goal-stop', statement: 'Stop working this year and live on investments', kind: 'stop-working', priority: 'must', setOn: CREATED_ON, backedBy: [{ entity: 'retirement', id: 'person-1' }] }];
  return p;
}

/** 2. A couple of 55 and 53 with $1.2M tax-deferred, retiring at 60: the conversion window, and the Monte Carlo case. */
function conversionWindow(): Plan {
  const p = base('example-conversion-window', 'Couple retiring at 60, $1.2M pretax', [
    person('person-1', 'Person 1', 1971, 2, { year: 2031, month: 2 }, 3_200, 67),
    person('person-2', 'Person 2', 1973, 9, { year: 2031, month: 2 }, 2_400, 67),
  ], 'us/ca/fremont', 'us-ca');
  p.accounts = [
    account('ira-1', 'Pretax retirement, Person 1', 'person-1', 'taxDeferred', 800_000),
    account('ira-2', 'Pretax retirement, Person 2', 'person-2', 'taxDeferred', 400_000),
    taxable('brokerage', 'Brokerage', 250_000, 0.7),
    account('roth-1', 'Tax free retirement, Person 1', 'person-1', 'taxFree', 60_000),
    account('cash', 'Cash', 'joint', 'cash', 50_000),
  ];
  p.accounts[0]!.contributions = [{ from: { year: 2026, month: 1 }, to: { year: 2031, month: 1 }, amountPerYear: 23_000, inflates: true }];
  p.income = [work('work-1', 'person-1', 190_000, { year: 2031, month: 1 }), work('work-2', 'person-2', 95_000, { year: 2031, month: 1 })];
  p.budget = budget(8_500);
  usPlan(p).coverage.segments = [...cover('person-1', 'marketplace', 59), ...cover('person-2', 'marketplace', 57)];
  // Scheduled conversions in the gap between work and benefits, so the conversion path is pinned: $60k each January
  // 2032-2036 from Person 1's pretax account to their tax-free account, tax paid from the brokerage account.
  p.transfers = [2032, 2033, 2034, 2035, 2036].map((year) => ({
    id: `conversion-${year}`,
    kind: 'conversion' as const,
    fromAccountId: 'ira-1',
    toAccountId: 'roth-1',
    amount: 60_000,
    when: { year, month: 1 },
    taxFromAccountId: 'brokerage',
  }));
  return p;
}

/** 3. A couple of 62 and 60 with $600k, deciding when to claim. */
function claimingAges(): Plan {
  const p = base('example-claiming-ages', 'Couple deciding claiming ages, $600k', [
    person('person-1', 'Person 1', 1964, 5, { year: 2026, month: 6 }, 2_900, 67),
    person('person-2', 'Person 2', 1966, 1, { year: 2026, month: 6 }, 1_700, 62),
  ], 'us/tx', 'us-tx');
  p.accounts = [
    account('ira-1', 'Pretax retirement, Person 1', 'person-1', 'taxDeferred', 380_000),
    account('ira-2', 'Pretax retirement, Person 2', 'person-2', 'taxDeferred', 120_000),
    account('cash', 'Cash', 'joint', 'cash', 100_000),
  ];
  p.income = [work('work-1', 'person-1', 85_000, { year: 2026, month: 5 })];
  p.budget = budget(5_200);
  usPlan(p).coverage.segments = [...cover('person-1', 'marketplace'), ...cover('person-2', 'marketplace')];
  return p;
}

/** 4. A couple of 66 and 64 with $3M and a $1.5M home, selling it in five years and renting. */
function sellTheHome(): Plan {
  const p = base('example-sell-the-home', 'Couple selling the home in five years, $3M', [
    person('person-1', 'Person 1', 1960, 3, { year: 2025, month: 12 }, 3_600, 70),
    person('person-2', 'Person 2', 1962, 8, { year: 2025, month: 12 }, 2_200, 67),
  ], 'us/fl/miami', 'us-fl');
  p.accounts = [
    taxable('brokerage', 'Brokerage', 1_500_000, 0.55),
    account('ira-1', 'Pretax retirement, Person 1', 'person-1', 'taxDeferred', 1_000_000),
    account('roth-1', 'Tax free retirement, Person 2', 'person-2', 'taxFree', 300_000),
    account('cash', 'Cash', 'joint', 'cash', 200_000),
  ];
  p.realEstate = [{
    id: 'home', label: 'Home', locationId: 'us/fl/miami', value: 1_500_000, purchasePrice: 600_000, purchaseDate: { year: 2004, month: 6 }, isPrimaryHome: true,
    insuranceAnnual: 9_000, maintenancePctOfValue: 1,
    plannedSale: { when: { year: 2031, month: 6 }, proceedsToAccountId: 'brokerage', sellingCostPct: 6 },
  }];
  p.budget = [...budget(9_000), line('rent', 'Rent after the sale', 'housing', 4_500, true, 'home', { year: 2031, month: 7 }, null)];
  usPlan(p).coverage.segments = [...cover('person-1', 'marketplace'), ...cover('person-2', 'marketplace')];
  p.goals = [{ id: 'goal-home', statement: 'Sell the house in five years and rent somewhere smaller', kind: 'home', priority: 'must', setOn: CREATED_ON, backedBy: [{ entity: 'realEstate', id: 'home' }, { entity: 'budget', id: 'rent' }] }];
  return p;
}

/** 5. A single person of 70 with an $800k IRA, on Medicare with a supplement. */
function medicareSingle(): Plan {
  const p = base('example-medicare-single', 'Single on Medicare, $800k IRA', [person('person-1', 'You', 1956, 10, { year: 2021, month: 12 }, 2_500, 70)], 'us/fl/tampa', 'us-fl');
  p.accounts = [account('ira-1', 'Pretax retirement', 'person-1', 'taxDeferred', 800_000), account('cash', 'Cash', 'joint', 'cash', 40_000)];
  p.budget = budget(4_200);
  usPlan(p).coverage.segments = cover('person-1', 'marketplace');
  return p;
}

/** 6. A couple in their late 50s moving from California to a state with no income tax. */
function movingStates(): Plan {
  const p = base('example-moving-states', 'Couple moving from California to Nevada', [
    person('person-1', 'Person 1', 1968, 6, { year: 2027, month: 12 }, 3_300, 67),
    person('person-2', 'Person 2', 1969, 11, { year: 2027, month: 12 }, 2_800, 67),
  ], 'us/ca/sf-bay-area', 'us-ca');
  p.household.relocations = [{ id: 'move-nv', when: { year: 2028, month: 7 }, homeLocationId: 'us/nv', taxResidence: 'us-nv', label: 'Move to Nevada' }];
  p.accounts = [
    taxable('brokerage', 'Brokerage', 900_000, 0.6),
    account('ira-1', 'Pretax retirement, Person 1', 'person-1', 'taxDeferred', 1_100_000),
    account('ira-2', 'Pretax retirement, Person 2', 'person-2', 'taxDeferred', 700_000),
    account('cash', 'Cash', 'joint', 'cash', 120_000),
  ];
  p.income = [work('work-1', 'person-1', 220_000, { year: 2027, month: 11 }), work('work-2', 'person-2', 160_000, { year: 2027, month: 11 })];
  p.budget = budget(10_000);
  usPlan(p).coverage.segments = [...cover('person-1', 'marketplace', 59), ...cover('person-2', 'marketplace', 58)];
  p.decisions = [{ id: 'decision-nv', kind: 'location', statement: 'We are moving to Nevada in mid 2028', affects: [{ entity: 'relocations', id: 'move-nv' }], madeOn: CREATED_ON }];
  return p;
}

/** 7. A couple in their early 60s who mean to spend what they have, leaving nothing in particular. Saved well past
 *  their budget ($2.2M), so the budget as written leaves more at 85 than they started with and spend down by an age
 *  has real money to free: the starting point for that card and for `spenddown.explore`. */
function spendToZero(): Plan {
  const p = base('example-spend-to-zero', 'Couple spending it all, early 60s', [
    person('person-1', 'Person 1', 1964, 9, { year: 2026, month: 9 }, 2_700, 67),
    person('person-2', 'Person 2', 1965, 4, { year: 2026, month: 9 }, 2_300, 67),
  ], 'us/tn', 'us-tn');
  p.accounts = [
    taxable('brokerage', 'Brokerage', 800_000, 0.65),
    account('ira-1', 'Pretax retirement, Person 1', 'person-1', 'taxDeferred', 900_000),
    account('ira-2', 'Pretax retirement, Person 2', 'person-2', 'taxDeferred', 400_000),
    account('cash', 'Cash', 'joint', 'cash', 100_000),
  ];
  p.income = [work('work-1', 'person-1', 110_000, { year: 2026, month: 8 }), work('work-2', 'person-2', 70_000, { year: 2026, month: 8 })];
  p.budget = budget(9_500);
  usPlan(p).coverage.segments = [...cover('person-1', 'marketplace'), ...cover('person-2', 'marketplace')];
  p.goals = [{ id: 'goal-spend', statement: 'Spend our money while we can enjoy it and leave nothing in particular', kind: 'lifestyle', priority: 'want', setOn: CREATED_ON, backedBy: [{ entity: 'budget', id: 'leisure' }, { entity: 'budget', id: 'travel' }] }];
  return p;
}

/** 8. A couple of 58 and 57 with a pension. */
function withPension(): Plan {
  const p = base('example-with-pension', 'Couple with a pension, 58 and 57', [
    person('person-1', 'Person 1', 1968, 1, { year: 2028, month: 1 }, 2_100, 67),
    person('person-2', 'Person 2', 1969, 5, { year: 2029, month: 5 }, 2_500, 67),
  ], 'us/fl/orlando', 'us-fl');
  p.accounts = [
    account('ira-2', 'Pretax retirement, Person 2', 'person-2', 'taxDeferred', 450_000),
    taxable('brokerage', 'Brokerage', 200_000, 0.7),
    account('cash', 'Cash', 'joint', 'cash', 60_000),
  ];
  p.income = [
    work('work-1', 'person-1', 105_000, { year: 2027, month: 12 }),
    work('work-2', 'person-2', 90_000, { year: 2029, month: 4 }),
    { id: 'pension-1', label: 'Pension', ownerId: 'person-1', kind: 'pension', amountPerYear: 48_000, from: { year: 2028, month: 1 }, to: null, colaCategory: 'none', taxable: true, survivorPct: 50 },
  ];
  p.budget = budget(6_500);
  usPlan(p).coverage.segments = [...cover('person-1', 'marketplace', 59), ...cover('person-2', 'marketplace', 59)];
  return p;
}

export const CONTRACT_HOUSEHOLDS: readonly ContractHousehold[] = [
  { id: 'early-retiree', title: 'Early retiree, $2M taxable', summary: 'One person of 45 in Washington stopping work this year with $2M in a brokerage account.', plan: earlyRetiree },
  { id: 'conversion-window', title: 'Couple retiring at 60, $1.2M pretax', summary: 'A couple of 55 and 53 in California with most savings tax-deferred, retiring in 2031, converting $60k a year 2032-2036.', plan: conversionWindow },
  { id: 'claiming-ages', title: 'Couple deciding claiming ages, $600k', summary: 'A couple of 62 and 60 in Texas, retiring now, with $600k saved.', plan: claimingAges },
  { id: 'sell-the-home', title: 'Couple selling the home, $3M', summary: 'A retired couple of 66 and 64 in Miami with $3M saved and a $1.5M home they sell in 2031.', plan: sellTheHome },
  { id: 'medicare-single', title: 'Single on Medicare, $800k IRA', summary: 'One person of 70 in Tampa with an $800k IRA, on Medicare with a supplement.', plan: medicareSingle },
  { id: 'moving-states', title: 'Couple moving from California to Nevada', summary: 'A couple in their late 50s in the Bay Area, retiring at the end of 2027 and moving to Nevada in 2028.', plan: movingStates },
  { id: 'spend-to-zero', title: 'Couple spending it all, early 60s', summary: 'A couple of 61 and 62 in Tennessee with $2.2M saved who mean to spend what they have.', plan: spendToZero },
  { id: 'with-pension', title: 'Couple with a pension, 58 and 57', summary: 'A couple in Orlando with a $48k pension from 2028 and modest savings.', plan: withPension },
];

/** A fresh copy of one contract household's plan, or undefined for an unknown id. */
export function contractHousehold(id: string): Plan | undefined {
  return CONTRACT_HOUSEHOLDS.find((h) => h.id === id)?.plan();
}
