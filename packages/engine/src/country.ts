// The country-module interface (Decision 64). The kernel (projection.ts and what it calls) knows no country: it runs
// the monthly loop, the account ledger, cash flow and shortfall cover, inflation, returns, real-estate mechanics and
// provenance, and asks the household's country module for everything a country's law decides: the tax system, the
// retirement benefits, the account rules, the healthcare system and the real-estate rules.
//
// A module is reviewed code registered statically in modules/index.ts, never loaded at runtime (Decision 63). The
// plan fields a module owns live under its id in `Plan.modules` (Decision 94): the module declares that section
// (`CountryModule.plan`) and checks it with a closed schema, and the kernel's analyses ask the module about it
// (who has a benefit and when it starts, whether an account is exempt) instead of reading it.
//
// A run's module state is part of the year's replay: the kernel snapshots and restores it with the ledger whenever
// a year is run as a trial (Decision 68), so a module keeps all of its mutable state behind snapshot and restore.

import type { Basis, FileKind, FilingStatus, Pack, PropertyTaxRule, Resolver } from '@planner/packs';
import { PlanError } from './errors.js';
import type { InflationTable } from './inflation.js';
import type { Id, Plan, RealEstate, YearMonth } from './model.js';
import type { HealthcareYear, Milestone, PropertyTaxBasis, TaxDetail } from './output.js';

/** What the ledger recognised in a year, before any country decides how it is taxed. */
export interface YearIncome {
  wages: number;
  /** Each person's wages, in household order: `wages` split by owner, a joint stream shared equally (Decision 99). */
  wagesByPerson: number[];
  /** Each person's self-employment profit, in household order; not in `wages` or `pensions` (Decision 99). */
  selfEmployment: number[];
  /** Pensions, annuities, rental and other ordinary non-wage income. */
  pensions: number;
  taxDeferredWithdrawals: number;
  conversions: number;
  interest: number;
  ordinaryDividends: number;
  qualifiedDividends: number;
  /** Interest free of national income tax: cash received, outside taxable income, counted by income tests (Decision 92). */
  taxExemptInterest: number;
  longTermGains: number;
  /** The part of longTermGains from selling real estate. */
  realEstateGains: number;
  /** Gross retirement benefits received from the country's social insurance. */
  benefits: number;
  /** Tax-deferred amounts withdrawn early (by the module's own rule) from non-exempt accounts. */
  earlyWithdrawals: number;
  preTaxContributions: number;
}

/** The year's tax as the module computed it. The kernel reads `total` and the attribution lines of TaxDetail and
 *  passes the whole object through to the output unchanged. */
export type CountryTax = TaxDetail;

/** The facts of one year the kernel already knows, handed to the module. */
export interface YearView {
  year: number;
  ages: number[];
  alive: boolean[];
  anyAlive: boolean;
  householdSize: number;
  /** The household's home location in the year's first month. */
  homeLocationId: string;
  taxResidence: string;
  /** The year's taxable income from the plan's streams and benefits, before any withdrawal: a first estimate of
   *  income for a rule that needs one before the ledger has run. Lazy: computed only when asked for. */
  streamIncomeEstimate: () => number;
}

/** What the plan's streams pay in a year, fixed before the ledger runs (Decision 99). */
export interface ContributionView {
  year: number;
  /** Ages at the end of the year. */
  ages: number[];
  /** The general inflation factor from the start year, for an amount given in today's dollars. */
  generalFactor: number;
  /** Per income stream: the taxable amount it pays in the year, in the year's dollars, and the months it pays (1..12). */
  streams: ReadonlyMap<Id, { taxable: number; months: number[] }>;
  /** Each person's wages in the year, as `YearIncome.wagesByPerson` will count them. */
  wagesByPerson: number[];
}

/** A contribution the law works out for the year: `amount` paid from cash into the account in equal parts over
 *  `months`, by its owner; on a tax-deferred account it comes off income before tax. */
export interface LawContribution {
  accountId: Id;
  amount: number;
  months: number[];
}

/** The module's rules for one year, opaque to the kernel except the filing status it reports. */
export interface CountryYear {
  year: number;
  filing: FilingStatus;
}

/** One year's healthcare as the module priced it. */
export interface HealthcarePlanYear {
  premiumsMonthly: number[];
  oopAnnual: number[];
  rows: HealthcareYear[];
  /** True when a premium depends on the year's own income, so the kernel runs the year once as a trial and prices
   *  healthcare again from the trial's tax (Decision 68: the default keeps today's one trial, then one accepted run). */
  needsIncomeTrial: boolean;
  /** A year whose premium credit is income-tested (Decision 88): the poverty level for the household's size and
   *  the income at which the credit is lost, both in the year's dollars, read against reportedIncome. */
  incomeTest?: { povertyLevel: number; threshold: number };
  /** Which side of the country's income lines this cover was priced on (Decision 92): `rank` rises with income and
   *  `upperLine` names the line at the top of the band. Absent on a pricing with no income behind it. */
  incomeBand?: { rank: number; upperLine: string | null };
  /** Warnings that hold only if this cover is the one committed; the kernel records them when it commits the year. */
  notes?: string[];
}

/** What a year's conversions changed, for the whole year; the kernel splits it across the year's conversions. */
export interface ConversionEffect {
  nationalTax: number;
  regionalTax: number;
  marginalRatePct: number;
  premiumEffect: number;
}

/** Where the module records provenance and warnings. Calls go to the kernel's current sinks, which a replay may
 *  swap, so a module never holds the sets themselves. */
export interface CountrySink {
  basis(b: Basis): void;
  warn(message: string): void;
}

export interface CountrySetup {
  plan: Plan;
  resolver: Resolver;
  inflation: InflationTable;
  startYear: number;
  /** The year each person reaches longevity and dies at its end. */
  deathYear: number[];
  sink: CountrySink;
}

export interface CountryRun {
  /** Called once, after the kernel has checked the plan's own shape (people, accounts, longevity, withdrawal order):
   *  the module checks the plan fields it owns here, so errors keep the kernel's order. */
  start(): void;

  // Tax system.
  /** The year's tax rules for a residence, and the filing status. */
  yearRules(view: Pick<YearView, 'year' | 'ages' | 'alive' | 'taxResidence'>): CountryYear;
  tax(rules: CountryYear, income: YearIncome): CountryTax;
  /** The income figure the year row reports as `magi`. */
  reportedIncome(tax: CountryTax): number;
  /** Whether the residence levies no regional income tax in the year (the conversion window's zero-tax years). */
  regionalIncomeTaxFree(year: number, residence: string, filing: FilingStatus): boolean;
  conversionEffect(rules: CountryYear, tax: CountryTax, income: YearIncome, healthcare: HealthcarePlanYear): ConversionEffect;
  /** Close the year: record what later years' rules read back (an income lookback). */
  closeYear(year: number, tax: CountryTax): void;

  // Retirement benefits.
  /** Each month's benefit per person in the year's own dollars: 12 rows of one figure per person. */
  benefitsForYear(view: Pick<YearView, 'year' | 'alive'>): number[][];

  // Account rules.
  /** Contributions the country's law works out from the year's own income (a Solo 401(k), Decision 99), asked once at
   *  the start of the year. */
  yearContributions(view: ContributionView): LawContribution[];
  /** Whether a withdrawal from a person's account in this month is early under the country's rules. */
  isEarlyWithdrawal(personIndex: number, ym: YearMonth): boolean;
  /** The year's required distribution from a person's tax-deferred account. */
  requiredDistribution(personIndex: number, age: number, priorYearEndBalance: number): number;
  /** Whether the country's charge on an early withdrawal does not apply to this account. */
  earlyWithdrawalExempt(accountId: Id): boolean;

  // Healthcare system.
  /** The year's premiums and out-of-pocket per person. `trialTax` is null on the first pricing and the trial run's
   *  tax when needsIncomeTrial asked for one. The first pricing carries no benefit that depends on the year's own
   *  income (no credit, no income-tested programme): the kernel commits it when a year does not settle (Decision 92). */
  healthcareYear(view: YearView, rules: CountryYear, trialTax: CountryTax | null): HealthcarePlanYear;

  // Real-estate rules.
  /** The year's property tax under the place's rule (null when the place's pack has none), and which rule applied. */
  propertyTax(re: RealEstate, rule: PropertyTaxRule | null, marketValue: number, year: number, generalFactor: number): { amount: number; basis: PropertyTaxBasis };
  primaryHomeGainExclusion(rules: CountryYear): number;
  /** The taxable income at which the national bracket with this rate ends, in the year's dollars; null when the
   *  table has no such bracket or it is the top one (bracket-aware withdrawals, Decision 78). */
  bracketTop(rules: CountryYear, ratePct: number): number | null;

  // Milestones the country's law sets for a person, in the order shown.
  personMilestones(personIndex: number, inRange: (year: number) => boolean): Milestone[];

  // Replay (Decision 68).
  snapshot(): unknown;
  restore(state: unknown): void;
}

/** A person's retirement benefit as the kernel's analyses see it, whatever the country calls it. */
export interface PlanBenefit {
  personId: Id;
  /** Per month at the country's full retirement age, today's dollars. */
  monthlyAtFullAge: number;
  claimAge: number;
}

/** A module-owned input the sensitivity analysis perturbs: `apply` returns a changed copy of the plan. An input
 *  whose figure partly lives in the location data (a default the plan does not hold) also gives `applyPacks`, a
 *  changed copy of the packs for that one run; the plan and the household's own packs are never altered. */
export interface ModuleSensitivityInput {
  group: 'coverage' | 'benefits';
  input: string;
  label: string;
  apply(plan: Plan, direction: 1 | -1): Plan;
  applyPacks?(packs: Record<string, Pack>, direction: 1 | -1): Record<string, Pack>;
}

/** The module's part of the plan (Decision 94): what it owns under `Plan.modules[id]`, the closed schema that
 *  checks it, and its answers to the kernel analyses that used to read those fields. */
export interface CountryPlan {
  /** The version of the section's shape this module reads. */
  version: number;
  /** The plan paths the module owns, all under `modules.<id>`. */
  paths: readonly string[];
  /** The pack file kinds the module reads; their schemas are the pack schemas (`schemaFor`). */
  packKinds: readonly FileKind[];
  /** What the closed schema finds wrong with a section, each line starting with the path; empty when sound. Given the
   *  plan, the section's references into it are checked too. */
  problems(section: unknown, plan?: Plan): string[];
  /** Everyone with a retirement benefit, in the section's order. */
  benefits(plan: Plan): PlanBenefit[];
  /** A copy of the plan with these people claiming at these ages; anyone else, or without a benefit, unchanged. */
  withClaimAges(plan: Plan, ages: ReadonlyMap<Id, number>): Plan;
  /** Whether the household buys cover whose price is tested on the year's income (the income-ceiling preset). */
  incomeTestedCover(plan: Plan): boolean;
  sensitivityInputs(plan: Plan, scale: (direction: 1 | -1) => number): ModuleSensitivityInput[];
}

export interface CountryModule {
  /** The id of the country's root place in the pack tree, which is also the module's id and its key in `Plan.modules`. */
  id: string;
  version: number;
  plan: CountryPlan;
  setup(input: CountrySetup): CountryRun;
}

export class CountryModuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CountryModuleError';
  }
}

/** The module for a location: the root of its place chain names the country. */
export function countryOf(resolver: Resolver, locationId: string): string {
  const ids = resolver.chain(locationId);
  return ids[ids.length - 1] as string;
}

export type CountryRegistry = Readonly<Record<string, CountryModule>>;

export function moduleFor(registry: CountryRegistry, resolver: Resolver, locationId: string): CountryModule {
  const country = countryOf(resolver, locationId);
  const m = registry[country];
  if (!m) throw new CountryModuleError(`no country module for "${country}" (the root of "${locationId}"); a country needs reviewed code under modules/, not only a pack`);
  return m;
}


/** The registered modules with a section in the plan, for an analysis that has the plan but no packs to place it. */
export function planModules(registry: CountryRegistry, plan: Plan): CountryModule[] {
  return Object.keys(plan.modules).flatMap((id) => (registry[id] ? [registry[id]] : []));
}

/** What stops a stored plan from opening, before anything repairs it and with no packs to place its home: every
 *  section a registered module owns is checked by that module's schema, and a plan with no such section at all is
 *  refused too. Each line starts with the path; empty when the plan can open. Nothing is defaulted (Decision 94). */
export function storedModuleProblems(registry: CountryRegistry, plan: unknown): string[] {
  const modules = (plan as { modules?: unknown } | null)?.modules;
  const sections = modules !== null && typeof modules === 'object' && !Array.isArray(modules) ? (modules as Record<string, unknown>) : {};
  const owned = Object.keys(registry).filter((id) => sections[id] !== undefined);
  if (owned.length === 0) return Object.keys(registry).map((id) => `modules.${id} is missing: a plan needs the section of its home country's module`);
  return owned.flatMap((id) => registry[id]!.plan.problems(sections[id]));
}

/** Refuses a plan whose section for its country's module is missing or fails the module's schema, naming the path.
 *  The section is never defaulted (Decision 94). */
export function checkModuleSection(module: CountryModule, plan: Plan): void {
  const section = (plan.modules as Record<string, unknown> | undefined)?.[module.id];
  if (section === undefined) throw new PlanError(`modules.${module.id} is missing: a household whose home is in "${module.id}" needs that section of the plan`);
  const problems = module.plan.problems(section, plan);
  if (problems.length > 0) throw new PlanError(problems.join('; '));
}
