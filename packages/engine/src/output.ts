// Engine outputs. Spec D5: ledger, attribution identity, sanity line, chance of success with failing paths,
// conversion reports, levers with computed marks. Everything here is computed; nothing is a model's guess.

import type { Basis, FilingStatus } from '@planner/packs';
import type { BudgetCategory, ForecastBand, Id, IncomeKind, TaxTreatment, Transfer, YearMonth } from './model.js';

export interface MonthRow {
  year: number;
  month: number;
  locationId: string; // where the household is this month
  homeLocationId: string;
  /** Expense by budget category, future dollars. Travel months carry leg costs under "travel". */
  expenses: Record<BudgetCategory, number>;
  healthcare: { premiums: number; outOfPocket: number };
  income: number; // all income streams and benefits received this month
  withdrawals: Record<TaxTreatment, number>;
  contributions: Record<TaxTreatment, number>;
  balancesEnd: Record<Id, number>;
}

export interface TaxDetail {
  year: number;
  jurisdiction: string;
  taxableIncome: number;
  ordinaryTax: number;
  capitalGainsTax: number;
  surtax: number; // net investment income tax
  /** Additional Medicare Tax on wages over the filing status threshold (Decision 100); part of total. */
  additionalMedicareTax: number;
  penalties: number; // early withdrawal
  stateTax: number;
  total: number;
  marginalRatePct: number;
  effectiveRatePct: number;
  /** Additive (engine-core): adjusted gross income the year's tax was computed on. */
  agi: number;
  /** Realised gains, dividends and conversions recognised this year. */
  recognised: { conversions: number; realisedGains: number; dividends: number; taxDeferredWithdrawals: number; benefitsTaxable: number };
  /** Self-employment tax (Decision 99); zero for a household with no self-employment profit. */
  selfEmploymentTax: number;
  /** The employee's social security and Medicare tax on wages (Decision 101); part of total. */
  payrollTax: number;
  /** The year's Medicare income test: adjusted gross income plus tax-exempt interest, which the 65+ surcharge two
   *  years later reads (Decision 103). The row's `magi` is the marketplace test, which also counts untaxed benefits. */
  magiMedicare: number;
}

export interface HealthcareYear {
  year: number;
  personId: Id;
  coverage: string;
  grossPremium: number;
  credit: number;
  netPremium: number;
  outOfPocket: number;
  surcharge: number; // 65+ income-related
  /** Pre-65 marketplace: the income at which the credit is lost and how far the household sits from it. */
  cliff?: { thresholdIncome: number; distance: number; projectedIncome: number; /** The income under which there is no credit: the line where the credit starts, or where Medicaid ends (Decision 92). */ floorIncome?: number };
  /** The year's income put this person on Medicaid, not marketplace cover (Decision 92). */
  medicaid?: true;
  /** The year's trial runs landed on both sides of an income line; the year was committed with no credit (Decision 92). */
  unsettled?: true;
  basis: Basis[];
}

/** Where a year's income came from: each income stream's kind, social-insurance benefits, and rent from owned property (under "rental"). */
/** Self-employment profit counts under work (Decision 99). */
export type IncomeSource = Exclude<IncomeKind, 'selfEmployment'> | 'socialInsurance';
export const INCOME_SOURCES: readonly IncomeSource[] = ['work', 'socialInsurance', 'pension', 'annuity', 'rental', 'passive', 'windfall', 'other'];
export function emptyIncomeBySource(): Record<IncomeSource, number> {
  return { work: 0, socialInsurance: 0, pension: 0, annuity: 0, rental: 0, passive: 0, windfall: 0, other: 0 };
}

export interface YearRow {
  year: number;
  ages: Record<Id, number>;
  netWorthStart: number;
  netWorthEnd: number;
  liquidStart: number;
  liquidEnd: number;
  homeEquityEnd: number;
  income: number;
  /** The year's income by source; the parts sum to income. */
  incomeBySource: Record<IncomeSource, number>;
  expenses: number;
  expensesByCategory: Record<BudgetCategory, number>;
  healthcare: number;
  oneTime: number;
  taxes: TaxDetail;
  growth: Record<Id, number>;
  contributions: number;
  /** The household's own contributions (contributions less the employer match): money moved from cash into accounts. */
  contributionsOwn: number;
  /** Cash a home sale released this year: the sale price less the mortgage paid off (the selling cost is housing spending). */
  homeSaleProceeds: number;
  /** Savings a planned home purchase took this year (Decision 87): the price less the loan, as equity in the home;
   *  the closing cost is housing spending. Absent in a year with no purchase. */
  homePurchase?: number;
  /** The first month of the year that ended with cash below zero and nothing left to draw (Decision 90); absent
   *  when every month was paid for. A year with one counts as the plan running out, whatever December brings. */
  shortfallMonth?: number;
  withdrawals: number;
  rmd: number;
  conversions: number;
  balancesEnd: Record<Id, number>;
  /** General-inflation deflator: today's dollars = future dollars / deflator. */
  deflator: number;
  livedDeflator: number;
  /** Additive detail (engine-core): earned income, benefits received, the year's modified AGI, residence and status. */
  wages: number;
  benefits: number;
  magi: number;
  /** Interest free of national income tax received in the year (Decision 92). */
  taxExemptInterest: number;
  /** A year the household buys marketplace cover: the poverty guideline and the credit's income threshold, in the
   *  year's dollars, as the year was priced (Decision 103's marketplace limit reads them). */
  marketplaceIncomeTest?: { povertyLevel: number; threshold: number };
  taxResidence: string;
  filingStatus: FilingStatus;
  alive: Record<Id, boolean>;
  healthcarePremiums: number;
  healthcareOutOfPocket: number;
  /** Debts other than a mortgage (Decision 75): what was paid this year (regular, extra and lump sums), the interest
   *  inside that, and what is owed at year end. Net worth is liquid plus home equity less debtOwedEnd. */
  debtPayments: number;
  debtInterest: number;
  debtOwedEnd: number;
  /** Mortgages: the interest paid this year (payments are housing spending) and what is owed at year end. */
  mortgageInterest: number;
  mortgageOwedEnd: number;
  /** What each loan owes at year end, keyed by the debt's id or the mortgaged property's id; a sold property's loan is 0. */
  loansOwedEnd: Record<Id, number>;
  /** Which strategy phase ran in each slot this year and what it decided (Decision 68); absent when the plan has no
   *  strategy, so a plan without one projects exactly as before. */
  strategy?: { withdrawal: string; withdrawalPhaseId: Id | null; spending: string; spendingPhaseId: Id | null; optionalSpendingPct: number; hitFloor: boolean;
    /** The bracket fill's year (Decision 78): the bracket, its top in the year's dollars, the tax-deferred allowance
     *  the trials settled on, and whether they settled within the tries. */
    bracket?: { ratePct: number; top: number; allowance: number; settled: boolean };
    /** A spend-down year (Decision 83): the target year, the extra the year may spend in today's dollars, and whether
     *  the trials settled the year's draw on it. */
    spendDown?: { targetYear: number; extraToday: number; settled: boolean; short?: boolean };
    /** An income-ceiling year on the marketplace (Decision 88): the ceiling and the credit threshold in the year's
     *  dollars, the tax-deferred allowance settled on, whether tax-free money went before taxable, and whether the
     *  year could be held at or under the ceiling at all. */
    incomeCeiling?: { ceiling: number; threshold: number; allowance: number; rothFirst: boolean; held: boolean;
      /** The climb (Decision 107), in every year whose cover made it eligible: the line where the credit starts, the
       *  target over it, what was converted and withdrawn in December, and whether money was moved; when it was
       *  not, both amounts are zero and `reason` says why. */
      climb?: { line: number; target: number; converted: number; withdrawn: number; reached: boolean; reason?: 'notEnoughSavings' | 'overCeiling' | 'notSettled' | 'targetOverCeiling' } } };
}

/** Ledger identity for one year or the whole horizon (D5 attribution). Parts sum to closing to the cent. */
export interface Attribution {
  scope: 'year' | 'horizon';
  year?: number;
  opening: number;
  growthByAccount: Record<Id, number>;
  contributions: number;
  income: number;
  /** "debt" is the interest on debts other than a mortgage: paying down principal moves cash to the lender and leaves net worth as it was (Decision 75). */
  spendingByGroup: Record<'living' | 'housing' | 'healthcare' | 'travel' | 'other' | 'debt', number>;
  taxes: Record<'income' | 'capitalGains' | 'surcharges' | 'penalties' | 'state', number>;
  oneTime: number;
  homeEquityChange: number;
  closing: number; // future dollars
  deflationToToday: number; // amount removed by converting closing to today's dollars
  closingToday: number;
}

export interface SanityLine {
  nominalReturnPct: number; // liquid-weighted expected nominal return under the band
  generalInflationPct: number;
  realReturnPct: number;
  realDoublingYears: number | null; // 72 / real return; null when real return <= 0
  horizonYears: number;
  horizonMultipleBeforeSpending: number;
  firstYearSpendingShareOfLiquidPct: number;
}

export interface Milestone {
  year: number;
  label: string;
  kind: 'retirement' | 'claim' | 'medicare' | 'rmd' | 'relocation' | 'purchase' | 'sale' | 'death' | 'depletion' | 'conversion-window';
}

export interface Sensitivity {
  input: string; // dotted path in the plan
  label: string;
  effectOnNetWorthAtLongevity: number; // for +10%
  effectForMinus10: number;
}

export interface ConversionWindow {
  fromYear: number;
  toYear: number;
  zeroStateTaxYears: number[];
  reason: string;
}

export interface ConversionYearReport {
  year: number;
  amount: number;
  federalTax: number;
  stateTax: number;
  stateJurisdiction: string;
  marginalRatePct: number;
  paidFromAccountId: Id;
  premiumEffect: number; // change in that year's healthcare premium net of credit versus no conversion
  /** Made by a withdrawal policy (the income ceiling's climb, Decision 107), not listed in the plan. */
  byPolicy?: true;
}

export interface Headline {
  band: ForecastBand;
  netWorthAtLongevityFuture: number;
  netWorthAtLongevityToday: number;
  /** Net worth at the end less the heirs' rate times the ending tax-deferred balances, future dollars (Decision 102). */
  estateAfterTaxFuture: number;
  /** The same deflated by the general deflator, as net worth at longevity is. */
  estateAfterTaxToday: number;
  /** The heirs' rate the estate after tax used. */
  heirsTaxRatePct: number;
  deflatorAtLongevity: number;
  nominalReturnPct: number;
  generalInflationPct: number;
  longevityYear: number;
  lifetimeTaxes: number;
  lifetimeSpending: number;
  lifetimeHealthcare: number;
  lifetimeTravel: number;
  depletionYear: number | null;
}

export interface Projection {
  planId: Id;
  band: ForecastBand;
  startYear: number;
  endYear: number;
  months: MonthRow[];
  years: YearRow[];
  healthcare: HealthcareYear[];
  attribution: { horizon: Attribution; byYear: Attribution[] };
  sanity: SanityLine;
  headline: Headline;
  milestones: Milestone[];
  conversions: { window: ConversionWindow | null; years: ConversionYearReport[]; lifetimeRmd: number; lifetimeSurcharges: number };
  basis: Basis[]; // every pack row the run used, de-duplicated
  warnings: string[];
  /** Each property's running costs in its first projected year (issue 109): held at the start, or bought later. */
  homeCosts: HomeCost[];
}

/** Which property-tax rule produced a home's figure: the household's own, a market-value place, a purchase-price cap
 *  with the price and date given, a capped place with a price but no date (the price itself is assessed, as if bought
 *  this year), or a capped place with no price, so today's value is used. */
export type PropertyTaxBasis = 'typed' | 'market-value' | 'capped' | 'price-without-date' | 'uncapped-no-price';

export interface HomeCost {
  realEstateId: Id;
  year: number;
  /** The property tax the ledger charges in that year for the months the property is held, future dollars. */
  propertyTax: number;
  propertyTaxBasis: PropertyTaxBasis;
  /** The pack rule's rate; absent for a typed figure. */
  ratePct?: number;
  /** The home insurance the ledger charges in that year for the months the property is held, future dollars (issue 110). */
  insurance: number;
  /** The pack rows used: the tax rate, and the cap when it applied, unless the tax was typed; the insurance premium
   *  when no figure was typed. */
  basis: Basis[];
}

export interface MonteCarloResult {
  planId: Id;
  band: ForecastBand; // the band whose mean/deviation seeded the paths
  paths: number;
  seed: number;
  successRatePct: number;
  failing: { count: number; earliestDepletionYear: number | null; medianDepletionYear: number | null };
  endingWealthPercentiles: { p10: number; p50: number; p90: number }; // today's dollars
  netWorthBandsByYear: { year: number; p10: number; p50: number; p90: number }[];
}

export type LeverGroup = 'time-and-work' | 'portfolio' | 'spending' | 'housing' | 'taxes' | 'income-and-insurance' | 'healthcare-and-care';
export type Certainty = 'sure' | 'likely' | 'bet';
export type Tier = 'do-first' | 'trade-offs' | 'bets';

export interface LeverRow {
  leverId: string;
  group: LeverGroup;
  label: string;
  description: string;
  kind: 'belief' | 'choice';
  effectOnNetWorthAtLongevity: number; // today's dollars, paired-run difference
  effectSharePct: number;
  chanceOfSuccessDelta: number | null;
  marks?: {
    certainty: Certainty;
    downside: number; // change in worst-decile outcome
    payoffYear: number | null;
    reversibility: 'reversible' | 'one-time' | 'irreversible';
    effort: 'one-decision' | 'some-admin' | 'life-change';
  };
  tier?: Tier;
  /** Extra figures a lever wants shown beside its size (e.g. carried unrealised gain). */
  extras?: Record<string, number>;
  applicableBecause: string;
  /** The plan entity ids the row is about, from the entry's binding (a relocation, a one-time expense); the app reads goals against them. */
  entityIds?: string[];
}

export interface LeversResult {
  beliefs: LeverRow[];
  choices: LeverRow[];
  combinedDoFirst: { effectOnNetWorthAtLongevity: number; sumOfRows: number } | null;
  excluded: { leverId: string; decisionId: Id }[];
}

export interface FillToBracketCard {
  years: { year: number; amount: number; taxableIncomeAfter: number; bracketTop: number; federalTax: number; stateTax: number; stateJurisdiction: string }[];
  bracketTopPct: number;
  totalConverted: number;
  transfers: { when: YearMonth; amount: number }[];
  /** Additive (engine-analytics): the full transfer entities accepting the card adds to plan.transfers. */
  generatedTransfers: Transfer[];
  /** The limit each year's amount was held under (Decision 103); absent means none. */
  limit?: ConversionLimit;
  /** The helper-made conversions already on the plan that accepting this card removes (Decision 103): accepting
   *  any helper schedule replaces every earlier one and keeps every typed conversion. */
  replaces: { id: Id; when: YearMonth; fromAccountId: Id; amount: number }[];
}

/** A limit on each year's fill-to-bracket amount (Decision 103): none; under the Medicare surcharge (a year a person
 *  is 63 or older at its end); under the marketplace credit (a year the household buys marketplace cover). */
export type ConversionLimit = 'none' | 'medicare' | 'marketplace';

/** The figures one conversion schedule (or none) produces over the horizon. Lifetime sums are future dollars summed
 *  over the years; the `...Today` twins deflate each year's figure with that year's general deflator, as the dashboard
 *  does; the estate is at longevity in both modes. */
export interface ConversionOutcome {
  totalConverted: number;
  totalConvertedToday: number;
  /** Number of years in which a conversion is made. */
  years: number;
  lifetimeTaxes: number;
  lifetimeTaxesToday: number;
  lifetimeRmd: number;
  lifetimeRmdToday: number;
  lifetimeSurcharges: number;
  lifetimeSurchargesToday: number;
  netWorthAtLongevityToday: number;
  netWorthAtLongevityFuture: number;
  estateAfterTaxToday: number;
  estateAfterTaxFuture: number;
  federalTaxOnConversions: number;
  stateTaxOnConversions: number;
  premiumEffect: number;
  depletionYear: number | null;
}

/** Schedule minus baseline for every dollar or count figure of ConversionOutcome. */
export type ConversionOutcomeDelta = Record<Exclude<keyof ConversionOutcome, 'depletionYear'>, number>;

export type ConversionScheduleRow =
  | { bracketTopPct: number; priced: true; outcome: ConversionOutcome; delta: ConversionOutcomeDelta }
  /** The helper could not price this bracket for a reason about the bracket itself; `reason` is its sentence. */
  | { bracketTopPct: number; priced: false; reason: string };

/** One fill-to-bracket schedule per federal bracket, each priced by a full projection, beside the plan with no new
 *  conversions. Rows are in bracket order; the rankings are index lists ordered by dollar effect (Decision 35) and
 *  carry no verdict. */
export interface ConversionComparison {
  band: ForecastBand;
  fromYear: number;
  toYear: number;
  longevityYear: number;
  baseline: ConversionOutcome;
  rows: ConversionScheduleRow[];
  /** The heirs' rate the estate after tax used. */
  heirsTaxRatePct: number;
  /** Priced row indexes, highest estate after tax (today's dollars) first (Decision 102). */
  rankedByEstate: number[];
  /** Priced row indexes, lowest lifetime taxes first. */
  rankedByLifetimeTaxes: number[];
}

/** What the conversion search orders its options by (Decision 103): the highest estate after tax, or the lowest
 *  lifetime taxes (Decision 70: every tax line plus the income-related healthcare surcharges, each in today's dollars
 *  of its own year). */
export type ConversionGoal = 'estate' | 'taxes';

/** One figure in today's and future dollars, with its change against the baseline. */
export interface ConversionFigure {
  today: number;
  future: number;
  changeToday: number;
  changeFuture: number;
}

/** A Monte Carlo run of one schedule: the chance of success and the 10th and 90th percentile estate after tax in
 *  today's dollars, on the plan's seed and its number of paths or 1,000, whichever is fewer. */
export interface ConversionMonteCarlo {
  paths: number;
  seed: number;
  successRatePct: number;
  estateAfterTaxP10Today: number;
  estateAfterTaxP90Today: number;
}

/** The figures a schedule (or the baseline) produces, as the search reports them. */
export interface ConversionSearchFigures {
  totalConverted: ConversionFigure;
  lifetimeTaxes: ConversionFigure;
  lifetimeSurcharges: ConversionFigure;
  estateAfterTax: ConversionFigure;
  /** The goal's figure in today's dollars, rounded to the whole dollar, that orders the options. */
  goalToday: number;
  outcome: ConversionOutcome;
  monteCarlo?: ConversionMonteCarlo;
}

export interface ConversionSearchOption extends ConversionSearchFigures {
  bracketTopPct: number;
  fromYear: number;
  toYear: number;
  limit: ConversionLimit;
  /** The first year of the schedule the limit applies in; null for none or when it applies in none of its years. */
  limitFromYear: number | null;
  /** One sentence the engine writes from the bracket, the years and the limit. */
  sentence: string;
  conversions: { year: number; fromAccountId: Id; amount: number }[];
  /** The transfer entities accepting this option writes, replacing every helper-made conversion on the plan. */
  generatedTransfers: Transfer[];
  delta: ConversionOutcomeDelta;
}

/** Decision 103: a bounded search over conversion schedules, ordered by the household's goal. It never names an
 *  option best or recommended; the order is the goal's figure, then the total converted, then the grid order. */
export interface ConversionSearch {
  goal: ConversionGoal;
  band: ForecastBand;
  /** The conversion window the projection reports, and the years searched: its first 10. */
  window: { fromYear: number; toYear: number };
  searchedFromYear: number;
  searchedToYear: number;
  brackets: number[];
  longevityYear: number;
  heirsTaxRatePct: number;
  baseline: ConversionSearchFigures;
  /** The first five options, or as many as there are, in the goal's order. */
  options: ConversionSearchOption[];
  counts: {
    tried: number;
    priced: number;
    /** Equal to an earlier candidate in grid order to the cent, or converting nothing (equal to the baseline). */
    merged: number;
    /** Of `merged`, those that convert nothing. */
    convertNothing: number;
    leftOut: number;
  };
  /** Why candidates were left out, each reason with how many it covers, in the order first met. */
  leftOutReasons: { reason: string; count: number }[];
  /** Why there is no option, from the counts; null when there are options. */
  noOptionReason: string | null;
}

/** The search's progress: candidates priced out of the total, then the Monte Carlo runs. */
export interface ConversionSearchProgress {
  phase: 'pricing' | 'monteCarlo';
  priced: number;
  total: number;
}
