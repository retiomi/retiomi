// The projection loop (D5): a monthly ledger from the start year to the later longevity, taxes settled yearly,
// healthcare computed inside the yearly loop from that year's projected income (two passes: the first with the
// gross premium gives the income the credit is set on, the second runs the year with the net premium), death at
// each person's longevity, the attribution identity per year, the sanity line, headline, milestones, basis.
// Pure: no Date, no randomness, no I/O. Monte Carlo (wave 2) drives the same loop through `yearlyReturnPct`.
//
// The kernel knows no country (Decision 64): tax, benefits, account rules, healthcare and real-estate rules come from
// the household's country module (country.ts, modules/), chosen by the root of the home location's place chain.
//
// Choices where the spec is silent, all documented here and in the report:
// - Taxes of a year are paid in its December from cash; a sale made to pay them is income of that year, so the
//   settlement iterates (at most 12 passes) until the tax changes by less than a cent.
// - A person dies at the end of the year they attain their longevity age; their accounts pass to the survivor.
// - The itinerary's cost is spread evenly over its segment's months and inflated by category.
// - When every liquid account is exhausted, cash goes negative and keeps accumulating the shortfall; the first
//   such year is the depletion year.

import { DEFAULT_SPENDING, DEFAULT_WITHDRAWAL, enterSpendingPhase, initialSpendingState, nextSpendingState, phaseForYear, policyLabel, spendDownExtra, spendDownNeed, targetYear } from './strategy.js';
import { createResolver, type Basis, type Pack, type Resolver } from '@planner/packs';
import {
  addTo,
  bandRate,
  createBook,
  emptyWithdrawalRecognised,
  growMonth,
  liquidTotal,
  realiseTurnover,
  restore,
  setYearRates,
  snapshot,
  takeFrom,
  withdrawByOrder,
  withdrawProportional,
  withdrawalOrder,
  type AccountBook,
  type GrowthRecognised,
  type WithdrawalRecognised,
} from './accounts.js';
import { CATEGORY_GROUP, emptyGroups, horizonAttribution } from './attribution.js';
import { BUDGET_CATEGORIES, emptyByCategory, itineraryCostByCategory, lineMonthlyAmount, priceRatios } from './budget.js';
import { itineraryRunsInYear, placeForMonth, segmentMonthCount, segmentsForYear, taxResidenceForYear, type MonthPlace } from './calendar.js';
import { checkModuleSection, moduleFor, type ContributionView, type CountryRegistry, type CountryRun, type CountryTax, type CountryYear, type HealthcarePlanYear, type YearIncome, type YearView } from './country.js';
import { PlanError } from './errors.js';
import { COUNTRY_MODULES } from './modules/index.js';
import { streamForMonth, streamGrowth, taxableShare } from './income.js';
import { compound, generalDeflator, INFLATION_CATEGORIES, livedDeflator, monthlyRate, resolveInflation, yearFactors, type InflationTable } from './inflation.js';
import { deflationAmount, toToday } from './deflate.js';
import { planDraw, yearSpending } from './lifetime.js';
import type { BudgetCategory, ForecastBand, Mortgage, Plan, Segment, SpendingPolicy, TaxTreatment, WithdrawalPolicy, YearMonth } from './model.js';
import { BUDGET_TO_INFLATION, DEFAULT_CLIMB_MARGIN_PCT } from './model.js';
import { emptyIncomeBySource, type IncomeSource } from './output.js';
import type { Attribution, ConversionWindow, ConversionYearReport, Headline, HealthcareYear, HomeCost, Milestone, MonthRow, Projection, SanityLine, YearRow } from './output.js';
import { settleTax } from './settle.js';
import { givenPurchasePrice, loanPayment, mortgageStep, sellProperty } from './realestate.js';
import { ageAtYearEnd, compareYearMonth, deathYear as deathYearOf, retirementYear } from './time.js';
import { applyTransfer, defaultTaxFromIndex, emptyTransferRecognised, type TransferRecognised } from './transfers.js';
import { estateAfterTax, heirsTaxRatePct } from './estate.js';

export interface ProjectionOptions {
  band: ForecastBand;
  startYear: number;
  /** Monte Carlo hook: nominal annual return percent for an account in a year, replacing the band's mean. */
  yearlyReturnPct?: (accountId: string, year: number) => number;
  /** Skip the monthly rows and per-month balance records (Monte Carlo). */
  lean?: boolean;
  /** The country modules to choose from; the registered ones by default. */
  countryModules?: CountryRegistry;
  /** Called once for each of the climb's trial runs (Decision 107), for tests and diagnostics; it changes nothing. */
  onClimbTrial?: (year: number, trial: ClimbTrial) => void;
}

interface PropertyState {
  value: Float64Array;
  mortgage: Float64Array;
  /** Not held: sold, or a planned purchase not yet made (Decision 87). */
  sold: Uint8Array;
  /** A planned purchase still waiting for its month; its value grows meanwhile. */
  pending: Uint8Array;
  /** The mortgage's monthly payment (with any extra) and rate: from the plan, or set by a purchase's loan. */
  payment: Float64Array;
  ratePct: Float64Array;
  /** What was paid for the property, for the gain on a later sale. */
  basis: Float64Array;
}

/** What each debt other than a mortgage owes, in plan.debts order (Decision 75). */
interface DebtState {
  owed: Float64Array;
}

interface Context {
  plan: Plan;
  resolver: Resolver;
  band: ForecastBand;
  startYear: number;
  endYear: number;
  lean: boolean;
  yearlyReturnPct: ((accountId: string, year: number) => number) | undefined;
  people: Plan['household']['people'];
  deathYear: number[];
  inflation: InflationTable;
  country: CountryRun;
  book: AccountBook;
  order: number[];
  /** Cash accounts other than the settlement account, used before the withdrawal order (Decision 90). */
  spareCash: number[];
  /** Each account's owner when the plan starts (-1 joint): who its contributions come from (Decision 90). */
  contributor: Int32Array;
  /** The withdrawal policy running this year (Decision 67); today's order by default. */
  withdraw: (need: number, isEarly: (i: number) => boolean, rec: WithdrawalRecognised) => number;
  /** Tax-deferred withdrawals the bracket policy allows this year (Decision 78), and what is left of it. */
  deferredBudget: number;
  deferredLeft: number;
  /** An income-ceiling year (Decision 88): the ceiling is held this year, and tax-free money goes before taxable. */
  ceilingActive: boolean;
  ceilingRothFirst: boolean;
  /** The climb's December movement out of tax-deferred accounts this year (Decision 107); 0 when there is none. */
  climbAmount: number;
  /** The last cover settled on a year's own income did not settle: the lowest and highest income its two final
   *  runs ended with, which sit either side of a line (Decision 92). Null when it settled. */
  careStraddle: { low: number; high: number } | null;
  onClimbTrial: ProjectionOptions['onClimbTrial'];
  /** Percent applied to the optional budget lines this year (guardrails, spend down); 100 by default. */
  optionalSpendingPct: number;
  /** The optional budget lines spent so far in the year being run, after that percent (Decision 83's trials). */
  optionalSpent: number;
  /** This year's strategy trace; undefined when the plan has no strategy. */
  trace: YearRow['strategy'];
  property: PropertyState;
  debt: DebtState;
  basis: Map<string, Basis>;
  warnings: Set<string>;
  priceRatioCache: Map<string, Record<BudgetCategory, number>>;
  /** Each property's first projected year of running costs (issue 109). */
  homeCosts: HomeCost[];
}

interface YearConstants {
  year: number;
  ages: number[];
  alive: boolean[];
  anyAlive: boolean;
  factors: Record<string, number>;
  generalFactor: number;
  places: MonthPlace[];
  taxResidence: string;
  rules: CountryYear;
  /** Each month's benefit per person in the year's own dollars, from the country module. */
  benefits: number[][];
  itineraryMonthly: Map<number, Record<BudgetCategory, number>>;
  rentMonthly: number[];
  propertyTaxAnnual: Float64Array;
  insuranceAnnual: Float64Array;
  maintenancePct: Float64Array;
  appreciationMonthly: Float64Array;
  householdSize: number;
  /** Contributions the country module worked out for the year (Decision 99), by account index, per paying month. */
  lawContributions: { index: number; monthly: number; months: number[] }[];
  /** Properties whose first year this is (issue 109), by realEstate index; their figure is what the year charges. */
  firstYearHomes: { index: number; cost: Omit<HomeCost, 'propertyTax' | 'insurance'> }[];
}

interface YearAcc {
  income: number;
  incomeBySource: Record<IncomeSource, number>;
  wages: number;
  wagesByPerson: number[];
  /** Each person's self-employment profit (Decision 99). */
  selfEmployment: number[];
  pensions: number;
  benefits: number;
  employerMatch: number;
  contributions: number;
  preTax: number;
  expenses: number[];
  premiums: number;
  oop: number;
  oneTime: number;
  growth: GrowthRecognised;
  wd: WithdrawalRecognised;
  tr: TransferRecognised;
  turnoverGain: number;
  propertyGain: number;
  rmdRequired: number;
  /** Per account: transfers out of a tax-deferred account this year that are not conversions. */
  distributed: Float64Array;
  /** The first month that ended with cash below zero and nothing left to draw; 0 when none. */
  shortfallMonth: number;
  debtPayments: number;
  debtInterest: number;
  mortgageInterest: number;
  /** Property tax and home insurance charged this year, by realEstate index (issues 109 and 110). */
  propertyTax: Float64Array;
  insurance: Float64Array;
  months: MonthRow[];
}

interface YearOutcome {
  row: YearRow;
  months: MonthRow[];
  tax: CountryTax;
  attribution: Attribution;
  conversionReports: ConversionYearReport[];
  healthcareRows: HealthcareYear[];
  propertyTax: Float64Array;
  insurance: Float64Array;
  /** What the climb moved in this run of the year (Decision 107), and whether that was every tax-deferred dollar left. */
  climb: { converted: number; withdrawn: number; exhausted: boolean };
}

function keyOf(b: Basis): string {
  return `${b.packId}|${b.level}|${b.path}`;
}

/** Every date the monthly loop reads, named when missing (issue 112): a missing one surfaced as a bare TypeError. An
 *  open end is null; undefined is missing. */
function checkDates(plan: Plan): void {
  const dates: [string, unknown][] = [];
  for (const r of plan.realEstate) {
    // a purchase date left half-written made every year's tax NaN (issue 135); absent is fine (issue 90)
    if (r.purchaseDate != null && !r.plannedPurchase) dates.push([`realEstate.${r.id}.purchaseDate`, r.purchaseDate]);
    if (r.plannedPurchase) dates.push([`realEstate.${r.id}.plannedPurchase.when`, r.plannedPurchase.when]);
    if (r.plannedSale) dates.push([`realEstate.${r.id}.plannedSale.when`, r.plannedSale.when]);
  }
  for (const r of plan.household.relocations) dates.push([`household.relocations.${r.id}.when`, r.when]);
  for (const o of plan.oneTime) dates.push([`oneTime.${o.id}.when`, o.when]);
  for (const t of plan.transfers) dates.push([`transfers.${t.id}.when`, t.when]);
  for (const d of plan.debts ?? []) if (d.lumpSum) dates.push([`debts.${d.id}.lumpSum.when`, d.lumpSum.when]);
  for (const a of plan.accounts) a.contributions.forEach((c, k) => c.to !== null && dates.push([`accounts.${a.id}.contributions[${k}].to`, c.to]));
  // an income with no `to` at all has always run with no end, so only a half-written end is refused
  for (const s of plan.income) if (s.to !== null && s.to !== undefined) dates.push([`income.${s.id}.to`, s.to]);
  for (const [path, v] of dates) {
    const ym = v as { year?: unknown; month?: unknown } | undefined;
    // finite too: a NaN year passed typeof and made every year's tax NaN (issue 135, Codex round 2)
    if (typeof ym?.year !== 'number' || typeof ym.month !== 'number' || !Number.isFinite(ym.year) || !Number.isFinite(ym.month)) throw new PlanError(`${path} is missing; give a year and month`);
  }
}

/** A mortgage with a balance needs its rate and payment: a missing payment made every year's tax NaN, and a missing
 *  rate priced the loan at 0% (issue 120). A mortgage with no balance charges nothing, so it is left alone. */
function checkMortgages(plan: Plan): void {
  for (const r of plan.realEstate) {
    const m = r.mortgage as Partial<Mortgage> | undefined;
    // a planned purchase carries no mortgage at all; its own refusal names that (push review of c55b52f)
    if (r.plannedPurchase || !m || typeof m.balance !== 'number' || !(m.balance > 0)) continue;
    if (typeof m.ratePct !== 'number' || !Number.isFinite(m.ratePct)) throw new PlanError(`realEstate.${r.id}.mortgage.ratePct is missing; give the interest rate`);
    if (typeof m.paymentMonthly !== 'number' || !Number.isFinite(m.paymentMonthly)) throw new PlanError(`realEstate.${r.id}.mortgage.paymentMonthly is missing; give the monthly payment or the years left`);
  }
}

/** Every required number the projection reads, named when empty (issue 135): an empty one made every year's tax NaN
 *  and the settlement report "$NaN" from then on. Absent, null, a string and a non-finite number are all empty.
 *  Numbers the engine reads as zero when absent (a taxable account's details, every optional field) are not here. */
function checkNumbers(plan: Plan): void {
  const nums: [string, unknown, string][] = [];
  plan.household.people.forEach((p, i) => {
    // an empty year threw a pack error ("no row for birth year NaN") and an empty month counted as January (issue 143)
    nums.push([`household.people[${i}].birth.year`, p.birth?.year, 'give the year of birth']);
    nums.push([`household.people[${i}].birth.month`, p.birth?.month, 'give the month of birth']);
    nums.push([`household.people[${i}].longevityAge`, p.longevityAge, 'give the age they plan to live to']);
  });
  for (const a of plan.accounts) a.contributions.forEach((c, k) => nums.push([`accounts.${a.id}.contributions[${k}].amountPerYear`, c.amountPerYear, 'give the amount']));
  for (const s of plan.income) nums.push([`income.${s.id}.amountPerYear`, s.amountPerYear, 'give the amount']);
  for (const b of plan.budget) nums.push([`budget.${b.id}.amount`, b.amount, 'give the amount']);
  for (const o of plan.oneTime) nums.push([`oneTime.${o.id}.amount`, o.amount, 'give the amount']);
  for (const t of plan.transfers) nums.push([`transfers.${t.id}.amount`, t.amount, 'give the amount']);
  for (const d of plan.debts ?? []) {
    nums.push([`debts.${d.id}.balance`, d.balance, 'give what is owed']);
    // a debt with nothing owed charges nothing, so its rate and payment are not read (as for a mortgage)
    if (typeof d.balance === 'number' && d.balance > 0) {
      nums.push([`debts.${d.id}.ratePct`, d.ratePct, 'give the interest rate']);
      nums.push([`debts.${d.id}.paymentMonthly`, d.paymentMonthly, 'give the monthly payment']);
      if (d.lumpSum) nums.push([`debts.${d.id}.lumpSum.amount`, d.lumpSum.amount, 'give the amount']);
    }
  }
  for (const r of plan.realEstate) {
    nums.push([`realEstate.${r.id}.value`, r.value, 'give what it is worth']);
    if (r.plannedSale) nums.push([`realEstate.${r.id}.plannedSale.sellingCostPct`, r.plannedSale.sellingCostPct, 'give the selling costs as a percent']);
  }
  for (const it of plan.itineraries) {
    it.legs.forEach((l, k) => {
      nums.push([`itineraries.${it.id}.legs[${k}].nights`, l.nights, 'give the nights']);
      nums.push([`itineraries.${it.id}.legs[${k}].lodgingPerNight`, l.lodgingPerNight, 'give the lodging per night']);
      nums.push([`itineraries.${it.id}.legs[${k}].transportToNext`, l.transportToNext, 'give the transport cost']);
      // a category left out is no spending; one that is present must be a number
      for (const [cat, v] of Object.entries(l.dailySpend ?? {})) nums.push([`itineraries.${it.id}.legs[${k}].dailySpend.${cat}`, v, 'give the daily amount']);
    });
  }
  // the residence calendar: a rented segment's rent, in a pattern or a year's override (Codex round 3)
  const segs: [string, Segment[]][] = [
    ...(plan.calendar?.patterns ?? []).map((pt): [string, Segment[]] => [`calendar.patterns.${pt.id}`, pt.segments]),
    ...(plan.calendar?.overrides ?? []).map((o, i): [string, Segment[]] => [`calendar.overrides[${i}]`, o.segments]),
  ];
  for (const [at, list] of segs) {
    list.forEach((sg, k) => {
      if (sg.housing === 'rent') nums.push([`${at}.segments[${k}].rentPerMonth`, sg.rentPerMonth, 'give the rent per month']);
    });
  }
  const inf = plan.assumptions.inflationProfile;
  // the preset decides which rates the plan supplies: custom every category, official the general rate only, lived
  // none (the pack's lived table supplies them; resolveInflation)
  const rateKeys: readonly string[] = inf.preset === 'custom' ? INFLATION_CATEGORIES : inf.preset === 'official' ? ['general'] : [];
  for (const k of rateKeys) nums.push([`assumptions.inflationProfile.ratesPct.${k}`, (inf.ratesPct as Record<string, unknown> | undefined)?.[k], 'give the rate']);
  nums.push(['assumptions.inflationProfile.benefitColaPct', inf.benefitColaPct, 'give the rate']);
  nums.push(['assumptions.inflationProfile.housingAppreciationPct', inf.housingAppreciationPct, 'give the rate']);
  // strategy phases: an age start, and every number a policy's kind requires
  for (const slot of ['withdrawal', 'spending'] as const) {
    (plan.strategy?.[slot] ?? []).forEach((ph, i) => {
      if (ph.start.kind === 'age') nums.push([`strategy.${slot}[${i}].start.age`, ph.start.age, 'give the age']);
    });
  }
  (plan.strategy?.withdrawal ?? []).forEach((ph, i) => {
    const p = ph.policy;
    const at = `strategy.withdrawal[${i}].policy`;
    if (p.kind === 'bracket') nums.push([`${at}.bracketTopPct`, p.bracketTopPct, 'give the bracket']);
    if (p.kind === 'incomeCeiling') {
      nums.push([`${at}.fplPct`, p.fplPct, 'give the percent of the poverty guideline']);
      nums.push([`${at}.marginToday`, p.marginToday, 'give the margin']);
    }
  });
  (plan.strategy?.spending ?? []).forEach((ph, i) => {
    const p = ph.policy;
    if (p.kind === 'guardrails') {
      for (const f of ['upperPct', 'lowerPct', 'cutPct', 'raisePct', 'maxCutPct', 'maxRaisePct'] as const) nums.push([`strategy.spending[${i}].policy.${f}`, p[f], 'give the percent']);
    }
    if (p.kind === 'target') nums.push([`strategy.spending[${i}].policy.age`, p.age, 'give the age']);
    if (p.kind === 'target') nums.push([`strategy.spending[${i}].policy.floorToday`, p.floorToday, 'give the floor in today\'s dollars']);
    if (p.kind === 'target' && p.guardrail) {
      for (const f of ['triggerPct', 'cutPct', 'maxCutPct'] as const) nums.push([`strategy.spending[${i}].policy.guardrail.${f}`, p.guardrail[f], 'give the percent']);
    }
  });
  // optional numbers may be left out, but one that is given must be a number: a NaN there is carried into every year
  // the same way (issue 135, Codex round 2)
  const opt = (path: string, v: unknown): void => {
    if (v !== undefined && v !== null) nums.push([path, v, 'give a number or leave it empty']);
  };
  for (const a of plan.accounts) {
    const t = a.taxable as Record<string, unknown> | undefined;
    if (a.taxTreatment === 'taxable' && t) for (const f of ['costBasis', 'turnoverPct', 'dividendYieldPct', 'qualifiedSharePct', 'taxExemptSharePct']) opt(`accounts.${a.id}.taxable.${f}`, t[f]);
    a.contributions.forEach((c, k) => opt(`accounts.${a.id}.contributions[${k}].employerMatchPerYear`, c.employerMatchPerYear));
  }
  for (const r of plan.realEstate) {
    for (const f of ['purchasePrice', 'propertyTaxAnnual', 'insuranceAnnual', 'maintenancePctOfValue', 'rentalIncomeAnnual'] as const) opt(`realEstate.${r.id}.${f}`, r[f]);
    if (r.plannedPurchase) opt(`realEstate.${r.id}.plannedPurchase.closingCostPct`, r.plannedPurchase.closingCostPct);
  }
  for (const s of plan.income) for (const f of ['survivorPct', 'colaFixedPct', 'taxablePct', 'lumpSumOffer'] as const) opt(`income.${s.id}.${f}`, s[f]);
  for (const d of plan.debts ?? []) opt(`debts.${d.id}.extraMonthly`, d.extraMonthly);
  for (const [path, v, ask] of nums) {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new PlanError(`${path} is missing; ${ask}`);
  }
}

/** A choice the engine reads by name: an income line's rise category selects an inflation factor, and one left out or
 *  outside the list gave no factor, so the line's income and the year's tax were NaN in every year (issue 163). */
function checkChoices(plan: Plan): void {
  for (const s of plan.income) {
    const c: unknown = s.colaCategory;
    if (c !== 'none' && !(INFLATION_CATEGORIES as readonly unknown[]).includes(c)) {
      const found = c === undefined || c === null || c === '' ? 'is missing' : `is ${JSON.stringify(c)}, which is not one of the choices`;
      throw new PlanError(`income.${s.id}.colaCategory ${found}; choose what the income rises with, or none`);
    }
  }
}

/** The plan's inputs, each empty one named with a PlanError. Every engine entry that reads the plan before projecting
 *  (Monte Carlo's horizon, the claiming explorer's eligibility) calls this first (issue 143, Codex round 1). */
export function checkPlan(plan: Plan): void {
  if (plan.household.people.length < 1 || plan.household.people.length > 2) throw new PlanError('household.people must have 1 or 2 people');
  checkDates(plan);
  checkMortgages(plan);
  checkNumbers(plan);
  checkChoices(plan);
}

function buildContext(plan: Plan, packs: Record<string, Pack>, options: ProjectionOptions): Context {
  checkPlan(plan);
  const resolver = createResolver(packs, plan.packOverrides);
  const home = plan.household.homeLocationId;
  const basis = new Map<string, Basis>();
  const warnings = new Set<string>();
  const inflation = resolveInflation(plan.assumptions.inflationProfile, resolver, home);
  for (const b of inflation.basis) basis.set(keyOf(b), b);
  const people = plan.household.people;
  const deathYear = people.map(deathYearOf);
  const module = moduleFor(options.countryModules ?? COUNTRY_MODULES, resolver, home);
  checkModuleSection(module, plan);
  // The sinks read the context at call time: a trial run's restore swaps the warnings set (restoreAll).
  let ctxRef: Context | null = null;
  const country = module.setup({
    plan,
    resolver,
    inflation,
    startYear: options.startYear,
    deathYear,
    sink: {
      basis: (b) => (ctxRef ? ctxRef.basis : basis).set(keyOf(b), b),
      warn: (m) => {
        (ctxRef ? ctxRef.warnings : warnings).add(m);
      },
    },
  });
  const personIds = people.map((p) => p.id);
  const book = createBook(plan, personIds, country.earlyWithdrawalExempt);
  const endYear = Math.max(...deathYear);
  heirsTaxRatePct(plan); // Decision 102: refuse a rate outside 0 to 50 before any year runs
  if (endYear < options.startYear) throw new PlanError(`every person's longevity year (${endYear}) is before the start year ${options.startYear}`);
  // Decision 90: an income line names a person in the household, as an account must; an unknown owner used to read
  // as someone no longer alive and the line silently paid nothing.
  for (const s of plan.income) if (s.ownerId !== 'joint' && !personIds.includes(s.ownerId)) throw new PlanError(`income.${s.id}.ownerId "${s.ownerId}" is not a person in the household`);
  // Decision 99: self-employment profit is one person's, because its tax is worked out per person
  plan.income.forEach((s, i) => {
    if (s.kind === 'selfEmployment' && s.ownerId === 'joint') throw new PlanError(`income[${i}].ownerId: self-employment income belongs to one person, not "joint"`);
  });
  // Decision 90: who pays into each account is fixed at the start, apart from who holds it later; and the accounts
  // of a person already past their longevity year when the plan starts pass to the survivor before the first year.
  const contributor = Int32Array.from(book.owner);
  for (let i = 0; i < book.ids.length; i++) {
    const owner = book.owner[i] as number;
    if (owner < 0 || (deathYear[owner] as number) >= options.startYear) continue;
    const survivor = people.findIndex((_, k) => k !== owner && (deathYear[k] as number) >= options.startYear);
    if (survivor >= 0) book.owner[i] = survivor;
  }
  for (const r of plan.realEstate) {
    const pp = r.plannedPurchase;
    if (!pp && givenPurchasePrice(r) === undefined) warnings.add(`"${r.label}" has no purchase price; its property tax is assessed on market value and a sale's gain is measured from today's value`);
    if (!pp) continue;
    if (r.mortgage) throw new PlanError(`realEstate.${r.id}: a planned purchase takes its loan from plannedPurchase.loan, not mortgage`);
    if (compareYearMonth(pp.when, { year: options.startYear, month: 1 }) < 0) throw new PlanError(`realEstate.${r.id}.plannedPurchase.when is before the plan starts; enter a home already owned without a planned purchase`);
    if (r.plannedSale && compareYearMonth(r.plannedSale.when, pp.when) <= 0) throw new PlanError(`realEstate.${r.id}.plannedSale.when must come after plannedPurchase.when`);
    if (pp.loan && (pp.loan.sharePct > 100 || (pp.loan.sharePct > 0 && !(pp.loan.termYears > 0)))) throw new PlanError(`realEstate.${r.id}.plannedPurchase.loan needs a share of the price of at most 100 percent and a term longer than zero years`);
    if (pp.loan && ![pp.loan.sharePct, pp.loan.ratePct, pp.loan.termYears].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)) throw new PlanError(`realEstate.${r.id}.plannedPurchase.loan needs its share of the price, its rate and its term`);
  }
  const property: PropertyState = {
    value: new Float64Array(plan.realEstate.map((r) => r.value)),
    mortgage: new Float64Array(plan.realEstate.map((r) => (r.plannedPurchase ? 0 : (r.mortgage?.balance ?? 0)))),
    sold: new Uint8Array(plan.realEstate.map((r) => (r.plannedPurchase ? 1 : 0))),
    pending: new Uint8Array(plan.realEstate.map((r) => (r.plannedPurchase ? 1 : 0))),
    payment: new Float64Array(plan.realEstate.map((r) => (r.mortgage ? r.mortgage.paymentMonthly + (r.mortgage.extraMonthly ?? 0) : 0))),
    ratePct: new Float64Array(plan.realEstate.map((r) => r.mortgage?.ratePct ?? 0)),
    // no purchase price: a sale's gain is measured from today's value (issue 90)
    basis: new Float64Array(plan.realEstate.map((r) => givenPurchasePrice(r) ?? r.value)),
  };
  const debts = plan.debts ?? [];
  const debt: DebtState = { owed: new Float64Array(debts.map((d) => Math.max(0, d.balance))) };
  for (const d of debts) {
    const pay = d.paymentMonthly + (d.extraMonthly ?? 0);
    if (d.balance > 0 && pay <= (d.balance * d.ratePct) / 100 / 12) warnings.add(`the payment on "${d.label}" does not cover its interest; the plan pays the interest only and the balance never falls`);
  }
  // Decision 90: the order within a tier is by each account's expected growth, so the band's rates are set before it
  // is built (they used to be zero here, which left every tier in the plan's listing order). A Monte Carlo path keeps
  // this order: "lowest growth first" means expected growth, not one year's draw.
  setYearRates(book, plan.assumptions.returnProfile, options.band, options.startYear);
  const order = withdrawalOrder(book, plan.withdrawal.order.filter((t) => t !== 'cash'), plan.withdrawal.withinTier);
  // Decision 90: cash accounts other than the one income lands in. They pay for spending before any savings are drawn.
  const spareCash: number[] = [];
  for (let i = 0; i < book.ids.length; i++) if (book.treatment[i] === 'cash' && i !== book.cashIndex) spareCash.push(i);
  const ctx: Context = {
    plan,
    resolver,
    band: options.band,
    startYear: options.startYear,
    endYear,
    lean: options.lean === true,
    yearlyReturnPct: options.yearlyReturnPct,
    people,
    deathYear,
    inflation,
    country,
    book,
    order,
    spareCash,
    contributor,
    withdraw: (need, isEarly, rec) => withdrawByOrder(book, order, need, isEarly, rec),
    optionalSpendingPct: 100,
    optionalSpent: 0,
    deferredBudget: Infinity,
    deferredLeft: Infinity,
    ceilingActive: false,
    ceilingRothFirst: false,
    climbAmount: 0,
    careStraddle: null,
    onClimbTrial: options.onClimbTrial,
    trace: undefined,
    property,
    debt,
    basis,
    warnings,
    priceRatioCache: new Map(),
    homeCosts: [],
  };
  ctxRef = ctx;
  country.start();
  return ctx;
}

function ratiosFor(ctx: Context, locationId: string, homeLocationId: string): Record<BudgetCategory, number> {
  const key = `${locationId}|${homeLocationId}`;
  let r = ctx.priceRatioCache.get(key);
  if (!r) {
    const out: Basis[] = [];
    r = priceRatios(ctx.resolver, locationId, homeLocationId, out);
    for (const b of out) ctx.basis.set(keyOf(b), b);
    ctx.priceRatioCache.set(key, r);
  }
  return r;
}

function yearConstants(ctx: Context, year: number): YearConstants {
  const { plan, people } = ctx;
  const ages = people.map((p) => ageAtYearEnd(p.birth, year));
  const alive = people.map((_, i) => year <= (ctx.deathYear[i] as number));
  const anyAlive = alive.some(Boolean);
  const factors = yearFactors(ctx.inflation, ctx.startYear, year);
  const segments = segmentsForYear(plan, year);
  const places: MonthPlace[] = [];
  for (let m = 1; m <= 12; m++) places.push(placeForMonth(plan, segments, { year, month: m }));
  const taxResidence = taxResidenceForYear(plan.household, year);
  const rules = ctx.country.yearRules({ year, ages, alive, taxResidence });
  const benefits = ctx.country.benefitsForYear({ year, alive });
  const lawContributions = ctx.country.yearContributions(contributionView(ctx, year, ages, alive, anyAlive, factors)).flatMap((c) => {
    const index = ctx.book.index.get(c.accountId);
    if (index === undefined) throw new PlanError(`a contribution names "${c.accountId}", which is not an account`);
    return c.amount > 0 && c.months.length > 0 ? [{ index, monthly: c.amount / c.months.length, months: c.months }] : [];
  });

  const itineraryMonthly = new Map<number, Record<BudgetCategory, number>>();
  const rentMonthly: number[] = new Array<number>(12).fill(0);
  for (let m = 0; m < 12; m++) {
    const seg = (places[m] as MonthPlace).segment;
    if (!seg) continue;
    if (seg.housing === 'rent') {
      if (seg.rentPerMonth === undefined) throw new PlanError(`calendar segment for ${year}-${m + 1} has housing "rent" without rentPerMonth`);
      rentMonthly[m] = seg.rentPerMonth * factors['housing']!;
    }
    if (seg.housing === 'itinerary') {
      if (seg.itineraryId === undefined) throw new PlanError(`calendar segment for ${year}-${m + 1} has housing "itinerary" without itineraryId`);
      const it = plan.itineraries.find((x) => x.id === seg.itineraryId);
      if (!it) throw new PlanError(`calendar segment for ${year}-${m + 1} names itinerary "${seg.itineraryId}" which does not exist`);
      if (!itineraryRunsInYear(it, year)) {
        ctx.warnings.add(`itinerary "${it.id}" is placed in ${year} but its recurrence does not run that year; the months were priced as home`);
        const home = places[m] as MonthPlace;
        places[m] = { locationId: home.homeLocationId, homeLocationId: home.homeLocationId, taxResidence: home.taxResidence, segment: null };
        continue;
      }
      const perTrip = itineraryCostByCategory(it);
      const months = segmentMonthCount(seg);
      const monthly = emptyByCategory();
      for (const c of BUDGET_CATEGORIES) monthly[c] = ((perTrip[c] / months) * factors[BUDGET_TO_INFLATION[c]]!);
      itineraryMonthly.set(m, monthly);
    }
  }

  const n = plan.realEstate.length;
  const propertyTax = new Float64Array(n);
  const firstYearHomes: YearConstants['firstYearHomes'] = [];
  const insurance = new Float64Array(n);
  const maintenance = new Float64Array(n);
  const appreciation = new Float64Array(n);
  plan.realEstate.forEach((re, i) => {
    if (ctx.property.sold[i] && !ctx.property.pending[i]) return;
    const housing = ctx.resolver.housing(re.locationId);
    if (housing) ctx.basis.set(keyOf(housing.basis), housing.basis);
    // A planned purchase is assessed from its own price and month (Decision 87): before it is bought, today's value.
    const pp = re.plannedPurchase;
    const assessed = pp ? { ...re, purchaseDate: pp.when, purchasePrice: ctx.property.pending[i] ? (ctx.property.value[i] as number) : (ctx.property.basis[i] as number) / (1 + (pp.closingCostPct ?? 0) / 100) } : re;
    const rule = housing?.value.propertyTax ?? null;
    const tax = ctx.country.propertyTax(assessed, rule, ctx.property.value[i] as number, year, factors['general']!);
    propertyTax[i] = tax.amount;
    // Decision 89: the household's figure, else the nearest pack in the chain that carries one (read figure by
    // figure, so a country figure serves a city whose own housing file has none), else zero with a warning.
    const used: Basis[] = [];
    const packFigure = (path: string): number | undefined => {
      const found = ctx.resolver.resolve<number>(re.locationId, path);
      if (found) {
        ctx.basis.set(keyOf(found.basis), found.basis);
        used.push(found.basis);
      }
      return found?.value;
    };
    const ins = re.insuranceAnnual ?? packFigure('housing.insuranceAnnual');
    if (ins === undefined) ctx.warnings.add(`"${re.label}" has no home insurance figure and no location pack carries one; its insurance is counted as zero`);
    insurance[i] = (ins ?? 0) * factors['insurance']!;
    // issue 109: the first year the property is the household's, as charged, with the rule and the pack rows behind it
    const firstYear = ctx.property.pending[i] ? pp!.when.year === year : year === ctx.startYear;
    if (firstYear) {
      const rows: Basis[] = [];
      if (rule && housing && tax.basis !== 'typed') {
        const row = (path: string, s: { asOf: string; source: string; sourceUrl: string }): Basis => ({ packId: housing.basis.packId, level: housing.basis.level, asOf: s.asOf, path, source: s.source, sourceUrl: s.sourceUrl });
        rows.push(row('housing.propertyTax.rate', rule.rate));
        if (tax.basis === 'capped' && rule.annualAssessmentCapPct) rows.push(row('housing.propertyTax.annualAssessmentCapPct', rule.annualAssessmentCapPct));
        for (const b of rows) ctx.basis.set(keyOf(b), b);
      }
      rows.push(...used); // issue 110: the insurance row when the premium came from a pack
      firstYearHomes.push({ index: i, cost: { realEstateId: re.id, year, propertyTaxBasis: tax.basis, ...(tax.basis !== 'typed' && rule ? { ratePct: rule.rate.value } : {}), basis: rows } });
    }
    const maint = re.maintenancePctOfValue ?? packFigure('housing.maintenancePctOfValue');
    if (maint === undefined) ctx.warnings.add(`"${re.label}" has no upkeep figure and no location pack carries one; its upkeep is counted as zero`);
    maintenance[i] = maint ?? 0;
    const appRate = re.appreciationCategory ? ctx.inflation.ratesPct[re.appreciationCategory] : plan.assumptions.inflationProfile.housingAppreciationPct;
    appreciation[i] = monthlyRate(appRate);
  });

  return {
    year,
    ages,
    alive,
    anyAlive,
    factors,
    generalFactor: factors['general']!,
    places,
    taxResidence,
    rules,
    benefits,
    itineraryMonthly,
    rentMonthly,
    propertyTaxAnnual: propertyTax,
    insuranceAnnual: insurance,
    maintenancePct: maintenance,
    appreciationMonthly: appreciation,
    householdSize: alive.filter(Boolean).length,
    lawContributions,
    firstYearHomes,
  };
}

/** What each stream pays in the year and each person's wages, as the ledger will count them (Decision 99). */
function contributionView(ctx: Context, year: number, ages: number[], alive: boolean[], anyAlive: boolean, factors: Record<string, number>): ContributionView {
  const people = ctx.people;
  const streams = new Map<string, { taxable: number; months: number[] }>();
  const wagesByPerson = people.map(() => 0);
  for (const s of ctx.plan.income) {
    const share = taxableShare(s);
    let taxable = 0;
    const months: number[] = [];
    for (let m = 1; m <= 12; m++) {
      const r = streamForMonth(s, { year, month: m }, (id) => alive[people.findIndex((p) => p.id === id)] ?? false, anyAlive);
      if (r.amount === 0) continue;
      months.push(m);
      taxable += r.amount * streamGrowth(s, year, (cat) => factors[cat]!) * share;
    }
    streams.set(s.id, { taxable, months });
    if (s.kind !== 'work') continue;
    const owner = s.ownerId === 'joint' ? -1 : people.findIndex((p) => p.id === s.ownerId);
    for (let i = 0; i < people.length; i++) if (owner < 0 || owner === i) wagesByPerson[i] = (wagesByPerson[i] as number) + taxable / (owner < 0 ? people.length : 1);
  }
  return { year, ages, generalFactor: factors['general']!, streams, wagesByPerson };
}

function streamIncomeEstimate(ctx: Context, yc: YearConstants): number {
  let sum = 0;
  for (let m = 1; m <= 12; m++) {
    for (const s of ctx.plan.income) {
      const share = taxableShare(s);
      if (share === 0) continue;
      const r = streamForMonth(s, { year: yc.year, month: m }, (id) => yc.alive[ctx.people.findIndex((p) => p.id === id)] ?? false, yc.anyAlive);
      sum += r.amount * streamGrowth(s, yc.year, (cat) => yc.factors[cat]!) * share;
    }
    for (let i = 0; i < ctx.people.length; i++) sum += yc.benefits[m - 1]![i] ?? 0;
  }
  return sum;
}

function yearView(ctx: Context, yc: YearConstants): YearView {
  return {
    year: yc.year,
    ages: yc.ages,
    alive: yc.alive,
    anyAlive: yc.anyAlive,
    householdSize: yc.householdSize,
    homeLocationId: yc.places[0]!.homeLocationId,
    taxResidence: yc.taxResidence,
    streamIncomeEstimate: () => streamIncomeEstimate(ctx, yc),
  };
}

function newAcc(ctx: Context): YearAcc {
  const n = ctx.book.ids.length;
  return {
    income: 0,
    incomeBySource: emptyIncomeBySource(),
    wages: 0,
    wagesByPerson: ctx.people.map(() => 0),
    selfEmployment: ctx.people.map(() => 0),
    pensions: 0,
    benefits: 0,
    employerMatch: 0,
    contributions: 0,
    preTax: 0,
    expenses: new Array<number>(BUDGET_CATEGORIES.length).fill(0),
    premiums: 0,
    oop: 0,
    oneTime: 0,
    growth: { growthByAccount: new Float64Array(n), interest: 0, qualifiedDividends: 0, ordinaryDividends: 0, taxExemptInterest: 0 },
    wd: emptyWithdrawalRecognised(n),
    tr: emptyTransferRecognised(),
    turnoverGain: 0,
    propertyGain: 0,
    rmdRequired: 0,
    distributed: new Float64Array(n),
    shortfallMonth: 0,
    debtPayments: 0,
    debtInterest: 0,
    mortgageInterest: 0,
    propertyTax: new Float64Array(ctx.plan.realEstate.length),
    insurance: new Float64Array(ctx.plan.realEstate.length),
    months: [],
  };
}

function yearIncomeFrom(acc: YearAcc, extraWd: WithdrawalRecognised | null): YearIncome {
  return {
    wages: acc.wages,
    wagesByPerson: [...acc.wagesByPerson],
    selfEmployment: [...acc.selfEmployment],
    pensions: acc.pensions,
    taxDeferredWithdrawals: acc.wd.taxDeferred + acc.tr.taxDeferredWithdrawals + (extraWd?.taxDeferred ?? 0),
    conversions: acc.tr.conversions,
    interest: acc.growth.interest,
    ordinaryDividends: acc.growth.ordinaryDividends,
    qualifiedDividends: acc.growth.qualifiedDividends,
    taxExemptInterest: acc.growth.taxExemptInterest,
    longTermGains: acc.wd.realisedGain + acc.tr.realisedGain + acc.turnoverGain + acc.propertyGain + (extraWd?.realisedGain ?? 0),
    realEstateGains: acc.propertyGain,
    benefits: acc.benefits,
    earlyWithdrawals: acc.wd.early + acc.tr.early + (extraWd?.early ?? 0),
    preTaxContributions: acc.preTax,
  };
}

function isEarlyFn(ctx: Context, ym: YearMonth): (i: number) => boolean {
  return (i) => {
    const owner = ctx.book.owner[i] as number;
    // a joint account follows whoever is alive (Decision 90)
    return ctx.country.isEarlyWithdrawal(owner >= 0 ? owner : Math.max(0, ctx.deathYear.findIndex((d) => d >= ym.year)), ym);
  };
}

/** Pay a tax bill: the conversion share from the accounts chosen for it, the rest from cash, then cover cash. */
function payTaxes(ctx: Context, total: number, conversionTax: number, events: TransferRecognised['conversionEvents'], isEarly: (i: number) => boolean, rec: WithdrawalRecognised): void {
  const book = ctx.book;
  let remaining = total;
  if (conversionTax > 0 && events.length > 0) {
    const sum = events.reduce((s, e) => s + e.amount, 0);
    for (const e of events) {
      const share = (conversionTax * e.amount) / sum;
      if (e.taxFromIndex === book.cashIndex) continue;
      const { taken, gain } = takeFrom(book, e.taxFromIndex, share);
      remaining -= taken;
      const t = book.treatment[e.taxFromIndex] as TaxTreatment;
      rec.byTreatment[t] += taken;
      rec.byAccount[e.taxFromIndex] = (rec.byAccount[e.taxFromIndex] as number) + taken;
      rec.realisedGain += gain;
      if (t === 'taxDeferred') {
        rec.taxDeferred += taken;
        if (!book.earlyExempt[e.taxFromIndex] && isEarly(e.taxFromIndex)) rec.early += taken;
      }
    }
  }
  book.balance[book.cashIndex] = (book.balance[book.cashIndex] as number) - remaining;
  coverCash(ctx, isEarly, rec);
}

function coverCash(ctx: Context, isEarly: (i: number) => boolean, rec: WithdrawalRecognised): void {
  const book = ctx.book;
  let cash = book.balance[book.cashIndex] as number;
  if (cash >= 0) return;
  // other cash accounts first: money moved between cash accounts is not a withdrawal from savings (Decision 90)
  for (const i of ctx.spareCash) {
    if (cash >= 0) break;
    const { taken } = takeFrom(book, i, -cash);
    cash += taken;
  }
  if (cash < 0) cash += ctx.withdraw(-cash, isEarly, rec);
  book.balance[book.cashIndex] = cash;
}

function runYear(ctx: Context, yc: YearConstants, hc: HealthcarePlanYear): YearOutcome {
  const { plan, book, people } = ctx;
  const year = yc.year;
  const acc = newAcc(ctx);
  ctx.deferredLeft = ctx.deferredBudget;
  ctx.optionalSpent = 0;
  setYearRates(book, plan.assumptions.returnProfile, ctx.band, year, ctx.yearlyReturnPct);
  const n = book.ids.length;
  const openingLiquid = liquidTotal(book);
  let equityStart = 0;
  for (let i = 0; i < plan.realEstate.length; i++) if (!ctx.property.sold[i]) equityStart += (ctx.property.value[i] as number) - (ctx.property.mortgage[i] as number);
  const debtStart = sumOwed(ctx.debt.owed);
  const premiumMonthly = hc.premiumsMonthly.reduce((a, b) => a + b, 0);
  const oopMonthly = hc.oopAnnual.reduce((a, b) => a + b, 0) / 12;
  let equityReleased = 0;
  let equityBought = 0;
  let climbMoved = { converted: 0, withdrawn: 0, exhausted: false };
  // conversion events from this index on are the policy's, not the plan's
  let policyEventsFrom = Infinity;

  for (let m = 1; m <= 12; m++) {
    const ym: YearMonth = { year, month: m };
    const place = yc.places[m - 1] as MonthPlace;
    const isEarly = isEarlyFn(ctx, ym);
    const expenses = emptyByCategory();
    let monthIncome = 0;
    // taken at the start of the month, so a named expense or a purchase paid from savings shows in its month (Decision 90)
    const wdBefore = { ...acc.wd.byTreatment };

    // Income streams.
    for (const s of plan.income) {
      const r = streamForMonth(s, ym, (id) => yc.alive[people.findIndex((p) => p.id === id)] ?? false, yc.anyAlive);
      if (r.amount === 0) continue;
      const amount = r.amount * streamGrowth(s, year, (cat) => yc.factors[cat]!);
      monthIncome += amount;
      acc.incomeBySource[s.kind === 'selfEmployment' ? 'work' : s.kind] += amount;
      const share = taxableShare(s);
      if (share > 0) {
        const owner = s.ownerId === 'joint' ? -1 : people.findIndex((p) => p.id === s.ownerId);
        if (s.kind === 'work') {
          acc.wages += amount * share;
          // a joint stream's wages are shared equally (Decision 99: the self-employment tax reads wages per person)
          for (let i = 0; i < people.length; i++) if (owner < 0 || owner === i) acc.wagesByPerson[i] = (acc.wagesByPerson[i] as number) + (amount * share) / (owner < 0 ? people.length : 1);
        } else if (s.kind === 'selfEmployment') acc.selfEmployment[owner] = (acc.selfEmployment[owner] as number) + amount * share;
        else acc.pensions += amount * share;
      }
      const dest = s.toAccountId !== undefined ? book.index.get(s.toAccountId) : book.cashIndex;
      if (dest === undefined) throw new PlanError(`income.${s.id}.toAccountId "${s.toAccountId}" is not an account`);
      addTo(book, dest, amount);
    }
    // Social insurance benefits.
    const bMonth = yc.benefits[m - 1] as number[];
    for (let i = 0; i < people.length; i++) {
      const b = bMonth[i] ?? 0;
      if (b <= 0) continue;
      monthIncome += b;
      acc.benefits += b;
      acc.incomeBySource.socialInsurance += b;
      addTo(book, book.cashIndex, b);
    }
    // Rental income.
    plan.realEstate.forEach((re, i) => {
      // a home bought this month earns this month's rent: the purchase itself runs further down (Decision 90)
      const boughtNow = ctx.property.pending[i] === 1 && re.plannedPurchase !== undefined && compareYearMonth(re.plannedPurchase.when, ym) === 0;
      if ((ctx.property.sold[i] && !boughtNow) || re.rentalIncomeAnnual === undefined) return;
      const r = (re.rentalIncomeAnnual / 12) * yc.factors['housing']!;
      monthIncome += r;
      acc.pensions += r;
      acc.incomeBySource.rental += r;
      addTo(book, book.cashIndex, r);
    });
    acc.income += monthIncome;

    // Contributions.
    const contribByTreatment: Record<TaxTreatment, number> = { taxable: 0, taxDeferred: 0, taxFree: 0, cash: 0 };
    // what the country's law worked out from the year's own income, paid from cash by the owner (Decision 99)
    for (const c of yc.lawContributions) {
      if (!c.months.includes(m)) continue;
      book.balance[book.cashIndex] = (book.balance[book.cashIndex] as number) - c.monthly;
      addTo(book, c.index, c.monthly);
      acc.contributions += c.monthly;
      const t = book.treatment[c.index] as TaxTreatment;
      contribByTreatment[t] += c.monthly;
      if (t === 'taxDeferred') acc.preTax += c.monthly;
    }
    plan.accounts.forEach((a, i) => {
      for (const c of a.contributions) {
        if (compareYearMonth(c.from, ym) > 0 || (c.to !== null && compareYearMonth(ym, c.to) > 0)) continue;
        // the person who pays in, not whoever holds the account now (Decision 90)
        const owner = ctx.contributor[i] as number;
        if (owner >= 0 && !yc.alive[owner]) continue;
        const f = c.inflates ? yc.generalFactor : 1;
        const own = (c.amountPerYear / 12) * f;
        const match = ((c.employerMatchPerYear ?? 0) / 12) * f;
        book.balance[book.cashIndex] = (book.balance[book.cashIndex] as number) - own;
        addTo(book, i, own + match);
        acc.contributions += own;
        acc.employerMatch += match;
        contribByTreatment[a.taxTreatment] += own + match;
        if (a.taxTreatment === 'taxDeferred') acc.preTax += own;
      }
    });

    // Budget lines.
    // Amounts are stored in the plan's home-location currency (Decision 5): a follows-me line is repriced against
    // that home wherever the month is spent, whether the calendar or a relocation put the household there.
    const storageHome = plan.household.homeLocationId;
    const onItinerary = place.segment?.housing === 'itinerary' && yc.itineraryMonthly.has(m - 1);
    const ratios = place.locationId !== storageHome && !onItinerary ? ratiosFor(ctx, place.locationId, storageHome) : null;
    for (const line of plan.budget) {
      const base = lineMonthlyAmount(line, ym);
      if (base === 0) continue;
      let amount = base * yc.factors[BUDGET_TO_INFLATION[line.category]]!;
      if (!line.essential && ctx.optionalSpendingPct !== 100) amount *= ctx.optionalSpendingPct / 100;
      if (line.scope === 'follows-me') {
        if (onItinerary) continue;
        if (ratios) amount *= ratios[line.category];
      }
      if (!line.essential) ctx.optionalSpent += amount;
      expenses[line.category] += amount;
    }
    const legs = yc.itineraryMonthly.get(m - 1);
    if (legs) for (const c of BUDGET_CATEGORIES) expenses[c] += legs[c];
    expenses.housing += yc.rentMonthly[m - 1] as number;

    // Real estate.
    plan.realEstate.forEach((re, i) => {
      if (ctx.property.pending[i]) {
        const pp = re.plannedPurchase!;
        if (compareYearMonth(pp.when, ym) !== 0) {
          ctx.property.value[i] = (ctx.property.value[i] as number) * (1 + (yc.appreciationMonthly[i] as number));
          return;
        }
        // Decision 87: buy at this month's value. The price less the loan comes from the named account (what it lacks,
        // from cash); the closing cost is the month's housing spending, paid from cash with the other expenses.
        const price = ctx.property.value[i] as number;
        const closing = (price * (pp.closingCostPct ?? 0)) / 100;
        const loan = pp.loan ? (price * Math.min(100, Math.max(0, pp.loan.sharePct))) / 100 : 0;
        const idx = book.index.get(pp.fromAccountId);
        if (idx === undefined) throw new PlanError(`realEstate.${re.id}.plannedPurchase.fromAccountId "${pp.fromAccountId}" is not an account`);
        const down = price - loan;
        const { taken, gain } = takeFrom(book, idx, down);
        if (idx !== book.cashIndex) {
          const t = book.treatment[idx] as TaxTreatment;
          acc.wd.byTreatment[t] += taken;
          acc.wd.byAccount[idx] = (acc.wd.byAccount[idx] as number) + taken;
          acc.wd.realisedGain += gain;
          if (t === 'taxDeferred') {
            acc.wd.taxDeferred += taken;
            if (!book.earlyExempt[idx] && isEarly(idx)) acc.wd.early += taken;
          }
        }
        book.balance[book.cashIndex] = (book.balance[book.cashIndex] as number) - (down - taken);
        expenses.housing += closing;
        equityBought += price - loan;
        ctx.property.mortgage[i] = loan;
        ctx.property.ratePct[i] = pp.loan?.ratePct ?? 0;
        ctx.property.payment[i] = pp.loan ? loanPayment(loan, pp.loan.ratePct, pp.loan.termYears) : 0;
        ctx.property.basis[i] = price + closing;
        ctx.property.pending[i] = 0;
        ctx.property.sold[i] = 0;
      }
      if (ctx.property.sold[i]) return;
      if ((ctx.property.mortgage[i] as number) > 0 && (!re.mortgage?.endDate || compareYearMonth(ym, re.mortgage.endDate) <= 0)) {
        const step = mortgageStep(ctx.property.mortgage[i] as number, ctx.property.ratePct[i] as number, ctx.property.payment[i] as number);
        ctx.property.mortgage[i] = step.balanceAfter;
        expenses.housing += step.payment;
        acc.mortgageInterest += step.interest;
      }
      // Decision 90: the end date is the household saying the loan is gone by then. What its payments have not cleared
      // is paid in that month (or at once, when the date is already past) instead of staying owed for ever.
      const owedAtEnd = ctx.property.mortgage[i] as number;
      if (owedAtEnd > 0 && re.mortgage?.endDate && compareYearMonth(ym, re.mortgage.endDate) >= 0) {
        if (owedAtEnd > (ctx.property.payment[i] as number) + 0.005) ctx.warnings.add(`the payments on "${re.label}" do not clear its mortgage by its end date; what is still owed is paid in that month`);
        expenses.housing += owedAtEnd;
        ctx.property.mortgage[i] = 0;
      }
      acc.propertyTax[i] = (acc.propertyTax[i] as number) + (yc.propertyTaxAnnual[i] as number) / 12;
      acc.insurance[i] = (acc.insurance[i] as number) + (yc.insuranceAnnual[i] as number) / 12;
      expenses.housing += (yc.propertyTaxAnnual[i] as number) / 12 + (yc.insuranceAnnual[i] as number) / 12 + (((yc.maintenancePct[i] as number) / 100) * (ctx.property.value[i] as number)) / 12;
      ctx.property.value[i] = (ctx.property.value[i] as number) * (1 + (yc.appreciationMonthly[i] as number));
      if (re.plannedSale && compareYearMonth(re.plannedSale.when, ym) === 0) {
        const exclusion = re.plannedSale.gainExclusionOverride ?? ctx.country.primaryHomeGainExclusion(yc.rules);
        const sale = sellProperty({ ...re, purchasePrice: ctx.property.basis[i] as number }, ctx.property.value[i] as number, ctx.property.mortgage[i] as number, re.plannedSale.sellingCostPct, exclusion);
        const dest = book.index.get(re.plannedSale.proceedsToAccountId);
        if (dest === undefined) throw new PlanError(`realEstate.${re.id}.plannedSale.proceedsToAccountId "${re.plannedSale.proceedsToAccountId}" is not an account`);
        const released = sale.grossPrice - sale.mortgagePaidOff;
        if (released >= 0) addTo(book, dest, released);
        else book.balance[book.cashIndex] = (book.balance[book.cashIndex] as number) + released;
        expenses.housing += sale.sellingCost;
        equityReleased += released;
        acc.propertyGain += sale.taxableGain;
        ctx.property.value[i] = 0;
        ctx.property.mortgage[i] = 0;
        ctx.property.sold[i] = 1;
      }
    });

    // Debts other than a mortgage (Decision 75): the payment, then any extra and a lump sum due this month, from cash.
    let monthDebt = 0;
    (plan.debts ?? []).forEach((d, i) => {
      const owed = ctx.debt.owed[i] as number;
      if (owed <= 0) return;
      const step = mortgageStep(owed, d.ratePct, d.paymentMonthly + (d.extraMonthly ?? 0));
      let after = step.balanceAfter;
      let paid = step.payment;
      if (d.lumpSum && compareYearMonth(d.lumpSum.when, ym) === 0 && after > 0) {
        const lump = Math.min(after, Math.max(0, d.lumpSum.amount));
        after -= lump;
        paid += lump;
      }
      ctx.debt.owed[i] = after;
      acc.debtInterest += step.interest;
      monthDebt += paid;
    });
    acc.debtPayments += monthDebt;
    book.balance[book.cashIndex] = (book.balance[book.cashIndex] as number) - monthDebt;

    // Pay the month's expenses and healthcare from cash.
    let monthExpenses = 0;
    for (let c = 0; c < BUDGET_CATEGORIES.length; c++) {
      const v = expenses[BUDGET_CATEGORIES[c] as BudgetCategory];
      acc.expenses[c] = (acc.expenses[c] as number) + v;
      monthExpenses += v;
    }
    acc.premiums += premiumMonthly;
    acc.oop += oopMonthly;
    book.balance[book.cashIndex] = (book.balance[book.cashIndex] as number) - monthExpenses - premiumMonthly - oopMonthly;

    // One-time expenses.
    for (const o of plan.oneTime) {
      if (compareYearMonth(o.when, ym) !== 0) continue;
      const amount = o.amount * yc.factors[BUDGET_TO_INFLATION[o.category]]!;
      acc.oneTime += amount;
      if (o.fromAccountId !== undefined) {
        const idx = book.index.get(o.fromAccountId);
        if (idx === undefined) throw new PlanError(`oneTime.${o.id}.fromAccountId "${o.fromAccountId}" is not an account`);
        const { taken, gain } = takeFrom(book, idx, amount);
        const t = book.treatment[idx] as TaxTreatment;
        if (idx !== book.cashIndex) {
          acc.wd.byTreatment[t] += taken;
          acc.wd.byAccount[idx] = (acc.wd.byAccount[idx] as number) + taken;
          acc.wd.realisedGain += gain;
          if (t === 'taxDeferred') {
            acc.wd.taxDeferred += taken;
            if (!book.earlyExempt[idx] && isEarly(idx)) acc.wd.early += taken;
          }
        }
        book.balance[book.cashIndex] = (book.balance[book.cashIndex] as number) - (amount - taken);
      } else {
        book.balance[book.cashIndex] = (book.balance[book.cashIndex] as number) - amount;
      }
    }

    // Transfers and conversions dated this month.
    for (const t of plan.transfers) {
      if (compareYearMonth(t.when, ym) !== 0) continue;
      const before = acc.tr.taxDeferredWithdrawals;
      applyTransfer(book, plan, t, isEarly, acc.tr);
      // money moved out of a tax-deferred account (not a conversion) counts toward its required distribution (Decision 90)
      const from = book.index.get(t.fromAccountId);
      if (from !== undefined) acc.distributed[from] = (acc.distributed[from] as number) + (acc.tr.taxDeferredWithdrawals - before);
    }

    // Cover any cash shortfall by the withdrawal order.
    coverCash(ctx, isEarly, acc.wd);
    // nothing left to pay from: the first such month marks the year (Decision 90)
    if (acc.shortfallMonth === 0 && (book.balance[book.cashIndex] as number) < -0.005) acc.shortfallMonth = m;

    // Growth at month end.
    growMonth(book, acc.growth);

    if (!ctx.lean) {
      const withdrawals: Record<TaxTreatment, number> = {
        taxable: acc.wd.byTreatment.taxable - wdBefore.taxable,
        taxDeferred: acc.wd.byTreatment.taxDeferred - wdBefore.taxDeferred,
        taxFree: acc.wd.byTreatment.taxFree - wdBefore.taxFree,
        cash: 0,
      };
      const balancesEnd: Record<string, number> = {};
      for (let i = 0; i < n; i++) balancesEnd[book.ids[i] as string] = book.balance[i] as number;
      acc.months.push({
        year,
        month: m,
        locationId: place.locationId,
        homeLocationId: place.homeLocationId,
        expenses,
        healthcare: { premiums: premiumMonthly, outOfPocket: oopMonthly },
        income: monthIncome,
        withdrawals,
        contributions: contribByTreatment,
        balancesEnd,
      });
    }
  }

  // December: turnover, required distributions, taxes.
  const decEarly = isEarlyFn(ctx, { year, month: 12 });
  const wdBeforeSettlement = { ...acc.wd.byTreatment };
  for (let i = 0; i < n; i++) acc.turnoverGain += realiseTurnover(book, i);
  for (let i = 0; i < n; i++) {
    if (book.treatment[i] !== 'taxDeferred') continue;
    const owner = book.owner[i] as number;
    // a joint account follows whoever is alive (Decision 90)
    const pi = owner >= 0 ? owner : yc.alive.findIndex(Boolean);
    if (pi < 0 || !yc.alive[pi]) continue;
    const req = ctx.country.requiredDistribution(pi, yc.ages[pi] as number, book.priorYearEnd[i] as number);
    if (req <= 0) continue;
    acc.rmdRequired += req;
    const shortfall = req - (acc.wd.byAccount[i] as number) - (acc.distributed[i] as number);
    if (shortfall > 0) {
      const { taken } = takeFrom(book, i, shortfall);
      acc.wd.byTreatment.taxDeferred += taken;
      acc.wd.byAccount[i] = (acc.wd.byAccount[i] as number) + taken;
      acc.wd.taxDeferred += taken;
      addTo(book, book.cashIndex, taken);
    }
  }
  // The climb's movement (Decision 107): December, after every withdrawal the year itself makes, the required
  // distributions above among them, so it never moves money one of them needs.
  if (ctx.climbAmount > 0) {
    policyEventsFrom = acc.tr.conversionEvents.length;
    climbMoved = moveForClimb(ctx, ctx.climbAmount, decEarly, acc);
  }

  // Tax settlement: iterate because a sale made to pay the bill is itself income of the year.
  const country = ctx.country;
  let inputs = yearIncomeFrom(acc, null);
  let tax = country.tax(yc.rules, inputs);
  let conversionTax = 0;
  const withoutConversions = (inp: YearIncome): number => country.tax(yc.rules, { ...inp, conversions: 0 }).total;
  // paying `amount` on a copy of the book, with `share` of it the conversion's part, and the income that leaves
  const simulate = (amount: number, share: number): YearIncome => {
    const snap = snapshot(book);
    const left = ctx.deferredLeft;
    const sim = emptyWithdrawalRecognised(n);
    payTaxes(ctx, amount, share, acc.tr.conversionEvents, decEarly, sim);
    restore(book, snap);
    ctx.deferredLeft = left;
    return yearIncomeFrom(acc, sim);
  };
  // each pass returns the tax that paying `amount` leaves, and depends on nothing but `amount`: the conversion's part
  // of the bill (the bill less the tax without the conversion) is settled first, on the income that same payment
  // leaves, so a pass never carries the split of an earlier one (Codex round 1 on #65). settleTax then finds the amount
  // that pays exactly its own tax (issue 62).
  const settled = settleTax((amount) => {
    let share = 0;
    if (acc.tr.conversions > 0) {
      share = amount - withoutConversions(inputs);
      for (let i = 0; i < 40; i++) {
        const next = amount - withoutConversions(simulate(amount, share));
        // settled well inside half a cent, so the step is smooth enough for settleTax to certify its answer
        const stable = Math.abs(next - share) < 1e-6;
        share = next;
        if (stable) break;
      }
    }
    conversionTax = share;
    inputs = simulate(amount, share);
    tax = country.tax(yc.rules, inputs);
    return tax.total;
  }, tax.total);
  if (!settled.converged) ctx.warnings.add(`${year}: tax settlement did not settle; the last two estimates differed by $${Math.round(settled.gap).toLocaleString('en-US')}`);
  conversionTax = acc.tr.conversions > 0 ? tax.total - withoutConversions(inputs) : 0;
  payTaxes(ctx, tax.total, conversionTax, acc.tr.conversionEvents, decEarly, acc.wd);
  // a tax bill nothing is left to pay marks December when no earlier month ran short (Decision 90)
  if (acc.shortfallMonth === 0 && (book.balance[book.cashIndex] as number) < -0.005) acc.shortfallMonth = 12;
  country.closeYear(year, tax);
  if (!ctx.lean) {
    // The December row carries the year-end settlement: forced distributions and the sales that paid the tax.
    const dec = acc.months[11] as MonthRow;
    for (const t of ['taxable', 'taxDeferred', 'taxFree'] as const) dec.withdrawals[t] += acc.wd.byTreatment[t] - wdBeforeSettlement[t];
    for (let i = 0; i < n; i++) dec.balancesEnd[book.ids[i] as string] = book.balance[i] as number;
  }

  // Conversion reports.
  const conversionReports: ConversionYearReport[] = [];
  if (acc.tr.conversionEvents.length > 0) {
    const effect = country.conversionEffect(yc.rules, tax, inputs, hc);
    for (const [k, e] of acc.tr.conversionEvents.entries()) {
      const share = e.amount / acc.tr.conversions;
      conversionReports.push({
        year,
        amount: e.amount,
        federalTax: effect.nationalTax * share,
        stateTax: effect.regionalTax * share,
        stateJurisdiction: yc.taxResidence,
        marginalRatePct: effect.marginalRatePct,
        paidFromAccountId: book.ids[e.taxFromIndex] as string,
        premiumEffect: effect.premiumEffect * share,
        ...(k >= policyEventsFrom ? { byPolicy: true as const } : {}),
      });
    }
  }

  // Close the year.
  const liquidEnd = liquidTotal(book);
  let equityEnd = 0;
  for (let i = 0; i < plan.realEstate.length; i++) if (!ctx.property.sold[i]) equityEnd += (ctx.property.value[i] as number) - (ctx.property.mortgage[i] as number);
  const debtEnd = sumOwed(ctx.debt.owed);
  for (let i = 0; i < n; i++) book.priorYearEnd[i] = book.balance[i] as number;
  // Accounts of a person who dies this year pass to the survivor.
  for (let i = 0; i < n; i++) {
    const owner = book.owner[i] as number;
    if (owner >= 0 && year === ctx.deathYear[owner]) {
      const survivor = people.findIndex((_, k) => k !== owner && (ctx.deathYear[k] as number) > year);
      if (survivor >= 0) book.owner[i] = survivor;
    }
  }

  const expensesByCategory = emptyByCategory();
  let expensesTotal = 0;
  const groups = emptyGroups();
  BUDGET_CATEGORIES.forEach((c, k) => {
    const v = acc.expenses[k] as number;
    expensesByCategory[c] = v;
    expensesTotal += v;
    groups[CATEGORY_GROUP[c]] += v;
  });
  groups.healthcare += acc.premiums + acc.oop;
  groups.debt = acc.debtInterest;
  const growth: Record<string, number> = {};
  const balancesEnd: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    growth[book.ids[i] as string] = acc.growth.growthByAccount[i] as number;
    balancesEnd[book.ids[i] as string] = book.balance[i] as number;
  }
  const ages: Record<string, number> = {};
  const alive: Record<string, boolean> = {};
  people.forEach((p, i) => {
    ages[p.id] = yc.ages[i] as number;
    alive[p.id] = yc.alive[i] as boolean;
  });
  const deflator = generalDeflator(ctx.inflation, ctx.startYear, year);
  const lived = livedDeflator(ctx.inflation, ctx.startYear, year);
  const closing = liquidEnd + equityEnd - debtEnd;
  const attribution: Attribution = {
    scope: 'year',
    year,
    opening: openingLiquid + equityStart - debtStart,
    growthByAccount: growth,
    contributions: acc.employerMatch,
    income: acc.income,
    spendingByGroup: groups,
    taxes: { income: tax.ordinaryTax, capitalGains: tax.capitalGainsTax, surcharges: tax.surtax + tax.additionalMedicareTax + tax.payrollTax + tax.selfEmploymentTax, penalties: tax.penalties, state: tax.stateTax },
    oneTime: acc.oneTime,
    // On a sale the equity becomes liquid; counting the released amount here keeps the line to appreciation and
    // principal paid, and the selling cost shows once, under housing spending.
    homeEquityChange: equityEnd - equityStart + equityReleased - equityBought,
    closing,
    deflationToToday: deflationAmount(closing, deflator),
    closingToday: toToday(closing, deflator),
  };
  const row: YearRow = {
    year,
    ages,
    netWorthStart: attribution.opening,
    netWorthEnd: closing,
    liquidStart: openingLiquid,
    liquidEnd,
    homeEquityEnd: equityEnd,
    income: acc.income,
    incomeBySource: { ...acc.incomeBySource },
    expenses: expensesTotal,
    expensesByCategory,
    healthcare: acc.premiums + acc.oop,
    oneTime: acc.oneTime,
    taxes: tax,
    growth,
    contributions: acc.contributions + acc.employerMatch,
    contributionsOwn: acc.contributions,
    homeSaleProceeds: equityReleased,
    ...(equityBought > 0 ? { homePurchase: equityBought } : {}),
    withdrawals: acc.wd.byTreatment.taxable + acc.wd.byTreatment.taxDeferred + acc.wd.byTreatment.taxFree,
    ...(ctx.trace ? { strategy: { ...ctx.trace } } : {}),
    rmd: acc.rmdRequired,
    ...(acc.shortfallMonth > 0 ? { shortfallMonth: acc.shortfallMonth } : {}),
    conversions: acc.tr.conversions,
    balancesEnd,
    deflator,
    livedDeflator: lived,
    wages: acc.wages,
    benefits: acc.benefits,
    magi: country.reportedIncome(tax),
    taxExemptInterest: acc.growth.taxExemptInterest,
    taxResidence: yc.taxResidence,
    filingStatus: yc.rules.filing,
    alive,
    healthcarePremiums: acc.premiums,
    healthcareOutOfPocket: acc.oop,
    debtPayments: acc.debtPayments,
    debtInterest: acc.debtInterest,
    debtOwedEnd: debtEnd,
    mortgageInterest: acc.mortgageInterest,
    mortgageOwedEnd: sumMortgages(ctx),
    loansOwedEnd: loansOwed(ctx),
  };
  // a row reports the income the year ended with, not the income its cover was priced on; the cover is not repriced
  const healthcareRows = hc.rows.map((r) => (r.cliff ? { ...r, cliff: { ...r.cliff, projectedIncome: row.magi, distance: r.cliff.thresholdIncome - row.magi } } : r));
  return { row, months: acc.months, tax, attribution, conversionReports, healthcareRows, propertyTax: acc.propertyTax, insurance: acc.insurance, climb: climbMoved };
}

/**
 * The climb's movement (Decision 107): `amount` out of the tax-deferred accounts in the withdrawal order. Each
 * account's part is converted into the first tax-free account, in the plan's account order, with the same owner;
 * where that owner has none it is withdrawn and kept as cash, an early withdrawal when the owner is under the age.
 * An account a plan conversion of the year names to pay its tax is taken last, so the tax settled afterwards still
 * finds its money there unless every other tax-deferred account has been used.
 */
function moveForClimb(ctx: Context, amount: number, isEarly: (i: number) => boolean, acc: YearAcc): { converted: number; withdrawn: number; exhausted: boolean } {
  const book = ctx.book;
  let left = amount;
  let converted = 0;
  let withdrawn = 0;
  const payers = new Set(acc.tr.conversionEvents.map((e) => e.taxFromIndex));
  for (const i of [...ctx.order.filter((k) => !payers.has(k)), ...ctx.order.filter((k) => payers.has(k))]) {
    if (left <= 0) break;
    if (book.treatment[i] !== 'taxDeferred') continue;
    let to = -1;
    for (let k = 0; k < book.ids.length; k++) {
      if (book.treatment[k] === 'taxFree' && book.owner[k] === book.owner[i]) {
        to = k;
        break;
      }
    }
    const { taken } = takeFrom(book, i, left);
    if (taken <= 0) continue;
    left -= taken;
    if (to >= 0) {
      addTo(book, to, taken);
      acc.tr.conversions += taken;
      acc.tr.conversionEvents.push({ transferId: 'strategy.incomeCeiling.climb', amount: taken, taxFromIndex: defaultTaxFromIndex(ctx.plan, book) });
      converted += taken;
    } else {
      addTo(book, book.cashIndex, taken);
      acc.wd.byTreatment.taxDeferred += taken;
      acc.wd.byAccount[i] = (acc.wd.byAccount[i] as number) + taken;
      acc.wd.taxDeferred += taken;
      if (!book.earlyExempt[i] && isEarly(i)) acc.wd.early += taken;
      withdrawn += taken;
    }
  }
  let deferredLeft = 0;
  for (let i = 0; i < book.ids.length; i++) if (book.treatment[i] === 'taxDeferred') deferredLeft += book.balance[i] as number;
  return { converted, withdrawn, exhausted: deferredLeft <= 0.005 };
}

function snapshotAll(ctx: Context): { book: ReturnType<typeof snapshot>; prior: Float64Array; value: Float64Array; mortgage: Float64Array; sold: Uint8Array; pending: Uint8Array; payment: Float64Array; ratePct: Float64Array; basis: Float64Array; debt: Float64Array; country: unknown; warnings: Set<string> } {
  return {
    book: snapshot(ctx.book),
    prior: ctx.book.priorYearEnd.slice(),
    value: ctx.property.value.slice(),
    mortgage: ctx.property.mortgage.slice(),
    sold: ctx.property.sold.slice(),
    pending: ctx.property.pending.slice(),
    payment: ctx.property.payment.slice(),
    ratePct: ctx.property.ratePct.slice(),
    basis: ctx.property.basis.slice(),
    debt: ctx.debt.owed.slice(),
    country: ctx.country.snapshot(),
    warnings: new Set(ctx.warnings),
  };
}

function sumOwed(owed: Float64Array): number {
  let s = 0;
  for (let i = 0; i < owed.length; i++) s += owed[i] as number;
  return s;
}

function sumMortgages(ctx: Context): number {
  let s = 0;
  for (let i = 0; i < ctx.plan.realEstate.length; i++) if (!ctx.property.sold[i]) s += ctx.property.mortgage[i] as number;
  return s;
}

/** Each loan's balance at year end: debts by id, mortgages by their property's id (only properties that carry one). */
function loansOwed(ctx: Context): Record<string, number> {
  const out: Record<string, number> = {};
  (ctx.plan.debts ?? []).forEach((d, i) => {
    out[d.id] = ctx.debt.owed[i] as number;
  });
  ctx.plan.realEstate.forEach((r, i) => {
    if (r.mortgage || r.plannedPurchase?.loan) out[r.id] = ctx.property.sold[i] ? 0 : (ctx.property.mortgage[i] as number);
  });
  return out;
}

function restoreAll(ctx: Context, s: ReturnType<typeof snapshotAll>): void {
  restore(ctx.book, s.book);
  ctx.book.priorYearEnd.set(s.prior);
  ctx.property.value.set(s.value);
  ctx.property.mortgage.set(s.mortgage);
  ctx.property.sold.set(s.sold);
  ctx.property.pending.set(s.pending);
  ctx.property.payment.set(s.payment);
  ctx.property.ratePct.set(s.ratePct);
  ctx.property.basis.set(s.basis);
  ctx.debt.owed.set(s.debt);
  ctx.country.restore(s.country);
  // a copy, so one snapshot can be restored more than once (Decision 90)
  ctx.warnings = new Set(s.warnings);
}

export function sanityLine(nominalReturnPct: number, generalInflationPct: number, horizonYears: number, firstYearSpending: number, liquidAtFirstRetirementYear: number): SanityLine {
  const real = nominalReturnPct - generalInflationPct;
  return {
    nominalReturnPct,
    generalInflationPct,
    realReturnPct: real,
    realDoublingYears: real > 0 ? 72 / real : null,
    horizonYears,
    horizonMultipleBeforeSpending: compound(nominalReturnPct, horizonYears),
    firstYearSpendingShareOfLiquidPct: liquidAtFirstRetirementYear > 0 ? (firstYearSpending / liquidAtFirstRetirementYear) * 100 : 0,
  };
}

function firstRetirementYear(ctx: Context): number {
  return Math.min(retirementYear(ctx.plan, ctx.startYear), ctx.endYear);
}

/** Tries before a bracket-fill year commits (Decision 68): runs beyond this the year commits with the last allowance. */
export const BRACKET_TRIALS = 4;
/** Dollars of taxable income either side of the bracket top that count as on it. */
const BRACKET_TOLERANCE = 50;

/**
 * Bracket-aware withdrawals (Decision 78): find how much tax-deferred money the year can draw for its spending before
 * taxable income reaches the bracket top. Each trial runs the whole year on a copy and commits nothing; the accepted
 * run follows in the caller with the allowance found. The first trial draws nothing tax-deferred beyond what the year
 * forces; later ones step the allowance by the income still under (or over) the top.
 */
function settleBracket(ctx: Context, yc: YearConstants, hc: HealthcarePlanYear, ratePct: number): void {
  const top = ctx.country.bracketTop(yc.rules, ratePct);
  const record = (budget: number, settled: boolean) => {
    ctx.deferredBudget = budget;
    if (ctx.trace) ctx.trace = { ...ctx.trace, bracket: { ratePct, top: top ?? 0, allowance: budget, settled } };
  };
  if (top === null) {
    ctx.warnings.add(`${yc.year}: the tax table has no ${ratePct}% bracket with a top; withdrawals follow the tax order that year`);
    record(0, false);
    return;
  }
  const trial = (budget: number): { taxable: number; used: number } => {
    ctx.deferredBudget = budget;
    const snap = snapshotAll(ctx);
    const o = runYear(ctx, yc, hc);
    const used = budget - ctx.deferredLeft;
    restoreAll(ctx, snap);
    return { taxable: o.row.taxes.taxableIncome, used };
  };
  const base = trial(0);
  if (base.taxable >= top - BRACKET_TOLERANCE) {
    // other income already reaches the top: nothing tax-deferred is drawn early, which is the policy doing its job
    record(0, true);
    return;
  }
  let budget = top - base.taxable;
  let prev = { budget: 0, taxable: base.taxable };
  for (let k = 1; k < BRACKET_TRIALS; k++) {
    const t = trial(budget);
    // the year needed less than the allowance: everything it drew fits under the top
    if (t.used < budget - 1) return record(budget, true);
    if (Math.abs(t.taxable - top) <= BRACKET_TOLERANCE) return record(budget, true);
    const slope = budget !== prev.budget ? (t.taxable - prev.taxable) / (budget - prev.budget) : 1;
    prev = { budget, taxable: t.taxable };
    budget = Math.max(0, budget + (top - t.taxable) / (slope > 0.1 ? slope : 1));
  }
  record(budget, false);
}

/** Tries before an income-ceiling year commits (Decision 88), after the one or two with no allowance. */
export const CEILING_TRIALS = 5;
/** Dollars under the ceiling a year aims for, so a settled year never lands over it. */
const CEILING_AIM = 25;

/**
 * An income ceiling while on the marketplace (Decision 88): the most tax-deferred money the year can draw for its
 * spending with the income the credit is tested on still at or under the ceiling. With no allowance first; when
 * that is already over, again with tax-free money before taxable (a sale realises gain); when that is over too the
 * ceiling cannot be held and the year draws nothing tax-deferred early. Then the allowance is stepped toward the
 * ceiling and the largest one that stayed under it is kept. Each trial runs the whole year on a copy.
 */
/** Trial runs that reprice a year's cover when a year is repriced on its own income (Decision 90). */
export const INCOME_TRIALS = 3;
/** A trial's income this close to the one before it is settled, in the year's dollars. */
const INCOME_TRIAL_TOLERANCE = 250;

/** The year's cover priced on the income the year ends with. The first trial runs at the full premium, so its income
 *  is too high and the credit priced on it too small; each further trial runs at the cover the last one earned, until
 *  the income stops moving or the trials run out. The cover reached is then run once more, and kept only when its own
 *  income lands where it was priced; otherwise the cover that income earns is tried the same way, and when neither
 *  holds the year takes `hc`, the cover priced with no income behind it, marked. Nothing is committed: every trial is restored. */
function incomeTestedCare(ctx: Context, yc: YearConstants, hc: HealthcarePlanYear, reprice: (tax: CountryTax) => HealthcarePlanYear): HealthcarePlanYear {
  const snap = snapshotAll(ctx);
  ctx.careStraddle = null;
  let care = hc;
  let last = Number.NaN;
  for (let k = 0; k < INCOME_TRIALS; k++) {
    const trial = runYear(ctx, yc, care);
    restoreAll(ctx, snap);
    care = reprice(trial.tax);
    const income = ctx.country.reportedIncome(trial.tax);
    if (Math.abs(income - last) < INCOME_TRIAL_TOLERANCE) break;
    last = income;
  }
  // Decision 92: a cover is committed only after a trial of that same cover ended with an income on the side of
  // every line the cover was priced on. The committed year runs from the same restored state as its trial, so its
  // income is the trial's income exactly.
  if (!care.incomeBand) return care;
  const incomes: number[] = [];
  const earnedBy = (c: HealthcarePlanYear): HealthcarePlanYear => {
    const t = runYear(ctx, yc, c);
    restoreAll(ctx, snap);
    incomes.push(ctx.country.reportedIncome(t.tax));
    return reprice(t.tax);
  };
  const earned = earnedBy(care);
  if (!earned.incomeBand || earned.incomeBand.rank === care.incomeBand.rank) return care;
  // it lands across a line: the cover that income earns is the other candidate, tested the same way
  const again = earnedBy(earned);
  if (!again.incomeBand || again.incomeBand.rank === earned.incomeBand.rank) return earned;
  // neither holds: the year takes the cover priced with no income behind it, which carries no income-tested benefit
  // and so cannot be one the year's income does not earn. A dearer candidate is not safe: it can still carry a credit.
  const lower = care.incomeBand.rank < earned.incomeBand.rank ? care.incomeBand : earned.incomeBand;
  const line = lower.upperLine ?? 'an income line';
  // kept for the climb (Decision 107): the lower income is the run priced with the dearer benefit
  ctx.careStraddle = { low: Math.min(...incomes), high: Math.max(...incomes) };
  return {
    ...hc,
    rows: hc.rows.map((r) => (r.cliff ? { ...r, unsettled: true as const } : r)),
    notes: [`healthcare: ${yc.year} did not settle: priced one way the household's income lands under ${line} and priced the other way it lands over, so the year is priced with no credit and what the household pays depends on which side its income lands`],
  };
}

/** The year as the ceiling left it: the cover its kept trial settled on, the income it ended with, and the two
 *  incomes either side of a line when that cover did not settle. */
interface CeilingKept {
  care: HealthcarePlanYear;
  income: number;
  straddle: { low: number; high: number } | null;
}

function settleCeiling(ctx: Context, yc: YearConstants, hc: HealthcarePlanYear, reprice: (tax: CountryTax) => HealthcarePlanYear, policy: Extract<WithdrawalPolicy, { kind: 'incomeCeiling' }>): CeilingKept | null {
  const test = hc.incomeTest!;
  const ceiling = (test.povertyLevel * policy.fplPct) / 100 - policy.marginToday * generalDeflator(ctx.inflation, ctx.startYear, yc.year);
  const record = (allowance: number, rothFirst: boolean, held: boolean) => {
    ctx.deferredBudget = allowance;
    ctx.ceilingRothFirst = rothFirst;
    if (ctx.trace) ctx.trace = { ...ctx.trace, incomeCeiling: { ceiling, threshold: test.threshold, allowance, rothFirst, held } };
  };
  const trial = (budget: number, rothFirst: boolean): { magi: number; used: number; kept: CeilingKept } => {
    ctx.deferredBudget = budget;
    ctx.ceilingRothFirst = rothFirst;
    // the accepted run's own two steps: once at the premium with no credit, then at the premium that income earns
    const care = incomeTestedCare(ctx, yc, hc, reprice);
    const straddle = ctx.careStraddle;
    const snap = snapshotAll(ctx);
    const o = runYear(ctx, yc, care);
    const used = budget - ctx.deferredLeft;
    restoreAll(ctx, snap);
    return { magi: o.row.magi, used, kept: { care, income: o.row.magi, straddle } };
  };
  let rothFirst = false;
  let base = trial(0, false);
  if (base.magi > ceiling) {
    rothFirst = true;
    base = trial(0, true);
    if (base.magi > ceiling) {
      // cannot be held this year: the tax order runs, so no tax-free money is spent early for a credit not won
      ctx.ceilingActive = false;
      record(Infinity, false, false);
      return null;
    }
  }
  const aim = ceiling - CEILING_AIM;
  let best = 0;
  let kept = base.kept;
  let prev = { budget: 0, magi: base.magi };
  let budget = Math.max(0, aim - base.magi);
  for (let k = 0; k < CEILING_TRIALS && budget > 1; k++) {
    const t = trial(budget, rothFirst);
    if (t.magi <= ceiling) {
      if (budget >= best) kept = t.kept;
      best = Math.max(best, budget);
      // the year needed less than the allowance, or it sits just under the ceiling: done
      if (t.used < budget - 1 || ceiling - t.magi <= 2 * CEILING_AIM) break;
    }
    const slope = (t.magi - prev.magi) / (budget - prev.budget);
    prev = { budget, magi: t.magi };
    budget = Math.max(0, budget + (aim - t.magi) / (slope > 0.1 ? slope : 1));
  }
  record(best, rothFirst, true);
  return kept;
}

/** Tries before a climbing year commits (Decision 107), each one of the ceiling's own trials with an amount moved. */
export const CLIMB_TRIALS = 4;
/** Dollars over the target a later trial aims for, and the distance over it that counts as on it. */
const CLIMB_AIM = 25;
const CLIMB_TOLERANCE = 50;

/** One of the climb's trial runs: what it asked to move, what the year moved, and how the year ended. */
export interface ClimbTrial {
  /** The amount asked for. */
  amount: number;
  converted: number;
  withdrawn: number;
  /** The year moved every tax-deferred dollar it had left. */
  exhausted: boolean;
  /** The year's cover settled with the credit: not the cover with no credit that a year under the line or an
   *  unsettled year is given, and not Medicaid. */
  credited: boolean;
  /** The income the year ended with. */
  income: number;
  /** The income the next step reads: for a trial that ended unsettled, its credit-priced run's. */
  stepIncome: number;
}

export type ClimbReason = 'notEnoughSavings' | 'overCeiling' | 'notSettled' | 'targetOverCeiling';

/** The income a corrective trial aims for: $25 over the target, or halfway to the ceiling when that is nearer, so a
 *  ceiling within dollars of the target still leaves the trial somewhere to land (issue 182). */
export function climbAim(target: number, ceiling: number): number {
  return Math.min(target + CLIMB_AIM, (target + ceiling) / 2);
}

/** A trial holds when its cover settled with the credit and its income is at or over the line and at or under the
 *  ceiling. Income over the line is not enough: an unsettled year is priced with no credit and can end over it. */
export function climbHolds(t: Pick<ClimbTrial, 'credited' | 'income'>, line: number, ceiling: number): boolean {
  return t.credited && t.income >= line && t.income <= ceiling;
}

/** The amount kept: the smallest tried that holds with income at or over the target; when none does, the largest
 *  tried that holds; null when nothing holds. */
export function climbKept<T extends Pick<ClimbTrial, 'credited' | 'income' | 'converted' | 'withdrawn'>>(trials: T[], line: number, target: number, ceiling: number): T | null {
  const moved = (t: T): number => t.converted + t.withdrawn;
  const holding = trials.filter((t) => moved(t) > 0 && climbHolds(t, line, ceiling));
  const reached = holding.filter((t) => t.income >= target).sort((a, b) => moved(a) - moved(b));
  if (reached[0]) return reached[0];
  return holding.sort((a, b) => moved(b) - moved(a))[0] ?? null;
}

/** Why no tried amount held, the first of these that is true: a trial moved every tax-deferred dollar left and its
 *  year still had no credit; a trial's cover settled with the credit over the ceiling; otherwise the trials ran out. */
export function climbReason(trials: Pick<ClimbTrial, 'exhausted' | 'credited' | 'income'>[], ceiling: number): Exclude<ClimbReason, 'targetOverCeiling'> {
  if (trials.some((t) => t.exhausted && !t.credited)) return 'notEnoughSavings';
  if (trials.some((t) => t.credited && t.income > ceiling)) return 'overCeiling';
  return 'notSettled';
}

/** Whether a cover carries the credit, is priced as Medicaid, or did not settle, read from its marketplace rows. */
function coverOf(care: HealthcarePlanYear): { credit: number; medicaid: boolean; unsettled: boolean } {
  const rows = care.rows.filter((r) => r.cliff);
  return { credit: rows.reduce((s, r) => s + r.credit, 0), medicaid: rows.some((r) => r.medicaid === true), unsettled: rows.some((r) => r.unsettled === true) };
}

/**
 * Climbing over the line where the premium credit starts (Decision 107). After the ceiling's allowance is settled,
 * a year whose cover has no credit because its income is under the line, or did not settle at that line, moves
 * tax-deferred money in December to lift its income to the line plus a margin. The amount is settled by trials,
 * each the ceiling's own trial with the amount moved; the amount kept is left on the context so the committed year
 * runs exactly as its trial did, and nothing is moved when no tried amount holds.
 */
function settleClimb(ctx: Context, yc: YearConstants, hc: HealthcarePlanYear, reprice: (tax: CountryTax) => HealthcarePlanYear, policy: Extract<WithdrawalPolicy, { kind: 'incomeCeiling' }>, left: CeilingKept): void {
  if (policy.climb === false) return;
  const test = hc.incomeTest!;
  const line = test.povertyLevel;
  const cover = coverOf(left.care);
  const underLine = !cover.unsettled && !cover.medicaid && cover.credit <= 0 && left.income < line;
  const straddles = cover.unsettled && left.straddle !== null && left.straddle.low < line && left.straddle.high >= line;
  if (!underLine && !straddles) return;
  const ceiling = (line * policy.fplPct) / 100 - policy.marginToday * generalDeflator(ctx.inflation, ctx.startYear, yc.year);
  // the same order of operations as the ceiling's percentage, so equal settings compare equal
  const target = (line * (100 + (policy.climbMarginPct ?? DEFAULT_CLIMB_MARGIN_PCT))) / 100;
  const write = (converted: number, withdrawn: number, reason?: ClimbReason) => {
    if (!ctx.trace?.incomeCeiling) return;
    const climb = { line, target, converted, withdrawn, reached: reason === undefined, ...(reason ? { reason } : {}) };
    ctx.trace = { ...ctx.trace, incomeCeiling: { ...ctx.trace.incomeCeiling, climb } };
  };
  if (target > ceiling) return write(0, 0, 'targetOverCeiling');
  const trial = (amount: number): ClimbTrial => {
    ctx.climbAmount = amount;
    const care = incomeTestedCare(ctx, yc, hc, reprice);
    const straddle = ctx.careStraddle;
    const snap = snapshotAll(ctx);
    const o = runYear(ctx, yc, care);
    restoreAll(ctx, snap);
    ctx.climbAmount = 0;
    const c = coverOf(care);
    const t: ClimbTrial = {
      amount,
      converted: o.climb.converted,
      withdrawn: o.climb.withdrawn,
      exhausted: o.climb.exhausted,
      credited: !c.unsettled && !c.medicaid && c.credit > 0,
      income: o.row.magi,
      stepIncome: c.unsettled && straddle ? straddle.low : o.row.magi,
    };
    ctx.onClimbTrial?.(yc.year, t);
    return t;
  };
  const trials: ClimbTrial[] = [];
  // the starting income is only where the trials begin: for an unsettled year, its run priced with the credit
  let prev = { moved: 0, income: straddles ? (left.straddle as { low: number }).low : left.income };
  let amount = target - prev.income;
  for (let k = 0; k < CLIMB_TRIALS && amount > 0; k++) {
    const t = trial(amount);
    trials.push(t);
    if (climbHolds(t, line, ceiling) && t.income >= target && t.income <= target + CLIMB_TOLERANCE) break;
    // nothing more to move, and the year is still short
    if (t.exhausted && t.stepIncome < target) break;
    const moved = t.converted + t.withdrawn;
    const slope = moved !== prev.moved ? (t.stepIncome - prev.income) / (moved - prev.moved) : 1;
    prev = { moved, income: t.stepIncome };
    amount = moved + (climbAim(target, ceiling) - t.stepIncome) / (slope > 0.1 ? slope : 1);
  }
  const kept = climbKept(trials, line, target, ceiling);
  if (!kept) return write(0, 0, climbReason(trials, ceiling));
  ctx.climbAmount = kept.amount;
  write(kept.converted, kept.withdrawn);
}

/** Tries before a spend-down year commits (Decision 83): the budget as written, then two steps toward the draw. */
export const SPEND_DOWN_TRIALS = 3;

/** What savings must cover in a year: spending, taxes and debt payments less income, negative when income is left
 *  over. planDraw's figure before its floor at zero, so a step in spending always moves it. */
function netDraw(y: YearRow): number {
  // and the savings a home purchase takes, less the cash a home sale releases (Decision 90)
  return yearSpending(y) + y.taxes.total + y.debtPayments - y.income + (y.homePurchase ?? 0) - y.homeSaleProceeds;
}

/** The expected (band mean) nominal return of the liquid accounts, weighted by their balances now. */
function expectedReturnPct(ctx: Context): number {
  let total = 0;
  let weighted = 0;
  for (let i = 0; i < ctx.book.ids.length; i++) {
    const b = ctx.book.balance[i] as number;
    if (b <= 0) continue;
    total += b;
    weighted += b * bandRate(ctx.plan.assumptions.returnProfile, ctx.book.accounts[i]!, ctx.band);
  }
  return total > 0 ? weighted / total : 0;
}

/** The draws the budget as written needs each year (netDraw) on the spend-down path, at the band's mean returns:
 *  first from the plan with every spend-down phase read as the budget, then refined once from a spend-down run on
 *  that forecast (each year's draw less the extra it was settled on), because smaller savings pay less tax on their
 *  growth and the first forecast would hold spending back early. Computed once per plan, band and start year and
 *  shared by every path. */
const forecastCache = new WeakMap<Plan, { plan: string; packs: string; modules: unknown; byKey: Map<string, Map<number, number>> }>();
function spendDownForecast(plan: Plan, packs: Record<string, Pack>, options: ProjectionOptions): Map<number, number> {
  const key = `${options.band}|${options.startYear}`;
  // Decision 90: the cache is good only for the plan and the packs as they were, on the same modules. A plan or a
  // pack edited in place, or a projection on other packs, gets a fresh forecast.
  const written = JSON.stringify(plan);
  const packsWritten = JSON.stringify(packs);
  const held = forecastCache.get(plan);
  let byKey = held && held.plan === written && held.packs === packsWritten && held.modules === options.countryModules ? held.byKey : undefined;
  const hit = byKey?.get(key);
  if (hit) return hit;
  const spending = (plan.strategy?.spending ?? []).map((ph) => (ph.policy.kind === 'target' ? { ...ph, policy: DEFAULT_SPENDING } : ph));
  const asWritten: Plan = { ...plan, strategy: { ...plan.strategy, spending } };
  const proj = runProjection(asWritten, packs, { band: options.band, startYear: options.startYear, lean: true, ...(options.countryModules ? { countryModules: options.countryModules } : {}) });
  const first = new Map(proj.years.map((y) => [y.year, netDraw(y)]));
  const pass = project(plan, packs, { band: options.band, startYear: options.startYear, lean: true, ...(options.countryModules ? { countryModules: options.countryModules } : {}) }, first);
  const out = new Map(pass.years.map((y) => [y.year, netDraw(y) - (y.strategy?.spendDown ? y.strategy.spendDown.extraToday * y.deflator : 0)]));
  if (!byKey) forecastCache.set(plan, { plan: written, packs: packsWritten, modules: options.countryModules, byKey: (byKey = new Map()) });
  byKey.set(key, out);
  return out;
}

/**
 * Spend down to a floor by an age (Decision 83): the extra this year may spend so that, at the expected return,
 * savings reach the floor at the end of the target year (spendDownExtra), then the optional-line percent whose
 * year draws that much more than the budget as written. Each trial runs the whole year on a copy and commits
 * nothing; the accepted run follows in the caller. Never below the budget: a plan that cannot fund it keeps 100.
 */
function settleSpendDown(ctx: Context, yc: YearConstants, hc: HealthcarePlanYear, T: number, policy: Extract<SpendingPolicy, { kind: 'target' }>, forecast: ReadonlyMap<number, number>, lastPct: number): { hitFloor: boolean; ran?: SettledRun } {
  const floorToday = policy.floorToday;
  let last: SettledRun | undefined;
  const trial = (pct: number): { draw: number; optional: number } => {
    ctx.optionalSpendingPct = pct;
    const snap = snapshotAll(ctx);
    const o = runYear(ctx, yc, hc);
    const optional = ctx.optionalSpent;
    last = { pct, outcome: o, after: snapshotAll(ctx), optionalSpent: optional };
    restoreAll(ctx, snap);
    return { draw: netDraw(o.row), optional };
  };
  // the last trial's run comes back with the percent when it was run at that percent, so the caller can keep it
  const record = (pct: number, extra: number, settled: boolean, short = false): { hitFloor: boolean; ran?: SettledRun } => {
    ctx.optionalSpendingPct = pct;
    if (ctx.trace) ctx.trace = { ...ctx.trace, optionalSpendingPct: pct, spendDown: { targetYear: T, extraToday: extra / generalDeflator(ctx.inflation, ctx.startYear, yc.year), settled, ...(short ? { short: true } : {}) } };
    return last && last.pct === pct ? { hitFloor: false, ran: last } : { hitFloor: false };
  };
  const base = trial(100);
  const draws = [base.draw];
  for (let k = yc.year + 1; k <= T; k++) draws.push(forecast.get(k) ?? 0);
  const floorAtTarget = floorToday * generalDeflator(ctx.inflation, ctx.startYear, T);
  const savings = liquidTotal(ctx.book);
  const extra = spendDownExtra(savings, floorAtTarget, draws, expectedReturnPct(ctx), ctx.inflation.ratesPct.general);
  const g = policy.guardrail;
  if (g && base.optional > 0) {
    // Decision 85. Short by more than the trigger: cut from last year's level, never past the lowest.
    const { need } = spendDownNeed(floorAtTarget, draws, expectedReturnPct(ctx), ctx.inflation.ratesPct.general);
    if (need > 0 && savings < need * (1 - g.triggerPct / 100)) {
      const lowest = 100 - g.maxCutPct;
      const want = Math.min(100, lastPct) * (1 - g.cutPct / 100);
      return { ...record(Math.max(lowest, want), 0, true, true), hitFloor: want < lowest };
    }
    // After a cut: back toward the budget by the same step before any extra is spent; inside the trigger, hold.
    if (lastPct < 100 - 1e-9) return record(extra > 0 ? Math.min(100, lastPct * (1 + g.cutPct / 100)) : lastPct, 0, true);
  }
  if (extra <= 0 || base.optional <= 0) return record(100, Math.max(0, extra), true);
  const want = base.draw + extra;
  const tol = Math.max(50, Math.abs(want) * 0.005);
  let prev = { pct: 100, draw: base.draw };
  let pct = 100 * (1 + extra / base.optional);
  for (let k = 1; k < SPEND_DOWN_TRIALS; k++) {
    const t = trial(pct);
    if (Math.abs(t.draw - want) <= tol) return record(pct, extra, true);
    const slope = (t.draw - prev.draw) / (pct - prev.pct);
    prev = { pct, draw: t.draw };
    pct = Math.max(100, pct + (want - t.draw) / (slope > 1e-9 ? slope : base.optional / 100));
  }
  return record(pct, extra, false);
}

/** A spend-down trial's run at the percent the year settled on: its outcome and the state after it (issue 142). */
interface SettledRun {
  pct: number;
  outcome: YearOutcome;
  after: ReturnType<typeof snapshotAll>;
  optionalSpent: number;
}

export function runProjection(plan: Plan, packs: Record<string, Pack>, options: ProjectionOptions): Projection {
  return project(plan, packs, options, undefined);
}

/** The spend-down forecast a projection of `plan` would use, or null when no spending phase has a target (issue 142). */
export function spendDownForecastOf(plan: Plan, packs: Record<string, Pack>, options: ProjectionOptions): ReadonlyMap<number, number> | null {
  return (plan.strategy?.spending ?? []).some((ph) => ph.policy.kind === 'target') ? spendDownForecast(plan, packs, options) : null;
}

/** A projection that takes its spend-down forecast as given rather than working it out for this plan: an estimate,
 *  for a search that projects many variants of one plan (issue 142). A null forecast is an ordinary projection. */
export function runProjectionWithForecast(plan: Plan, packs: Record<string, Pack>, options: ProjectionOptions, forecast: ReadonlyMap<number, number> | null): Projection {
  return project(plan, packs, options, forecast ?? undefined);
}

function project(plan: Plan, packs: Record<string, Pack>, options: ProjectionOptions, givenForecast: ReadonlyMap<number, number> | undefined): Projection {
  const ctx = buildContext(plan, packs, options);
  const years: YearRow[] = [];
  const months: MonthRow[] = [];
  const healthcare: HealthcareYear[] = [];
  const byYear: Attribution[] = [];
  const conversionYears: ConversionYearReport[] = [];
  let lifetimeSurcharges = 0;

  // Sanity-line inputs are the start-of-run liquid-weighted nominal return.
  setYearRates(ctx.book, plan.assumptions.returnProfile, ctx.band, ctx.startYear);
  let weighted = 0;
  const liquidStart = liquidTotal(ctx.book);
  for (let i = 0; i < ctx.book.ids.length; i++) weighted += (ctx.book.balance[i] as number) * (ctx.book.annualRatePct[i] as number);
  const nominalReturnPct = liquidStart > 0 ? weighted / liquidStart : 0;

  const strategy = plan.strategy;
  let spendState = initialSpendingState();
  const forecast = givenForecast ?? ((strategy?.spending ?? []).some((ph) => ph.policy.kind === 'target') ? spendDownForecast(plan, packs, options) : null);
  const deferredOrder = ctx.order.filter((i) => ctx.book.treatment[i] === 'taxDeferred');
  // an income-ceiling year's order after its allowance (Decision 88): money that adds no income, tax-deferred last
  const byRank = (rank: Record<TaxTreatment, number>) => [...ctx.order].sort((a, b) => rank[ctx.book.treatment[a] as TaxTreatment] - rank[ctx.book.treatment[b] as TaxTreatment]);
  const ceilingOrder = byRank({ cash: 0, taxable: 1, taxFree: 2, taxDeferred: 3 });
  const rothFirstOrder = byRank({ cash: 0, taxFree: 1, taxable: 2, taxDeferred: 3 });
  for (let year = ctx.startYear; year <= ctx.endYear; year++) {
    // Strategy phases switch at the start of a calendar year (Decision 67).
    let spendPolicy: SpendingPolicy = DEFAULT_SPENDING;
    let bracketPct: number | null = null;
    ctx.deferredBudget = Infinity;
    ctx.ceilingActive = false;
    ctx.climbAmount = 0;
    let ceilingPolicy: Extract<WithdrawalPolicy, { kind: 'incomeCeiling' }> | null = null;
    if (strategy) {
      const wPhase = phaseForYear(strategy.withdrawal, year, ctx.people, ctx.startYear);
      const wPolicy = wPhase?.policy ?? DEFAULT_WITHDRAWAL;
      ctx.withdraw =
        wPolicy.kind === 'proportional'
          ? (need, isEarly, rec) => withdrawProportional(ctx.book, ctx.order, need, isEarly, rec)
          : wPolicy.kind === 'bracket'
            ? (need, isEarly, rec) => {
                // tax-deferred first while the year's allowance lasts, then the tax order (Decision 78)
                let got = 0;
                if (ctx.deferredLeft > 0) {
                  got = withdrawByOrder(ctx.book, deferredOrder, Math.min(need, ctx.deferredLeft), isEarly, rec);
                  ctx.deferredLeft -= got;
                }
                if (need - got > 1e-9) got += withdrawByOrder(ctx.book, ctx.order, need - got, isEarly, rec);
                return got;
              }
            : wPolicy.kind === 'incomeCeiling'
              ? (need, isEarly, rec) => {
                  // outside a marketplace year: the tax order (Decision 88)
                  if (!ctx.ceilingActive) return withdrawByOrder(ctx.book, ctx.order, need, isEarly, rec);
                  let got = 0;
                  if (ctx.deferredLeft > 0) {
                    got = withdrawByOrder(ctx.book, deferredOrder, Math.min(need, ctx.deferredLeft), isEarly, rec);
                    ctx.deferredLeft -= got;
                  }
                  if (need - got > 1e-9) got += withdrawByOrder(ctx.book, ctx.ceilingRothFirst ? rothFirstOrder : ceilingOrder, need - got, isEarly, rec);
                  return got;
                }
              : (need, isEarly, rec) => withdrawByOrder(ctx.book, ctx.order, need, isEarly, rec);
      if (wPolicy.kind === 'incomeCeiling') ceilingPolicy = wPolicy;
      bracketPct = wPolicy.kind === 'bracket' ? wPolicy.bracketTopPct : null;
      const sPhase = phaseForYear(strategy.spending, year, ctx.people, ctx.startYear);
      spendPolicy = sPhase?.policy ?? DEFAULT_SPENDING;
      spendState = enterSpendingPhase(spendState, sPhase);
      ctx.optionalSpendingPct = spendPolicy.kind === 'guardrails' ? spendState.factorPct : 100;
      ctx.trace = { withdrawal: policyLabel(wPolicy), withdrawalPhaseId: wPhase?.id ?? null, spending: policyLabel(spendPolicy), spendingPhaseId: sPhase?.id ?? null, optionalSpendingPct: ctx.optionalSpendingPct, hitFloor: spendState.hitFloor };
    }
    const yc = yearConstants(ctx, year);
    const view = yearView(ctx, yc);
    let hc = ctx.country.healthcareYear(view, yc.rules, null);
    let ran: SettledRun | undefined;
    if (spendPolicy.kind === 'target' && forecast) {
      const T = targetYear(spendPolicy, ctx.people);
      if (T !== null && year <= T) {
        const settled = settleSpendDown(ctx, yc, hc, Math.min(T, ctx.endYear), spendPolicy, forecast, spendState.factorPct);
        ran = settled.ran;
        spendState = { ...spendState, factorPct: ctx.optionalSpendingPct, hitFloor: spendState.hitFloor || settled.hitFloor };
        if (ctx.trace) ctx.trace = { ...ctx.trace, hitFloor: spendState.hitFloor };
      }
    }
    if (bracketPct !== null) settleBracket(ctx, yc, hc, bracketPct);
    if (ceilingPolicy && hc.incomeTest) {
      ctx.ceilingActive = true;
      const reprice = (t: CountryTax): HealthcarePlanYear => ctx.country.healthcareYear(view, yc.rules, t);
      const left = settleCeiling(ctx, yc, hc, reprice, ceilingPolicy);
      if (left) settleClimb(ctx, yc, hc, reprice, ceilingPolicy, left);
    }
    let outcome: YearOutcome;
    if (ran && bracketPct === null && !ctx.ceilingActive && !hc.needsIncomeTrial) {
      // issue 142: the settled trial already ran this year at this percent on this state, and nothing since changed
      // the year, so keep that run rather than run it again; only the trace was written after it
      restoreAll(ctx, ran.after);
      ctx.optionalSpent = ran.optionalSpent;
      outcome = ran.outcome;
      if (ctx.trace) outcome.row = { ...outcome.row, strategy: { ...ctx.trace } };
    } else {
      if (hc.needsIncomeTrial) hc = incomeTestedCare(ctx, yc, hc, (t) => ctx.country.healthcareYear(view, yc.rules, t));
      outcome = runYear(ctx, yc, hc);
    }
    if (hc.incomeTest) outcome.row.marketplaceIncomeTest = { povertyLevel: hc.incomeTest.povertyLevel, threshold: hc.incomeTest.threshold };
    // issue 109, review round 1: the months the home is held, as the ledger charged them, not the full-year rate
    for (const h of yc.firstYearHomes) ctx.homeCosts.push({ ...h.cost, propertyTax: outcome.propertyTax[h.index] as number, insurance: outcome.insurance[h.index] as number });
    for (const note of hc.notes ?? []) ctx.warnings.add(note);
    if (strategy) spendState = nextSpendingState(spendState, spendPolicy, planDraw(outcome.row), outcome.row.liquidStart);
    years.push(outcome.row);
    if (!ctx.lean) months.push(...outcome.months);
    healthcare.push(...outcome.healthcareRows);
    byYear.push(outcome.attribution);
    conversionYears.push(...outcome.conversionReports);
    for (const h of outcome.healthcareRows) lifetimeSurcharges += h.surcharge;
  }

  const last = years[years.length - 1] as YearRow;
  const horizon = horizonAttribution(byYear, last.deflator);
  const retireYear = firstRetirementYear(ctx);
  const retireRow = years.find((y) => y.year === retireYear) ?? (years[0] as YearRow);
  const liquidAtRetirement = retireRow.liquidStart;
  const firstYearSpending = yearSpending(retireRow) + retireRow.taxes.total;
  const sanity = sanityLine(nominalReturnPct, ctx.inflation.ratesPct.general, ctx.endYear - ctx.startYear + 1, firstYearSpending, liquidAtRetirement);

  const depletion = years.find((y) => y.liquidEnd <= 0 || y.shortfallMonth !== undefined)?.year ?? null;
  if (depletion !== null) ctx.warnings.add(`liquid assets are exhausted in ${depletion}; the shortfall accumulates as negative cash from then on`);
  const sum = (f: (y: YearRow) => number): number => years.reduce((s, y) => s + f(y), 0);
  const heirsRate = heirsTaxRatePct(ctx.plan);
  let endingTaxDeferred = 0;
  for (const a of ctx.plan.accounts) if (a.taxTreatment === 'taxDeferred') endingTaxDeferred += last.balancesEnd[a.id] ?? 0;
  const estateFuture = estateAfterTax(last.netWorthEnd, endingTaxDeferred, heirsRate);
  const headline: Headline = {
    band: ctx.band,
    netWorthAtLongevityFuture: last.netWorthEnd,
    netWorthAtLongevityToday: toToday(last.netWorthEnd, last.deflator),
    estateAfterTaxFuture: estateFuture,
    estateAfterTaxToday: toToday(estateFuture, last.deflator),
    heirsTaxRatePct: heirsRate,
    deflatorAtLongevity: last.deflator,
    nominalReturnPct,
    generalInflationPct: ctx.inflation.ratesPct.general,
    longevityYear: ctx.endYear,
    lifetimeTaxes: sum((y) => y.taxes.total),
    lifetimeSpending: sum(yearSpending),
    lifetimeHealthcare: sum((y) => y.healthcare),
    lifetimeTravel: sum((y) => y.expensesByCategory.travel),
    depletionYear: depletion,
  };

  const milestones = buildMilestones(ctx, depletion);
  const window = conversionWindow(ctx, years);
  if (window) milestones.push({ year: window.fromYear, label: `conversion window opens (${window.fromYear} to ${window.toYear})`, kind: 'conversion-window' });
  milestones.sort((a, b) => a.year - b.year);

  return {
    planId: plan.id,
    band: ctx.band,
    startYear: ctx.startYear,
    endYear: ctx.endYear,
    months,
    years,
    healthcare,
    attribution: { horizon, byYear },
    sanity,
    headline,
    milestones,
    conversions: { window, years: conversionYears, lifetimeRmd: sum((y) => y.rmd), lifetimeSurcharges },
    basis: [...ctx.basis.values()],
    warnings: [...ctx.warnings],
    homeCosts: ctx.homeCosts,
  };
}

function buildMilestones(ctx: Context, depletion: number | null): Milestone[] {
  const out: Milestone[] = [];
  const inRangeYear = (y: number): boolean => y >= ctx.startYear && y <= ctx.endYear;
  ctx.people.forEach((p, i) => {
    if (inRangeYear(p.retirement.year)) out.push({ year: p.retirement.year, label: `${p.label} retires`, kind: 'retirement' });
    out.push(...ctx.country.personMilestones(i, inRangeYear));
    const d = ctx.deathYear[i] as number;
    if (inRangeYear(d)) out.push({ year: d, label: `${p.label} reaches longevity`, kind: 'death' });
  });
  for (const r of ctx.plan.household.relocations) if (inRangeYear(r.when.year)) out.push({ year: r.when.year, label: r.label ?? `move to ${r.homeLocationId}`, kind: 'relocation' });
  for (const re of ctx.plan.realEstate) if (re.plannedPurchase && inRangeYear(re.plannedPurchase.when.year)) out.push({ year: re.plannedPurchase.when.year, label: `buy ${re.label}`, kind: 'purchase' });
  for (const re of ctx.plan.realEstate) if (re.plannedSale && inRangeYear(re.plannedSale.when.year)) out.push({ year: re.plannedSale.when.year, label: `sell ${re.label}`, kind: 'sale' });
  if (depletion !== null) out.push({ year: depletion, label: 'liquid assets exhausted', kind: 'depletion' });
  return out;
}

/** Years with no earned income before benefits and required distributions begin, with the zero-state-tax years. */
export function conversionWindow(ctx: Context, years: YearRow[]): ConversionWindow | null {
  if (!ctx.plan.accounts.some((a) => a.taxTreatment === 'taxDeferred')) return null;
  let from: number | null = null;
  let to: number | null = null;
  for (const y of years) {
    const open = y.wages <= 0 && y.benefits <= 0 && y.rmd <= 0;
    if (open && from === null) from = y.year;
    if (from !== null && !open) {
      to = y.year - 1;
      break;
    }
  }
  if (from === null) return null;
  if (to === null) to = ctx.endYear;
  if (to < from) return null;
  const zero: number[] = [];
  for (let y = from; y <= to; y++) {
    const row = years.find((r) => r.year === y) as YearRow;
    if (ctx.country.regionalIncomeTaxFree(y, row.taxResidence, row.filingStatus)) zero.push(y);
  }
  return { fromYear: from, toYear: to, zeroStateTaxYears: zero, reason: 'no earned income, before benefits and required distributions begin' };
}
