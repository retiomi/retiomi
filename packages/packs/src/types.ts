// Location-pack data shapes. These are the TypeScript twins of the JSON Schemas in ../schema/.
// Spec: docs/retirement-planner-spec.md D2. Every leaf value carries provenance.

export type Licence =
  | 'public-domain-us-gov'
  | 'gov-open-data'
  | 'CC0-1.0'
  | 'CC-BY-4.0'
  | 'ODbL-1.0'
  | 'project-authored-CC-BY-4.0';

export const LICENCE_ALLOWLIST: readonly Licence[] = [
  'public-domain-us-gov',
  'gov-open-data',
  'CC0-1.0',
  'CC-BY-4.0',
  'ODbL-1.0',
  'project-authored-CC-BY-4.0',
];

/** A single sourced number. Every leaf value in a pack is one of these. */
export interface Sourced<T = number> {
  value: T;
  source: string; // publisher and document title
  sourceUrl: string; // https only
  asOf: string; // ISO date YYYY-MM-DD
  licence: Licence;
  note?: string;
}

export interface PackMeta {
  id: string; // "us", "us/ca", "us/ca/fremont"
  name: string;
  country: string; // ISO 3166-1 alpha-2, lower case
  region?: string; // ISO 3166-2 subdivision, lower case, without country prefix ("ca")
  parentId: string | null; // fallback chain; null only for a country pack (falls back to global defaults)
  currency: string; // ISO 4217
  asOf: string;
  maintainers: string[]; // handles, not real names
  licence: Licence; // licence of the pack files themselves (not of each row's source)
  taxJurisdiction?: string; // id used by taxes.json, e.g. "us" or "us-ca"; inherited from parent when absent
  county?: string; // lower-case county name; a city pack declares it so the engine can find its marketplace rating area
}

export type PriceCategory =
  | 'housingRent1br'
  | 'housingRent2br'
  | 'housingRent3br'
  | 'groceries'
  | 'dining'
  | 'localTransport'
  | 'utilities'
  | 'leisure'
  | 'healthcareOop'
  | 'overall';

/** Price levels relative to the fixed global baseline, US national average = 1.00 (Decision 17). */
/** Decision 62: every data file's last day of use, and earlier days for sections from other publishers. The loader
 *  removes what is past its day, so the engine only ever sees tables in date. Required by the schemas; optional here
 *  so synthetic packs built in tests need not carry it. */
export interface Validity {
  validUntil?: string;
  sectionsValidUntil?: Record<string, string>;
}

export type PricesFile = Partial<Record<PriceCategory, Sourced>> & Validity;

export interface PropertyTaxRule {
  rate: Sourced; // effective annual rate on assessed value
  assessment: 'market-value' | 'purchase-price-capped';
  annualAssessmentCapPct?: Sourced; // e.g. 2 for a 2% cap
  reassessOnSale: boolean;
}

export interface HousingFile extends Validity {
  medianPurchasePrice?: Sourced;
  medianRentByBedrooms?: Partial<Record<'0' | '1' | '2' | '3' | '4', Sourced>>;
  propertyTax?: PropertyTaxRule;
  insuranceAnnual?: Sourced;
  maintenancePctOfValue?: Sourced;
  appreciationAnnualPct?: Sourced; // long-run nominal
}

export type HealthcareSystem = 'aca-marketplace' | 'medicare' | 'national-health' | 'private-only';
export type MetalTier = 'bronze' | 'silver' | 'gold' | 'platinum' | 'catastrophic';
export type FilingStatus = 'single' | 'marriedJoint' | 'marriedSeparate' | 'headOfHousehold';

export interface RatingArea {
  id: string; // e.g. "us-ca-6"
  name: string;
  counties: string[]; // lower-case county names; may be empty on a statewide area
  zips?: string[];
  /** The state's average across its rating areas, used where the location names no county or no area lists it. */
  statewide?: true;
}

export interface AgeCurvePoint {
  age: number; // 0..64 ; 64 applies to 64+ pre-65
  factor: number; // relative to age 21 = 1.00
}

export interface MarketplacePlan {
  id: string;
  issuer: string;
  metal: MetalTier;
  ratingAreaId: string;
  year: number;
  baseRate21: Sourced; // monthly premium for a 21-year-old at the standard rate
  tobaccoFactor: number; // the plan's published surcharge factor; the engine does not apply it
  deductible: number; // individual
  oopMax: number; // individual
  oopMaxFamily: number;
  benchmark: boolean; // second-lowest-cost silver in its rating area for that year
}

export interface FplRow {
  year: number;
  base: number; // household size 1, annual
  perAdditionalPerson: number;
}

export interface ApplicablePercentageRow {
  fplFrom: number; // percent of FPL, inclusive
  fplTo: number | null; // exclusive; null = no upper bound
  pctFrom: number; // expected contribution as % of income at fplFrom
  pctTo: number; // at fplTo (linear between)
}

export interface SubsidyLaw {
  lawAsOf: string; // ISO date the rule set took effect
  label: string; // e.g. "ARPA/IRA enhanced credits" or "ACA baseline"
  appliesFromYear: number;
  appliesToYear: number | null;
  eligibilityCliffFplPct: number | null; // 400 under baseline law; null = no cliff
  /** The law a household's "assume the enhanced credits are extended" switch keeps in force past appliesToYear. */
  extendable?: boolean;
  applicablePercentage: ApplicablePercentageRow[];
  source: string;
  sourceUrl: string;
  licence: Licence;
}

export interface MedicarePremiumYear {
  year: number;
  partB: Sourced; // standard monthly premium
  partBDeductible: Sourced;
  partDBase: Sourced; // national base beneficiary premium
  /** Part D annual out-of-pocket threshold; after it covered drugs cost nothing (Decision 59). */
  partDOutOfPocketThreshold?: Sourced;
  /** Medicare Advantage mandatory in-network maximum out-of-pocket (Decision 59). */
  advantageMoopInNetwork?: Sourced;
}

export interface IrmaaBracket {
  year: number;
  filing: 'single' | 'marriedJoint';
  magiUpTo: number | null; // null = top bracket
  partBMonthly: number; // total Part B premium at this bracket
  partDSurcharge: number; // monthly Part D income-related adjustment
}

export interface MedigapRate {
  letter: 'A' | 'B' | 'D' | 'G' | 'HDG' | 'K' | 'L' | 'M' | 'N';
  ageFrom: number;
  ageTo: number;
  monthly: Sourced;
  /** The pricing area this rate applies in (supplemental.areas); absent, it applies anywhere in the pack (Decision 61). */
  areaId?: string;
}

/** A supplemental pricing area: a group of counties an insurer prices alike. `rest` prices every county no other area lists. */
export interface SupplementalArea {
  id: string;
  name: string;
  counties: string[];
  rest?: true;
}

/** Typical yearly out-of-pocket spending on care for one age group, at national cost index 1.00, before plan caps. */
export interface TypicalOopRow {
  ageFrom: number;
  ageTo: number; // inclusive
  annualOop: Sourced;
}

/** Whether the state expanded Medicaid, and the adult limit as a percent of the poverty guideline when it did. */
export interface MedicaidFact {
  expanded: boolean;
  adultLimitFplPct?: number;
  source: string;
  sourceUrl: string;
  licence: Licence;
  asOf: string;
  note?: string;
}

export interface HealthcareFile extends Validity {
  system: HealthcareSystem;
  marketplace?: {
    ratingAreas: RatingArea[];
    ageCurve: { points: AgeCurvePoint[]; source: string; sourceUrl: string; asOf: string; licence: Licence };
    plans: MarketplacePlan[];
  };
  subsidy?: {
    fpl: { rows: FplRow[]; source: string; sourceUrl: string; licence: Licence };
    /** The credit tables; a state pack carrying only its own guideline rows leaves them to the country pack (Decision 98). */
    laws?: SubsidyLaw[];
  };
  medicare?: {
    premiums: MedicarePremiumYear[];
    irmaa: IrmaaBracket[];
    /** Where each year of irmaa brackets comes from (Decision 60). */
    irmaaSources?: { year: number; source: string; sourceUrl: string; asOf: string; licence: Licence }[];
    medigap: MedigapRate[];
    eligibilityAge: number;
  };
  /** Supplemental (Medigap) rates for this place; the nearest pack with the letter and age wins over medicare.medigap (Decision 58). */
  supplemental?: { areas?: SupplementalArea[]; rates: MedigapRate[] };
  /** The default for a person whose plan gives no usual care cost: rows by age group, youngest first. */
  typicalOop?: { rows: TypicalOopRow[] };
  /** The state's Medicaid fact for adults without children (Decision 92). */
  medicaid?: MedicaidFact;
  privateIntl?: { byAge: { ageFrom: number; ageTo: number; monthly: Sourced }[] };
}

export type InflationCategory =
  | 'general'
  | 'housing'
  | 'healthcare'
  | 'food'
  | 'insurance'
  | 'utilities'
  | 'travel'
  | 'education'
  | 'leisure'
  | 'transport';

export interface InflationFile extends Validity {
  /** Fixed per-category long-run rates for the "lived" preset (Decision 12), percent per year. */
  livedPreset?: Partial<Record<InflationCategory, Sourced>>;
  /** The headline index for the "official" preset, percent per year. */
  official?: Sourced;
  /** Optional historical series by category (year -> index level or % change). */
  series?: Partial<Record<InflationCategory, { points: { year: number; pct: number }[]; source: string; sourceUrl: string; licence: Licence }>>;
}

export interface Bracket {
  upTo: number | null; // taxable income ceiling for this bracket; null = top
  rate: number; // percent
}

/** A state tax on long-term capital gains alone, above one household deduction; rate thresholds are not indexed. */
export interface CapitalGainsExcise {
  standardDeduction: number;
  deductionAsOfYear: number;
  deductionIndexed: boolean;
  brackets: Bracket[];
  /** The excise paid is credited against the state income tax, so the household pays the larger of the two. */
  creditAgainstIncomeTax: boolean;
}

/** The self-employment tax of a year (Decision 99). Rates are percents; the wage base is in the year's dollars. */
export interface SelfEmploymentTaxTable {
  netEarningsPct: number;
  socialSecurityRatePct: number;
  medicareRatePct: number;
  wageBase: number;
  source: string;
  sourceUrl: string;
  asOf: string;
}

/** The employee's payroll tax (Decision 101); the wage base is the same as the selfEmploymentTax section's. */
export interface PayrollTaxTable {
  socialSecurityRatePct: number;
  medicareRatePct: number;
  wageBase: number;
  source: string;
  sourceUrl: string;
  asOf: string;
}

/** A 401(k) plan's yearly limits (Decision 99), in the year's dollars. */
export interface RetirementPlanLimits {
  electiveDeferral: number;
  catchUpAge50: number;
  catchUpAge60To63: number;
  /** Employee and employer together, before any catch-up. */
  definedContributionLimit: number;
  /** A self-employed person's employer contribution, percent of net profit less half the self-employment tax. */
  selfEmployedEmployerRatePct: number;
  source: string;
  sourceUrl: string;
  asOf: string;
}

export interface TaxYear {
  year: number;
  brackets: Record<FilingStatus, Bracket[]>;
  standardDeduction: Record<FilingStatus, number>;
  additionalSeniorDeduction?: Record<FilingStatus, number>; // per qualifying person 65+
  seniorBonusDeduction?: { amount: number; phaseOutStart: Record<FilingStatus, number>; phaseOutRatePct: number; appliesToYear: number }; // temporary federal deduction
  capitalGainsBrackets?: Record<FilingStatus, Bracket[]>; // long-term; absent = gains taxed as ordinary income (states)
  netInvestmentIncomeTax?: { rate: number; threshold: Record<FilingStatus, number> };
  selfEmploymentTax?: SelfEmploymentTaxTable; // national only (Decision 99)
  payrollTax?: PayrollTaxTable; // national only (Decision 101)
  additionalMedicareTax?: { rate: number; threshold: Record<FilingStatus, number> }; // national only: on wages over a fixed threshold, not indexed
  retirementPlanLimits?: RetirementPlanLimits; // national only (Decision 99)
  socialSecurityBenefits: 'federal-formula' | 'exempt' | 'ordinary';
  retirementIncome: 'ordinary' | 'exempt';
  earlyWithdrawalPenaltyPct?: number; // state-level add-on (CA 2.5%)
  primaryHomeGainExclusion?: Record<FilingStatus, number>; // national only; engine falls back to a documented constant when absent
  realEstateGainsExempt?: boolean; // state only: real-estate gains leave the state income base and any excise (Washington)
  capitalGainsExcise?: CapitalGainsExcise; // state only: a tax on long-term gains alone (Washington)
  source: string;
  sourceUrl: string;
  licence: Licence;
}

export interface TaxesFile extends Validity {
  jurisdiction: string; // "us" | "us-ca"
  level: 'national' | 'subnational';
  indexBracketsAfterLastYear: boolean; // engine inflates brackets by general inflation beyond the last table year
  years: TaxYear[];
}

export interface LtcFile extends Validity {
  homeCareMonthly?: Sourced;
  assistedLivingMonthly?: Sourced;
  nursingPrivateMonthly?: Sourced;
}

export interface SocialInsuranceRules extends Validity {
  fullRetirementAge: { birthYearFrom: number; birthYearTo: number | null; fraYears: number; fraMonths: number }[];
  earlyReductionPctPerMonthFirst36: number;
  earlyReductionPctPerMonthBeyond36: number;
  delayedCreditPctPerMonth: number;
  earliestClaimAge: number;
  latestCreditAge: number;
  spousalMaxPctOfPrimary: number;
  survivorPctOfPrimary: number;
  taxation: { base1: Record<'single' | 'marriedJoint', number>; base2: Record<'single' | 'marriedJoint', number>; pct1: number; pct2: number };
  rmdStartAge: { birthYearFrom: number; birthYearTo: number | null; age: number }[];
  rmdDivisor: { age: number; divisor: number }[]; // uniform lifetime table
  earlyWithdrawalAge: number;
  earlyWithdrawalPenaltyPct: number;
  source: string;
  sourceUrl: string;
  licence: Licence;
}

export interface ReturnReferenceRow {
  assetClass: 'us-equity' | 'intl-equity' | 'bonds' | 'cash' | 'real-estate' | 'balanced-60-40';
  nominalMeanPct: number;
  realMeanPct: number;
  deviationPct: number;
  periodFrom: number;
  periodTo: number;
  source: string;
  sourceUrl: string;
  licence: Licence;
}

export interface ReturnsFile extends Validity {
  rows: ReturnReferenceRow[];
  /** Shipped presets by equity share: the UI maps an equity share to mean/deviation through these. */
  presets: { id: string; label: string; equitySharePct: number; nominalMeanPct: number; deviationPct: number }[];
}

/** One fact a region switches on: a coverage fact name and one plain sentence saying why the default is unreliable here. */
export interface RegionFact {
  key: string; // a coverage fact name, e.g. "home:tax"
  why: string; // data, not a question: the guide holds the wording
}

/** facts.json: the facts that matter in this region, by name. Listing a fact makes the planner ask for it instead of assuming. */
export interface FactsFile extends Validity {
  facts: RegionFact[];
}

/** A region fact resolved for a plan: nearest pack in the chain wins the `why`. */
export interface ResolvedRegionFact extends RegionFact {
  packId: string;
}

/** All files of one pack, as loaded from disk. Optional files absent = fall back to parent. */
export interface Pack {
  meta: PackMeta;
  prices?: PricesFile;
  housing?: HousingFile;
  healthcare?: HealthcareFile;
  inflation?: InflationFile;
  taxes?: TaxesFile;
  ltc?: LtcFile;
  socialInsurance?: SocialInsuranceRules;
  returns?: ReturnsFile;
  facts?: FactsFile;
}

/** Where a resolved value came from. Shown on every fact card ("Fremont (city pack, 2026-03)"). */
export interface Basis {
  packId: string;
  level: 'city' | 'region' | 'country' | 'global-default' | 'override';
  asOf: string;
  path: string; // JSON pointer-ish path within the pack
  source?: string;
  sourceUrl?: string;
}

export interface Resolved<T> {
  value: T;
  basis: Basis;
}
