// Healthcare premium calculator (D4, exact part; criteria 6, 6a, 6b, 7) and the out-of-pocket rule.
// Marketplace: rating area from the location pack's county, per-person age-curve rate on the chosen plan (or the
// benchmark silver when only a tier is given; the lowest-cost plan of any other tier), household
// size, the year's projected modified AGI from the ledger, the applicable-percentage table of the law in force
// (Decision 18 toggle extends an expiring law), credit = max(0, benchmark - contribution), zero above the cliff when
// the law has one and below the lowest row's floor; net = max(0, plan premium - credit).
// 65+: Part B standard for the year, income-related surcharge from MAGI two years earlier with that year's filing
// status, Part D base and surcharge, supplemental plan by letter and age.
// Table years: a plan or premium row is read for the latest year at or before the projection year and inflated
// by the healthcare rate from its year; the poverty table and surcharge thresholds are indexed by general inflation
// from their row year; tables with no year field (supplemental, private-intl, typicalOop) are start-year dollars.

import type { Basis, HealthcareFile, MarketplacePlan, MedicaidFact, MedigapRate, MetalTier, RatingArea, Resolver, SubsidyLaw } from '@planner/packs';

import { HealthcareRuleError } from '../../errors.js';

type Marketplace = NonNullable<HealthcareFile['marketplace']>;
type Subsidy = Required<NonNullable<HealthcareFile['subsidy']>>;
type Medicare = NonNullable<HealthcareFile['medicare']>;

/** The row with the latest year at or before `year` (of two with that year, the later in the table); undefined when
 *  every row is later. Pack tables keep their latest edition in force until a newer one is added. */
function latestAtOrBefore<T extends { year: number }>(rows: readonly T[], year: number): T | undefined {
  const inForce = rows.filter((r) => r.year <= year);
  return inForce.length === 0 ? undefined : inForce.reduce((a, b) => (a.year > b.year ? a : b));
}

/** The rating area for a county: the area that lists it, else the statewide average area when the pack has one (a
 *  state-level location names no county). A non-statewide area with no counties never matches. */
export function findRatingArea(marketplace: Marketplace, county: string | undefined): RatingArea {
  const c = county?.toLowerCase();
  const listed = c === undefined ? undefined : marketplace.ratingAreas.find((a) => a.counties.includes(c));
  if (listed) return listed;
  const statewide = marketplace.ratingAreas.find((a) => a.statewide === true);
  if (statewide) return statewide;
  if (c === undefined) throw new HealthcareRuleError('healthcare.marketplace.ratingAreas: the location names no county and the pack has no statewide area');
  throw new HealthcareRuleError(`healthcare.marketplace.ratingAreas: no rating area lists county "${county}"`);
}

export function ageFactor(marketplace: Marketplace, age: number): number {
  const a = Math.max(0, Math.min(64, Math.floor(age)));
  const point = marketplace.ageCurve.points.find((p) => p.age === a);
  if (!point) throw new HealthcareRuleError(`healthcare.marketplace.ageCurve has no point for age ${a}`);
  return point.factor;
}

export interface PlanChoice {
  plan: MarketplacePlan;
  /** Factor applied to the plan's rates to carry them from the plan year to the projection year. */
  scale: number;
}

function plansInArea(marketplace: Marketplace, ratingAreaId: string, year: number): { plans: MarketplacePlan[]; planYear: number } {
  const inArea = marketplace.plans.filter((p) => p.ratingAreaId === ratingAreaId && p.year <= year);
  if (inArea.length === 0) throw new HealthcareRuleError(`healthcare.marketplace.plans: no plans for rating area "${ratingAreaId}" in or before ${year}`);
  const planYear = Math.max(...inArea.map((p) => p.year));
  return { plans: inArea.filter((p) => p.year === planYear), planYear };
}

export function benchmarkPlan(marketplace: Marketplace, ratingAreaId: string, year: number, healthcareFactor: (fromYear: number) => number): PlanChoice {
  const { plans, planYear } = plansInArea(marketplace, ratingAreaId, year);
  const b = plans.find((p) => p.benchmark);
  if (!b) throw new HealthcareRuleError(`healthcare.marketplace.plans: no benchmark plan flagged for rating area "${ratingAreaId}" year ${planYear}`);
  return { plan: b, scale: healthcareFactor(planYear) };
}

/**
 * Whether a plan of `tier` is on offer in the rating area for `year` under the same lookup choosePlan makes (the
 * latest plan year at or before `year`). Never throws: no table, no area or no plan of that tier is "not offered".
 * Catalogue entries ask this before pricing a tier so a pack that carries only silver plans (a data gap) yields no
 * bronze or gold row instead of a HealthcareRuleError mid-run.
 */
export function tierOffered(marketplace: Marketplace, ratingAreaId: string, year: number, tier: MetalTier): boolean {
  if (!marketplace.plans.some((p) => p.ratingAreaId === ratingAreaId && p.year <= year)) return false;
  return plansInArea(marketplace, ratingAreaId, year).plans.some((p) => p.metal === tier || (tier === 'silver' && p.benchmark));
}

export function choosePlan(marketplace: Marketplace, ratingAreaId: string, year: number, planId: string | undefined, tier: MetalTier | undefined, healthcareFactor: (fromYear: number) => number): PlanChoice {
  const { plans, planYear } = plansInArea(marketplace, ratingAreaId, year);
  const scale = healthcareFactor(planYear);
  if (planId !== undefined) {
    const p = plans.find((x) => x.id === planId);
    if (!p) throw new HealthcareRuleError(`healthcare.marketplace.plans: plan "${planId}" not offered in rating area "${ratingAreaId}" for ${planYear}`);
    return { plan: p, scale };
  }
  const t = tier ?? 'silver';
  if (t === 'silver') {
    const b = plans.find((p) => p.benchmark);
    if (b) return { plan: b, scale };
  }
  const ofTier = plans.filter((p) => p.metal === t).sort((a, b) => a.baseRate21.value - b.baseRate21.value);
  const first = ofTier[0];
  if (!first) throw new HealthcareRuleError(`healthcare.marketplace.plans: no ${t} plan in rating area "${ratingAreaId}" for ${planYear}`);
  return { plan: first, scale };
}

export interface CoveredPerson {
  personId: string;
  ratingAge: number;
  /** This person's own plan or tier, from their coverage segment; with neither, the household's (the input's) is used. */
  planId?: string | undefined;
  tier?: MetalTier | undefined;
}

export function personRate(choice: PlanChoice, marketplace: Marketplace, person: CoveredPerson): number {
  return choice.plan.baseRate21.value * choice.scale * ageFactor(marketplace, person.ratingAge);
}

/** The law that prices the year's credit. With the household's "assume the enhanced credits are extended" switch on,
 *  the latest law the pack flags `extendable` that has started stays in force past its end; a pack that flags none
 *  prices as if the switch were off. Otherwise the laws are read by date. */
export function lawInForce(laws: SubsidyLaw[], year: number, assumeExtended: boolean): SubsidyLaw {
  if (assumeExtended) {
    const extended = laws.filter((l) => l.extendable === true && l.appliesFromYear <= year).sort((a, b) => b.appliesFromYear - a.appliesFromYear)[0];
    if (extended) return extended;
  }
  const matching = laws.filter((l) => l.appliesFromYear <= year && (l.appliesToYear === null || year <= l.appliesToYear));
  // A temporary law overlapping a permanent one supersedes it while it runs.
  const temporary = matching.find((l) => l.appliesToYear !== null);
  if (temporary) return temporary;
  const permanent = matching[0];
  if (!permanent) throw new HealthcareRuleError(`healthcare.subsidy.laws: no law in force for ${year}`);
  return permanent;
}

/** Poverty level for the household size in the year, from the latest row at or before it indexed by general inflation. */
export function povertyLevel(subsidy: Pick<Subsidy, 'fpl'>, year: number, householdSize: number, generalFactor: (fromYear: number) => number): { amount: number; rowYear: number } {
  const row = latestAtOrBefore(subsidy.fpl.rows, year);
  if (!row) throw new HealthcareRuleError(`healthcare.subsidy.fpl.rows: no row at or before ${year}`);
  const amount = (row.base + Math.max(0, householdSize - 1) * row.perAdditionalPerson) * generalFactor(row.year);
  return { amount, rowYear: row.year };
}

/** The guideline the credit for a coverage year is tested on (Decision 92): the one published the year before, so the
 *  latest row at or before that year, raised by general inflation to it when the row is older. `factorTo(y)` gives the
 *  general-inflation factor from a row's year to `y`. A coverage year earlier than every row uses the earliest row as
 *  it stands, and `early` says so. */
export function creditGuideline(subsidy: Pick<Subsidy, 'fpl'>, coverageYear: number, householdSize: number, factorTo: (toYear: number) => (fromYear: number) => number): { amount: number; rowYear: number; early: boolean } {
  const guidelineYear = coverageYear - 1;
  const size = Math.max(0, householdSize - 1);
  const row = latestAtOrBefore(subsidy.fpl.rows, guidelineYear);
  if (row) return { amount: (row.base + size * row.perAdditionalPerson) * factorTo(guidelineYear)(row.year), rowYear: row.year, early: false };
  const first = subsidy.fpl.rows.reduce<Subsidy['fpl']['rows'][number] | undefined>((a, b) => (a === undefined || b.year < a.year ? b : a), undefined);
  if (!first) throw new HealthcareRuleError('healthcare.subsidy.fpl.rows: no rows');
  return { amount: first.base + size * first.perAdditionalPerson, rowYear: first.year, early: true };
}

/** Which side of the income lines a marketplace year's income falls (Decision 92), lowest first. */
export type IncomeBand = 'medicaid' | 'underFloor' | 'credit' | 'overCliff';
export const BAND_RANK: Record<IncomeBand, number> = { medicaid: 0, underFloor: 1, credit: 2, overCliff: 3 };
/** The line at the top of each band, in the words a warning uses. */
export const BAND_UPPER_LINE: Record<IncomeBand, string | null> = {
  medicaid: 'the line where Medicaid ends',
  underFloor: 'the line where the premium credit starts',
  credit: 'the level where the premium credit is lost',
  overCliff: null,
};

/** The band an income falls in. Under the state's Medicaid line (when it expanded) it is Medicaid; otherwise under
 *  100% of the credit's guideline there is no credit; over the cliff, when the law has one, there is none either.
 *  Income of zero or less is under both lines. */
export function incomeBand(magi: number, creditFpl: number, medicaidLine: number | null, cliffIncome: number | null): IncomeBand {
  if (medicaidLine !== null && (magi <= 0 || magi < medicaidLine)) return 'medicaid';
  if (magi <= 0 || magi < creditFpl) return 'underFloor';
  if (cliffIncome !== null && magi > cliffIncome) return 'overCliff';
  return 'credit';
}

/** What the household pays a month for marketplace cover at an income, by the year's lines. */
export function netMonthlyAt(r: Pick<MarketplaceYearResult, 'law' | 'fpl' | 'medicaidLine' | 'benchmarkMonthly' | 'grossMonthly'>, magi: number): number {
  const band = incomeBand(magi, r.fpl, r.medicaidLine, null);
  if (band === 'medicaid') return 0;
  if (band === 'underFloor') return r.grossMonthly;
  return Math.max(0, r.grossMonthly - creditMonthlyAt(r.law, magi, r.fpl, r.benchmarkMonthly, r.grossMonthly));
}

/** Expected contribution as a percent of income at a given percent of the poverty level; null when ineligible. */
export function applicablePercentage(law: SubsidyLaw, fplPct: number): number | null {
  if (law.eligibilityCliffFplPct !== null && fplPct > law.eligibilityCliffFplPct) return null;
  for (const row of law.applicablePercentage) {
    const within = fplPct >= row.fplFrom && (row.fplTo === null || fplPct < row.fplTo);
    if (!within) continue;
    if (row.fplTo === null || row.fplTo === row.fplFrom) return row.pctFrom;
    const t = (fplPct - row.fplFrom) / (row.fplTo - row.fplFrom);
    return row.pctFrom + t * (row.pctTo - row.pctFrom);
  }
  return null;
}

export function expectedContributionAnnual(law: SubsidyLaw, income: number, fpl: number): number | null {
  if (income <= 0) return null;
  const pct = applicablePercentage(law, (income / fpl) * 100);
  return pct === null ? null : (pct / 100) * income;
}

/** The monthly credit at an income: the benchmark less the expected contribution, never below zero and never more
 *  than the plan's gross premium. Zero at or below zero income and above an eligibility cliff. */
export function creditMonthlyAt(law: SubsidyLaw, magi: number, fpl: number, benchmarkMonthly: number, grossMonthly: number): number {
  const contribution = expectedContributionAnnual(law, magi, fpl);
  const credit = contribution === null ? 0 : Math.max(0, benchmarkMonthly - contribution / 12);
  return Math.min(credit, grossMonthly);
}

/** Income at which the credit reaches zero: the cliff when the law has one, else where contribution meets the benchmark. */
export function creditThresholdIncome(law: SubsidyLaw, fpl: number, benchmarkAnnual: number): number {
  if (law.eligibilityCliffFplPct !== null) return (law.eligibilityCliffFplPct / 100) * fpl;
  let lo = 0;
  let hi = Math.max(benchmarkAnnual * 100, fpl * 100);
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    const c = expectedContributionAnnual(law, mid, fpl);
    if (c !== null && c >= benchmarkAnnual) hi = mid;
    else lo = mid;
  }
  return hi;
}

export interface MarketplaceYearInput {
  year: number;
  marketplace: Marketplace;
  subsidy: Subsidy;
  ratingAreaId: string;
  persons: CoveredPerson[];
  planId?: string | undefined;
  tier?: MetalTier | undefined;
  householdSize: number;
  /** Projected modified AGI for the year; null computes the gross premium with no credit (first pass). */
  magi: number | null;
  assumeEnhancedCreditsExtended: boolean;
  healthcareFactor: (fromYear: number) => number;
  generalFactor: (fromYear: number) => number;
  /** General-inflation factor from a row's year to another year, for the prior-year guideline (Decision 92). */
  generalFactorTo: (toYear: number) => (fromYear: number) => number;
  /** The state's Medicaid fact from the location's chain; null when no pack in the chain carries one. */
  medicaid: { fact: MedicaidFact; basis: Basis } | null;
  marketplaceBasis: Basis;
  /** Where the credit tables came from. */
  subsidyBasis: Basis;
  /** Where the guideline rows came from: a state pack's own rows answer before the national ones (Decision 98). */
  guidelineBasis: Basis;
}

export interface MarketplaceYearResult {
  grossMonthlyByPerson: number[];
  grossMonthly: number;
  benchmarkMonthly: number;
  creditMonthly: number;
  netMonthly: number;
  planId: string;
  oopMaxIndividual: number;
  /** Each person's own plan's individual maximum, in the order of `persons`. */
  oopMaxIndividualByPerson: number[];
  oopMaxFamily: number;
  law: SubsidyLaw;
  /** The guideline the credit is tested on: the one published the year before the coverage year. */
  fpl: number;
  /** The income under which the state's Medicaid covers the household, in the year's dollars; null when not expanded. */
  medicaidLine: number | null;
  /** Null on a pricing with no income behind it (the first pass). */
  band: IncomeBand | null;
  /** True when no pack in the location's chain carries the state's Medicaid fact. */
  medicaidFactMissing: boolean;
  /** True when the coverage year is earlier than every guideline row. */
  guidelineEarly: boolean;
  guidelineRowYear: number;
  cliff: { thresholdIncome: number; distance: number; projectedIncome: number; floorIncome: number };
  basis: Basis[];
}

export function marketplaceYear(input: MarketplaceYearInput): MarketplaceYearResult {
  const { marketplace, subsidy, year } = input;
  // each member is priced on their own plan or tier; the credit is the household's, against the benchmark
  const choiceFor = (p: CoveredPerson | undefined): PlanChoice => {
    const own = p !== undefined && (p.planId !== undefined || p.tier !== undefined);
    return choosePlan(marketplace, input.ratingAreaId, year, own ? p.planId : input.planId, own ? p.tier : input.tier, input.healthcareFactor);
  };
  const choices = input.persons.map(choiceFor);
  const chosen = choices[0] ?? choiceFor(undefined);
  const bench = benchmarkPlan(marketplace, input.ratingAreaId, year, input.healthcareFactor);
  const grossByPerson = input.persons.map((p, i) => personRate(choices[i] as PlanChoice, marketplace, p));
  const grossMonthly = grossByPerson.reduce((a, b) => a + b, 0);
  const benchmarkMonthly = input.persons.reduce((sum, p) => sum + personRate(bench, marketplace, p), 0);
  const law = lawInForce(subsidy.laws, year, input.assumeEnhancedCreditsExtended);
  const { amount: fpl, rowYear, early } = creditGuideline(subsidy, year, input.householdSize, input.generalFactorTo);
  // Medicaid reads the current year's guideline, not the prior one; a year earlier than every row reads the earliest
  // row as it stands, as the credit does (the credit's guideline is early whenever this one is)
  const fact = input.medicaid?.fact;
  const currentGuideline = (): number => (subsidy.fpl.rows.some((r) => r.year <= year) ? povertyLevel(subsidy, year, input.householdSize, input.generalFactor).amount : fpl);
  const medicaidLine = fact?.expanded === true && fact.adultLimitFplPct !== undefined ? (fact.adultLimitFplPct / 100) * currentGuideline() : null;
  const magi = input.magi ?? 0;
  const threshold = creditThresholdIncome(law, fpl, benchmarkMonthly * 12);
  const band = input.magi === null ? null : incomeBand(magi, fpl, medicaidLine, law.eligibilityCliffFplPct !== null ? threshold : null);
  const onMedicaid = band === 'medicaid';
  const creditMonthly = band === 'credit' || band === 'overCliff' ? creditMonthlyAt(law, magi, fpl, benchmarkMonthly, grossMonthly) : 0;
  const basis: Basis[] = [
    input.marketplaceBasis,
    ...[...new Map([chosen, ...choices].map((c) => [c.plan.id, c.plan])).values()].map((plan) => ({ ...input.marketplaceBasis, path: `healthcare.marketplace.plans[${plan.id}].baseRate21`, asOf: plan.baseRate21.asOf, source: plan.baseRate21.source, sourceUrl: plan.baseRate21.sourceUrl })),
    { ...input.marketplaceBasis, path: `healthcare.marketplace.plans[${bench.plan.id}].baseRate21`, asOf: bench.plan.baseRate21.asOf, source: bench.plan.baseRate21.source, sourceUrl: bench.plan.baseRate21.sourceUrl },
    { ...input.marketplaceBasis, path: 'healthcare.marketplace.ageCurve', asOf: marketplace.ageCurve.asOf, source: marketplace.ageCurve.source, sourceUrl: marketplace.ageCurve.sourceUrl },
    { ...input.subsidyBasis, path: `healthcare.subsidy.laws[${law.label}]`, asOf: law.lawAsOf, source: law.source, sourceUrl: law.sourceUrl },
    { ...input.guidelineBasis, path: `healthcare.subsidy.fpl.rows[${rowYear}]`, source: subsidy.fpl.source, sourceUrl: subsidy.fpl.sourceUrl },
    ...(input.medicaid ? [{ ...input.medicaid.basis, path: 'healthcare.medicaid', asOf: input.medicaid.fact.asOf, source: input.medicaid.fact.source, sourceUrl: input.medicaid.fact.sourceUrl }] : []),
  ];
  return {
    grossMonthlyByPerson: grossByPerson,
    grossMonthly,
    benchmarkMonthly,
    creditMonthly,
    netMonthly: onMedicaid ? 0 : Math.max(0, grossMonthly - creditMonthly),
    planId: chosen.plan.id,
    oopMaxIndividual: chosen.plan.oopMax * chosen.scale,
    oopMaxIndividualByPerson: choices.map((c) => c.plan.oopMax * c.scale),
    oopMaxFamily: chosen.plan.oopMaxFamily * chosen.scale,
    law,
    fpl,
    medicaidLine,
    band,
    medicaidFactMissing: input.medicaid === null,
    guidelineEarly: early,
    guidelineRowYear: rowYear,
    cliff: { thresholdIncome: threshold, distance: threshold - magi, projectedIncome: magi, floorIncome: Math.max(fpl, medicaidLine ?? 0) },
    basis,
  };
}

export interface MedicareYearInput {
  year: number;
  medicare: Medicare;
  filing: 'single' | 'marriedJoint';
  magiTwoYearsPrior: number;
  medigapLetter?: 'A' | 'B' | 'D' | 'G' | 'HDG' | 'K' | 'L' | 'M' | 'N' | undefined;
  medigapOverrideMonthly?: number | undefined;
  /** A supplemental rate found for this place before the national list (the nearest pack's own, Decision 58). */
  supplemental?: { rate: MedigapRate; basis: Basis; path: string } | undefined;
  age: number;
  /** Medicare Advantage: Part B plus surcharge only; no Part D base and no supplemental plan. */
  advantage: boolean;
  healthcareFactor: (fromYear: number) => number;
  generalFactor: (fromYear: number) => number;
  /** Factor for tables without a year (supplemental rates): the healthcare factor from the start year. */
  startFactor: number;
  medicareBasis: Basis;
}

export interface MedicareYearResult {
  partBStandardMonthly: number;
  partBMonthly: number;
  partDMonthly: number;
  partDSurchargeMonthly: number;
  medigapMonthly: number;
  surchargeMonthly: number;
  grossMonthly: number;
  basis: Basis[];
}

/** The yearly out-of-pocket cap of Medicare cover (Decision 59), from the latest premiums row at or before the year:
 *  Advantage, its in-network maximum; Original Medicare with a supplemental plan, the Part B deductible plus the Part D
 *  out-of-pocket threshold; Original Medicare alone has no cap (null). Null too when the row lacks the figure. */
export function medicareCareCap(medicare: Medicare, year: number, advantage: boolean, supplemental: boolean, healthcareFactor: (fromYear: number) => number): { cap: number; path: string; asOf: string; source: string; sourceUrl: string } | null {
  const row = latestAtOrBefore(medicare.premiums, year);
  if (!row) return null;
  const hf = healthcareFactor(row.year);
  if (advantage) {
    const m = row.advantageMoopInNetwork;
    return m ? { cap: m.value * hf, path: `healthcare.medicare.premiums[${row.year}].advantageMoopInNetwork`, asOf: m.asOf, source: m.source, sourceUrl: m.sourceUrl } : null;
  }
  const d = row.partDOutOfPocketThreshold;
  if (!supplemental || !d) return null;
  return { cap: (row.partBDeductible.value + d.value) * hf, path: `healthcare.medicare.premiums[${row.year}].partBDeductible+partDOutOfPocketThreshold`, asOf: d.asOf, source: d.source, sourceUrl: d.sourceUrl };
}

function irmaaBasis(base: Basis, medicare: Medicare, year: number, filing: string): Basis {
  const src = (medicare.irmaaSources ?? []).find((x) => x.year === year);
  const b: Basis = { ...base, path: `healthcare.medicare.irmaa[${year}][${filing}]` };
  return src ? { ...b, asOf: src.asOf, source: src.source, sourceUrl: src.sourceUrl } : b;
}

export function medicareYear(input: MedicareYearInput): MedicareYearResult {
  const { medicare, year } = input;
  const row = latestAtOrBefore(medicare.premiums, year);
  if (!row) throw new HealthcareRuleError(`healthcare.medicare.premiums: no row at or before ${year}`);
  const hf = input.healthcareFactor(row.year);
  const partBStandard = row.partB.value * hf;
  const partDBase = input.advantage ? 0 : row.partDBase.value * hf;

  const irmaaYears = medicare.irmaa.filter((b) => b.year <= year && b.filing === input.filing);
  if (irmaaYears.length === 0) throw new HealthcareRuleError(`healthcare.medicare.irmaa: no ${input.filing} brackets at or before ${year}`);
  const irmaaYear = Math.max(...irmaaYears.map((b) => b.year));
  const brackets = irmaaYears.filter((b) => b.year === irmaaYear).sort((a, b) => (a.magiUpTo ?? Infinity) - (b.magiUpTo ?? Infinity));
  const gf = input.generalFactor(irmaaYear);
  const hfI = input.healthcareFactor(irmaaYear);
  const bracket = brackets.find((b) => b.magiUpTo === null || input.magiTwoYearsPrior <= b.magiUpTo * gf);
  if (!bracket) throw new HealthcareRuleError(`healthcare.medicare.irmaa: no top bracket (magiUpTo null) for ${input.filing} ${irmaaYear}`);
  const base = brackets[0] as (typeof brackets)[number];
  const partBSurcharge = (bracket.partBMonthly - base.partBMonthly) * hfI;
  const partDSurcharge = bracket.partDSurcharge * hfI;

  let medigap = 0;
  const basis: Basis[] = [
    { ...input.medicareBasis, path: `healthcare.medicare.premiums[${row.year}].partB`, asOf: row.partB.asOf, source: row.partB.source, sourceUrl: row.partB.sourceUrl },
    irmaaBasis(input.medicareBasis, medicare, irmaaYear, input.filing),
  ];
  if (!input.advantage) basis.push({ ...input.medicareBasis, path: `healthcare.medicare.premiums[${row.year}].partDBase`, asOf: row.partDBase.asOf, source: row.partDBase.source, sourceUrl: row.partDBase.sourceUrl });
  if (!input.advantage && input.medigapLetter !== undefined) {
    const letter = input.medigapLetter;
    const local = input.supplemental;
    const rate = local?.rate ?? medicare.medigap.find((m) => m.letter === letter && input.age >= m.ageFrom && input.age <= m.ageTo);
    if (input.medigapOverrideMonthly !== undefined) {
      // The household typed its own supplemental premium (no public rate table, or a quote in hand). Basis says so.
      medigap = input.medigapOverrideMonthly * input.startFactor;
      basis.push({ ...input.medicareBasis, level: 'override', path: `healthcare.medicare.medigap[${letter}] (typed by the household)`, asOf: '' });
    } else if (rate) {
      medigap = rate.monthly.value * input.startFactor;
      basis.push({ ...(local ? local.basis : input.medicareBasis), path: local ? local.path : `healthcare.medicare.medigap[${letter}][${rate.ageFrom}-${rate.ageTo}]`, asOf: rate.monthly.asOf, source: rate.monthly.source, sourceUrl: rate.monthly.sourceUrl });
    } else {
      throw new HealthcareRuleError(
        `healthcare.medicare.medigap: no public rate for letter ${letter} at age ${input.age} in this location's packs; set medigapPremiumOverrideMonthly on the healthcare segment with your own quote`,
      );
    }
  }
  const surcharge = partBSurcharge + partDSurcharge;
  return {
    partBStandardMonthly: partBStandard,
    partBMonthly: partBStandard + partBSurcharge,
    partDMonthly: partDBase,
    partDSurchargeMonthly: partDSurcharge,
    medigapMonthly: medigap,
    surchargeMonthly: surcharge,
    grossMonthly: partBStandard + partBSurcharge + partDBase + partDSurcharge + medigap,
    basis,
  };
}

/** Whether a coverage row is priced by the age default below: true when it gives no usual care cost of its own.
 *  A form asks this before it shows the default beside the empty field. */
export function pricedByCareDefault(row: { oopOverrideAnnual?: unknown }): boolean {
  return row.oopOverrideAnnual === undefined;
}

/** The typical yearly out-of-pocket cost for a person of this age at a location, in today's dollars: the pack's row
 *  for the age group times the location's care price index. A person younger than the first group uses the first
 *  group. The default the engine charges when a coverage row gives no figure, and the figure a form shows beside an
 *  empty field: one function, so the two cannot disagree. Throws when no pack in the chain carries the table. */
export function typicalCareCost(resolver: Resolver, loc: string, age: number): { annual: number; row: NonNullable<HealthcareFile['typicalOop']>['rows'][number]; table: Basis; index: Basis } {
  const typical = resolver.require<NonNullable<HealthcareFile['typicalOop']>>(loc, 'healthcare.typicalOop');
  const groups = typical.value.rows;
  const row = groups.find((r) => age >= r.ageFrom && age <= r.ageTo) ?? (groups[0] && age < groups[0].ageFrom ? groups[0] : undefined);
  if (!row) throw new HealthcareRuleError(`healthcare.typicalOop.rows has no age group for age ${age}`);
  const idx = resolver.require<number>(loc, 'prices.healthcareOop');
  return { annual: Math.max(0, row.annualOop.value * idx.value), row, table: typical.basis, index: idx.basis };
}

/** The marketplace that can price a location (Decision 57), the one lookup the engine, the levers and the estimators
 *  share: the nearest pack in its chain whose rating areas list the county or
 *  carry a statewide area. A pack with county areas only passes the question up the chain; when none can price it,
 *  the nearest pack's own refusal is the error. */
export function marketplaceFor(resolver: Resolver, loc: string, county: string | undefined = resolver.meta(loc).county): { res: ReturnType<Resolver['require']> & { value: NonNullable<HealthcareFile['marketplace']> }; area: ReturnType<typeof findRatingArea> } {
  let first: unknown;
  const seen = new Set<unknown>();
  for (const id of resolver.chain(loc)) {
    const res = resolver.resolve<NonNullable<HealthcareFile['marketplace']>>(id, 'healthcare.marketplace');
    if (!res || seen.has(res.value)) continue;
    seen.add(res.value);
    try {
      return { res, area: findRatingArea(res.value, county) };
    } catch (e) {
      first ??= e;
    }
  }
  if (first !== undefined) throw first;
  // no pack in the chain has a marketplace: require throws the missing-value error naming the path
  const res = resolver.require<NonNullable<HealthcareFile['marketplace']>>(loc, 'healthcare.marketplace');
  return { res, area: findRatingArea(res.value, county) };
}
