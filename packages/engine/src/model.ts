// The plan model. Spec: docs/retirement-planner-spec.md D3 (first-class additions) plus the conventional
// entities. Amounts are home-location, today's currency (Decision 5). Dates are { year, month } integers,
// month 1..12. Rates are percent per year unless a name says otherwise.

import type { InflationCategory } from '@planner/packs';

export type Id = string;

export interface YearMonth {
  year: number;
  month: number; // 1..12
}

export type TaxTreatment = 'taxable' | 'taxDeferred' | 'taxFree' | 'cash';

export type BudgetCategory =
  | 'housing'
  | 'utilities'
  | 'groceries'
  | 'dining'
  | 'transport'
  | 'healthcare'
  | 'insurance'
  | 'leisure'
  | 'travel'
  | 'education'
  | 'gifts'
  | 'subscriptions'
  | 'familySupport'
  | 'other';

/** Which pack inflation category each budget category compounds with. Every category maps to exactly one. */
export const BUDGET_TO_INFLATION: Record<BudgetCategory, InflationCategory> = {
  housing: 'housing',
  utilities: 'utilities',
  groceries: 'food',
  dining: 'food',
  transport: 'transport',
  healthcare: 'healthcare',
  insurance: 'insurance',
  leisure: 'leisure',
  travel: 'travel',
  education: 'education',
  gifts: 'general',
  subscriptions: 'general',
  familySupport: 'general',
  other: 'general',
};

export type BudgetScope = 'home' | 'follows-me' | 'everywhere';

export interface Person {
  id: Id;
  label: string; // "you", "spouse", or a nickname; never a legal name is required
  birth: YearMonth;
  retirement: YearMonth;
  longevityAge: number;
  healthProfile?: HealthProfile;
}

export interface Household {
  people: Person[]; // 1..2
  homeLocationId: string; // pack id, e.g. "us/ca/fremont"
  taxResidence: string; // tax jurisdiction id, e.g. "us-ca"; overridden by relocations from their year
  /** Tax residence and home changes over time. Sorted by date. */
  relocations: Relocation[];
}

export interface Relocation {
  id: Id;
  when: YearMonth;
  homeLocationId: string;
  taxResidence: string;
  label?: string;
}

export interface Contribution {
  from: YearMonth;
  to: YearMonth | null;
  amountPerYear: number;
  employerMatchPerYear?: number;
  inflates: boolean; // grows with general inflation
}

export interface Account {
  id: Id;
  label: string;
  ownerId: Id | 'joint';
  taxTreatment: TaxTreatment;
  balance: number;
  /** Key into ReturnProfile.perAccount; defaults to the account id. */
  returnKey?: string;
  /** Taxable accounts only (D3). */
  taxable?: {
    costBasis: number;
    turnoverPct: number; // share of the account sold each year for rebalancing or spending beyond need
    dividendYieldPct: number; // part of the nominal return paid as distributions
    qualifiedSharePct: number; // share of dividends taxed at capital-gains rates
    /** Share of distributions that is interest free of national income tax, taken out first (Decision 92); 0 when absent. */
    taxExemptSharePct?: number;
  };
  contributions: Contribution[];
  /** Lower comes first within its tax tier when the withdrawal strategy says "custom". */
  withdrawalRank?: number;
}

export interface Mortgage {
  balance: number;
  ratePct: number;
  paymentMonthly: number;
  /** Years left on the loan, when the household gave those instead of the payment: the payment is then derived from
   *  the balance, the rate and these years (resolveMortgageEntries, issue 42). */
  termYearsLeft?: number;
  /** Extra principal paid each month on top of the payment (Decision 75); none when absent. */
  extraMonthly?: number;
  /** Payment covers principal and interest only; taxes and insurance are their own lines. */
  endDate?: YearMonth;
}

/** Debts other than a mortgage (Decision 75); a mortgage stays on its property. */
export const DEBT_KINDS = ['creditCard', 'auto', 'student', 'homeEquity', 'personal', 'medical', 'other'] as const;
export type DebtKind = (typeof DEBT_KINDS)[number];

export interface Debt {
  id: Id;
  label: string;
  kind: DebtKind;
  /** Owed today. */
  balance: number;
  /** Yearly interest rate, percent. */
  ratePct: number;
  /** The regular monthly payment. A payment below the month's interest pays the interest only and the balance stays. */
  paymentMonthly: number;
  /** Extra principal paid each month on top of the payment; none when absent. */
  extraMonthly?: number;
  /** One payment toward this debt from cash in a given month, capped at what is owed then. */
  lumpSum?: { amount: number; when: YearMonth };
}

export interface RealEstate {
  id: Id;
  label: string;
  locationId: string;
  value: number;
  /** What was paid. Not given (issue 90): property tax is assessed on market value, and a sale's gain is measured from
   *  `value`, with a warning naming the home. */
  purchasePrice?: number;
  purchaseDate?: YearMonth;
  isPrimaryHome: boolean;
  mortgage?: Mortgage;
  propertyTaxAnnual?: number; // overrides the pack rule when set
  insuranceAnnual?: number;
  maintenancePctOfValue?: number;
  appreciationCategory?: InflationCategory; // default "housing"
  rentalIncomeAnnual?: number;
  /** A home not yet owned, bought on a date (Decision 87). Until then it is not the household's: no value in net
   *  worth and no costs. `value` is what it is worth today and grows like a held property, so the price paid is its
   *  value in the purchase month; `purchasePrice` and `purchaseDate` are not read, and `mortgage` must be absent (the
   *  loan is `loan` here). The price less the loan, plus closing costs, comes from `fromAccountId`. */
  plannedPurchase?: {
    when: YearMonth;
    fromAccountId: Id;
    /** Buying costs as a percent of the price; spent as housing in that month. */
    closingCostPct?: number;
    /** A loan for part of the price: its share of the price, its rate and its term, paid monthly from the purchase. */
    loan?: { sharePct: number; ratePct: number; termYears: number };
  };
  plannedSale?: {
    when: YearMonth;
    proceedsToAccountId: Id;
    sellingCostPct: number;
    /** Capital-gain exclusion for a primary home, applied by the engine from the tax rules; override here if needed. */
    gainExclusionOverride?: number;
  };
}

/** selfEmployment (Decision 99): a yearly net profit owned by one person, ordinary income; its tax is country law. */
export type IncomeKind = 'work' | 'selfEmployment' | 'pension' | 'annuity' | 'passive' | 'windfall' | 'rental' | 'other';

export interface IncomeStream {
  id: Id;
  label: string;
  ownerId: Id | 'joint';
  kind: IncomeKind;
  amountPerYear: number; // windfall: the one-time amount, paid at `from`
  /** How the household gave the amount; "month" means amountPerYear is derived from amountPerMonth (resolveIncomeEntries). */
  amountBasis?: 'year' | 'month';
  /** The amount as given per month; amountPerYear is twelve times it. */
  amountPerMonth?: number;
  from: YearMonth;
  /** How the household gave the start; "age" means `from` is derived from the owner's birth and fromAge. */
  startBasis?: 'date' | 'age';
  /** The owner's age when the stream starts, in years with a fraction for months: 59.5 is 59 years and 6 months. */
  fromAge?: number;
  to: YearMonth | null;
  colaCategory: InflationCategory | 'none';
  taxable: boolean;
  /** Pension/annuity: share continuing to the survivor after the owner's death. */
  survivorPct?: number;
  /** Pension/annuity (Decision 86): a set yearly rise instead of an inflation category: the amount is the first
   *  year's and rises by this percent each January after the start year. Wins over colaCategory. */
  colaFixedPct?: number;
  /** Pension/annuity (Decision 86): the share of each payment that is taxable when part of it returns money paid in
   *  after tax; 100 when absent. Read only when `taxable`. */
  taxablePct?: number;
  /** Pension (Decision 86): the lump sum the plan offers instead of the income, in the dollars of the start date;
   *  the election lever prices this offer, and an estimate only when it is absent. */
  lumpSumOffer?: number;
  /** Where the money lands if not spent; default: the household's cash account or the first taxable account. */
  toAccountId?: Id;
}

export interface BudgetLine {
  id: Id;
  category: BudgetCategory;
  label: string;
  amount: number;
  frequency: 'monthly' | 'yearly';
  essential: boolean;
  deductible: boolean;
  start: YearMonth | null;
  end: YearMonth | null;
  scope: BudgetScope;
  /** Marked as a household decision: never offered as a spending cut (Decision 38). */
  decisionId?: Id;
}

export interface OneTimeExpense {
  id: Id;
  label: string;
  amount: number;
  when: YearMonth;
  category: BudgetCategory;
  fromAccountId?: Id;
  deductible?: boolean;
}

export type TransferKind = 'conversion' | 'transfer';

export interface Transfer {
  id: Id;
  kind: TransferKind;
  fromAccountId: Id;
  toAccountId: Id;
  amount: number;
  when: YearMonth;
  /** Conversion: the account that pays the tax. Default: the household's first taxable account. */
  taxFromAccountId?: Id;
  label?: string;
  /** Set when a fill-to-bracket card created it (Decision 34). */
  generatedBy?: { helper: 'fill-to-bracket'; bracketTopPct: number; /** Decision 103; absent means none. */ limit?: 'medicare' | 'marketplace' };
}

export interface Pattern {
  id: Id;
  fromYear: number;
  toYear: number | null;
  segments: Segment[];
}

export interface Segment {
  startMonth: number; // 1..12 inclusive
  endMonth: number; // 1..12 inclusive, may wrap (11..2)
  locationId: string;
  housing: 'own-home' | 'rent' | 'included' | 'itinerary';
  rentPerMonth?: number;
  itineraryId?: Id;
  decisionId?: Id;
}

export interface ResidenceCalendar {
  patterns: Pattern[];
  /** Year-specific overrides replace the pattern for that year entirely. */
  overrides: { year: number; segments: Segment[] }[];
}

export interface Leg {
  locationId: string;
  nights: number;
  lodgingPerNight: number;
  dailySpend: Partial<Record<BudgetCategory, number>>;
  transportToNext: number;
  notes?: string;
}

export interface Itinerary {
  id: Id;
  label: string;
  legs: Leg[];
  recurrence: 'once' | 'annual' | 'everyNYears';
  everyN?: number;
  firstYear: number;
  lastYear: number | null;
  style?: 'hostel' | 'mid-range' | 'premium';
  decisionId?: Id;
}

/** Private. Used only by the healthcare estimator; sent to the model only in the interview turn. */
export interface HealthProfile {
  conditions: string[];
  familyHistory: string[];
  medications: number;
  smoker: boolean;
  bmiBand: 'under' | 'normal' | 'over' | 'obese';
  activity: 'low' | 'moderate' | 'high';
  careFrequency: 'rarely' | 'yearly' | 'quarterly' | 'monthly';
}

export interface EstimateBasis {
  estimator: string;
  answers: Record<string, string | number | boolean>;
  rows: { packId: string; path: string; asOf: string }[];
  confidence: 'low' | 'medium' | 'high';
  low?: number;
  expected?: number;
  high?: number;
}

export type ForecastBand = 'pessimistic' | 'expected' | 'optimistic';

export interface BandRates {
  nominalMeanPct: number;
  deviationPct: number;
}

export interface ReturnProfile {
  preset: 'reference' | 'custom';
  /** Per account (by returnKey) per band. Stored per scenario, never account-wide (Decision 32). */
  perAccount: Record<string, Record<ForecastBand, BandRates>>;
  /** Equity share used to derive the rates from the reference table when preset = reference. */
  equitySharePct?: Record<string, number>;
}

export interface InflationProfile {
  preset: 'lived' | 'official' | 'custom';
  ratesPct: Record<InflationCategory, number>;
  benefitColaPct: number;
  housingAppreciationPct: number;
}

export interface Assumptions {
  inflationProfile: InflationProfile;
  returnProfile: ReturnProfile;
  forecastMode: ForecastBand;
  displayDollars: 'today'; // fixed (Decision 37)
  /** Second deflator the UI may show beside the general one (D5). */
  deflator: 'general' | 'lived';
  monteCarloPaths: number; // 1000
  monteCarloSeed: number;
  /** The income tax rate the heirs pay on an inherited tax-deferred balance, 0 to 50; absent reads 24 (Decision 102). */
  heirsTaxRatePct?: number;
}

export interface WithdrawalStrategy {
  order: TaxTreatment[]; // default cash, taxable, taxDeferred, taxFree (income is always first)
  withinTier: 'lowestGrowthFirst' | 'custom';
}

/** When a strategy phase starts (Decision 67): the plan's first year, a date, a person's age, or a person's retirement.
 *  A start falling in January begins its phase that January; one later in the year begins it the following January. */
export type PhaseStart =
  | { kind: 'start' }
  | { kind: 'date'; at: YearMonth }
  | { kind: 'age'; personId: Id; age: number }
  | { kind: 'retirement'; personId: Id };

export interface StrategyPhase<P> {
  id: Id;
  start: PhaseStart;
  policy: P;
}

/** The withdrawal slot: today's tax-treatment order, every non-cash account in proportion to its balance, or the
 *  bracket fill. */
/** bracket: tax-deferred savings first, up to the top of the named national bracket each year (taxable income as the
 *  tax return counts it), then the tax order (Decision 78). */
/** The withdrawal slot. An income ceiling (Decision 88) holds, in each year the household buys marketplace cover, the
 *  income the premium credit is tested on at or under fplPct percent of the poverty level less marginToday (today's
 *  dollars): tax-deferred money pays for spending first up to the ceiling, then cash, taxable and tax-free money,
 *  tax-deferred again only when nothing else is left; in other years it is the tax order. */
export type WithdrawalPolicy =
  | { kind: 'order' }
  | { kind: 'proportional' }
  | { kind: 'bracket'; bracketTopPct: number }
  /** climb (Decision 107): in a marketplace year the ceiling holds, lift income over the line where the credit starts
   *  by moving tax-deferred money in December; on when absent. climbMarginPct: how far over the line to aim, as a
   *  percent of the line; 2 when absent, 0 to 25. */
  | { kind: 'incomeCeiling'; fplPct: number; marginToday: number; climb?: boolean; climbMarginPct?: number };

/** How far over the line where the premium credit starts the climb aims when the policy does not say (Decision 107). */
export const DEFAULT_CLIMB_MARGIN_PCT = 2;
/** The most the climb's margin may be, % of the line; the least is 0. */
export const MAX_CLIMB_MARGIN_PCT = 25;

/** The spending slot: today's budget, or guardrails on the optional (non-essential) lines. Guardrails compare each
 *  year's withdrawal rate with the rate of the phase's first year that drew on savings: above it by more than
 *  upperPct, the optional lines are cut by cutPct from the next January, never below 100 − maxCutPct percent; below
 *  it by more than lowerPct, they are raised by raisePct, never above 100 + maxRaisePct percent. */
export type SpendingPolicy =
  | { kind: 'budget' }
  | { kind: 'guardrails'; upperPct: number; lowerPct: number; cutPct: number; raisePct: number; maxCutPct: number; maxRaisePct: number }
  /** Spend down to a floor by an age (Decisions 70 and 83): each January the optional lines are raised so that, at
   *  the band's expected return, savings reach floorToday (today's dollars) at the end of the December of the year
   *  the person reaches the age, the extra level in today's dollars across the years left; never below the budget,
   *  and the budget as written after that year. With a guardrail (Decision 85), a January on which savings
   *  are more than triggerPct short of what the budget and the floor need cuts the optional lines by cutPct from the
   *  year before's level (100 at most), never below 100 − maxCutPct percent; after a cut, a January with no
   *  shortfall raises them by the same step back to 100 before any extra is spent. */
  | { kind: 'target'; personId: Id; age: number; floorToday: number; guardrail?: SpendDownGuardrail };

/** The downside of a spend-down (Decision 85): how short savings may fall before a cut, the step, and the lowest level. */
export interface SpendDownGuardrail {
  triggerPct: number;
  cutPct: number;
  maxCutPct: number;
}

/** Strategy slots, each a timeline of phases (Decision 67). Absent, or an empty slot, is today's behaviour. */
export interface Strategy {
  withdrawal?: StrategyPhase<WithdrawalPolicy>[];
  spending?: StrategyPhase<SpendingPolicy>[];
}

export interface LegacyGoal {
  amountTodayDollars: number;
}

export interface LtcChoice {
  approach: 'self-fund' | 'insured' | 'public-safety-net';
  reserveTodayDollars?: number;
  insurancePremiumAnnual?: number;
  insuranceBenefitMonthly?: number;
}

export type DecisionKind = 'location' | 'lifestyle' | 'healthcare' | 'money' | 'exclusion';

/** A household choice that is a constraint, not an input to optimise away (Decision 38). */
export interface Decision {
  id: Id;
  kind: DecisionKind;
  statement: string;
  rationale?: string;
  affects: { entity: string; id: Id }[];
  madeOn: string; // ISO date
  /** For kind = exclusion: the lever id that is "not for us". */
  leverId?: string;
}

export type GoalKind = 'stop-working' | 'travel' | 'home' | 'family' | 'giving' | 'lifestyle' | 'other';

/** A plan entry that carries a goal: the budget line, trip, one-time cost or retirement date that makes it real.
 *  For 'retirement' the id is a person id and the link means that person's retirement date backs a stop-working goal.
 *  For 'relocations' the id is the relocation's own id (relocations carry ids). */
export interface GoalBacking {
  entity: 'budget' | 'oneTime' | 'itineraries' | 'transfers' | 'income' | 'realEstate' | 'relocations' | 'retirement';
  id: Id;
}

/** What the household wants retirement to be, in their words (issue 2). The plan is the means; goals are the ends.
 *  The engine computes nothing from a goal: the facts it implies (a retirement date, a travel budget) are their own
 *  entries. Goals are what projections, levers and scenarios are read against. `backedBy` names those entries, so
 *  the app can say whether anything in the plan carries a goal instead of guessing from its words; it is a link
 *  only, and the engine reads nothing from it. Absent in plans saved before it existed (repair fills an empty list). */
export interface Goal {
  id: Id;
  statement: string;
  kind: GoalKind;
  /** must: the plan is not working without it. want: they would like it if it fits. */
  priority: 'must' | 'want';
  setOn: string; // ISO date
  backedBy?: GoalBacking[];
}

export interface Plan {
  id: Id;
  name: string;
  schemaVersion: 2;
  /** The baseline this scenario was forked from; null for the baseline itself. */
  parentId: Id | null;
  createdOn: string;
  household: Household;
  accounts: Account[];
  realEstate: RealEstate[];
  income: IncomeStream[];
  budget: BudgetLine[];
  oneTime: OneTimeExpense[];
  transfers: Transfer[];
  calendar: ResidenceCalendar;
  itineraries: Itinerary[];
  /** The fields a country module owns (Decision 94), keyed by module id. The kernel never reads a value here: it
   *  hands the section to the module, which declares its shape and checks it with a closed schema. */
  modules: Record<string, unknown>;
  assumptions: Assumptions;
  withdrawal: WithdrawalStrategy;
  legacy: LegacyGoal;
  ltc: LtcChoice;
  decisions: Decision[];
  /** The household's goals; absent in plans saved before goals existed (repair fills an empty list). */
  goals?: Goal[];
  /** Debts other than mortgages (Decision 75); absent in plans saved before debts existed, read as none. */
  debts?: Debt[];
  /** Strategy phases per slot (Decisions 67 to 69); absent in older plans and read as today's behaviour. */
  strategy?: Strategy;
  /** Per-plan overrides of pack values; never leak into packs (D2). */
  packOverrides: { locationId: string; path: string; value: number }[];
}
