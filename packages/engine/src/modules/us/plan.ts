// The plan fields the US module owns (Decision 94): the filing status, each person's retirement benefit, the
// early-withdrawal exemption on an account and the healthcare coverage, kept under `modules.us` in a version-2 plan.
// Nothing outside this folder reads the section by its path; the kernel asks the module's descriptor (country.ts) and
// the levers, the estimators and the app use the accessors here, published through the module's index.

import type { FilingStatus, InflationCategory, MetalTier } from '@planner/packs';
import type { CountryPlan } from '../../country.js';
import { PlanError } from '../../errors.js';
import type { Id, Plan } from '../../model.js';
import { usPlanSection } from './generated/plan-validator.js';

export const US_MODULE_ID = 'us';
export const US_PLAN_VERSION = 1;

export interface UsBenefit {
  id: Id;
  personId: Id;
  /** Primary insurance amount per month at full retirement age, today's dollars. */
  piaMonthly: number;
  claimAge: number; // 62..70, may include a half: 66.5
  colaCategory?: InflationCategory; // default "general"
}

export interface UsAccountRule {
  accountId: Id;
  /** The early-withdrawal penalty does not apply (Decision 7); an account with no rule is not exempt. */
  penaltyExempt: boolean;
}

export type Coverage =
  | 'employer'
  | 'marketplace'
  | 'medicare'
  | 'medicare-advantage'
  | 'national-health'
  | 'private-intl'
  | 'none';

export interface HealthSegment {
  personId: Id;
  fromAge: number;
  toAge: number; // inclusive
  coverage: Coverage;
  locationId?: string; // default: the calendar's home
  tier?: MetalTier;
  planId?: string;
  medigapLetter?: 'A' | 'B' | 'D' | 'G' | 'HDG' | 'K' | 'L' | 'M' | 'N';
  premiumOverrideMonthly?: number;
  /** Typed by the household when the pack has no public supplemental-plan rate table for the letter (today's dollars). */
  medigapPremiumOverrideMonthly?: number;
  oopOverrideAnnual?: number;
  /** Employer cover's own out-of-pocket maximum, typed by the household (today's dollars); the cap for that coverage. */
  employerOopMaxAnnual?: number;
  employerPremiumMonthly?: number;
  decisionId?: Id;
}

/** A care cost the household pays for more than a passing year: a regular prescription, care at home, a year of
 *  heavy treatment. The plan holds the money and the dates only; the label is the household's own words and is never
 *  read for meaning. */
export interface CareCost {
  id: Id;
  personId: Id;
  label: string;
  /** What the household pays for it in a year, today's dollars. */
  amountAnnual: number;
  fromYear: number;
  /** The last calendar year it is paid, inclusive; absent means for life. */
  toYear?: number;
  /** Which of the plan's inflation rates it grows by from the start year; 'none' keeps the typed dollars. */
  growth: 'healthcare' | 'general' | 'none';
  /** The person's insurance covers it, so it counts toward the cover's out-of-pocket maximum. */
  covered: boolean;
}

export interface UsCoverage {
  segments: HealthSegment[];
  /** Ongoing care costs, priced beside each person's usual yearly figure. */
  careCosts?: CareCost[];
  /** Plan-level toggle (Decision 18): assume the enhanced premium credits are extended beyond their sunset. */
  assumeEnhancedCreditsExtended: boolean;
}

/** A Solo 401(k) (Decision 99): the self-employment income that pays for it and one account of its owner, pre-tax
 *  when the account is tax-deferred and Roth when it is tax-free. The module works out each year's amounts. */
export interface SoloPlan {
  id: Id;
  incomeId: Id;
  accountId: Id;
  /** The employee deferral: the year's limit for the owner's age, or a yearly amount in today's dollars. */
  deferral: 'max' | number;
  /** The employer contribution: the most the year's profit allows, or none. */
  employer: 'max' | 'none';
}

export interface UsPlan {
  version: 1;
  filingStatus: FilingStatus;
  /** At most one per person in this version. */
  benefits: UsBenefit[];
  accountRules: UsAccountRule[];
  coverage: UsCoverage;
  /** Absent in plans saved before it existed, read as none (Decision 99). */
  soloPlans?: SoloPlan[];
}

const ROOT = `modules.${US_MODULE_ID}`;

/** Where each owned field lives, for the forms and the assistant's cards: they write through these, never a literal. */
export const US_PATHS = {
  root: ROOT,
  filingStatus: `${ROOT}.filingStatus`,
  benefits: `${ROOT}.benefits`,
  accountRules: `${ROOT}.accountRules`,
  coverage: `${ROOT}.coverage`,
  segments: `${ROOT}.coverage.segments`,
  careCosts: `${ROOT}.coverage.careCosts`,
  soloPlans: `${ROOT}.soloPlans`,
} as const;

/** The what-if input that scales every care figure: the usual cost on each row, each ongoing cost and the age default. */
export const CARE_COST_LEVER = `${US_PATHS.segments}[*].oopOverrideAnnual`;

/** A new section with nothing in it but the filing status. */
export function emptyUsPlan(filingStatus: FilingStatus): UsPlan {
  return { version: US_PLAN_VERSION, filingStatus, benefits: [], accountRules: [], coverage: { segments: [], assumeEnhancedCreditsExtended: false } };
}

/** The plan's US section, the live object (a caller holding a copy of the plan may change it). A plan without one is
 *  refused: the section is never defaulted. */
export function usPlan(plan: Plan): UsPlan {
  const section = (plan.modules as Record<string, unknown> | undefined)?.[US_MODULE_ID];
  if (section === undefined || section === null) throw new PlanError(`${ROOT} is missing: a household in the United States needs its ${ROOT} section`);
  return section as UsPlan;
}

export function benefitFor(plan: Plan, personId: Id): UsBenefit | undefined {
  return usPlan(plan).benefits.find((b) => b.personId === personId);
}

/** The path of a person's benefit, or null when they have none. */
export function benefitPath(plan: Plan, personId: Id): string | null {
  const i = usPlan(plan).benefits.findIndex((b) => b.personId === personId);
  return i < 0 ? null : `${US_PATHS.benefits}[${i}]`;
}

/** The benefits of the people in the household. A record whose person has left stays stored and answers nothing. */
function householdBenefits(plan: Plan): UsBenefit[] {
  const people = new Set(plan.household.people.map((p) => p.id));
  return usPlan(plan).benefits.filter((b) => people.has(b.personId));
}

export function isPenaltyExempt(plan: Plan, accountId: Id): boolean {
  return usPlan(plan).accountRules.some((r) => r.accountId === accountId && r.penaltyExempt === true);
}

/** What one penalty rule says on its own, for a row that shows that rule (issue 192); the account's effective rule is
 *  isPenaltyExempt, which any exempt rule for the account makes true. */
export function ruleIsPenaltyExempt(rule: UsAccountRule): boolean {
  return rule.penaltyExempt === true;
}

export function segmentPath(index: number, field?: string): string {
  return `${US_PATHS.segments}[${index}]${field === undefined ? '' : `.${field}`}`;
}

type Token = string | number;
/** The coverage segment and field a path names, or null when it is not a path into a segment. The path comes as its
 *  parsed tokens, so every spelling of it (`segments[0].tier`, `segments.0.tier`) names the same field. */
export function parseSegmentPath(tokens: readonly Token[]): { index: number; field: string | undefined } | null {
  const [modules, id, coverage, segments, index, field] = tokens;
  if (modules !== 'modules' || id !== US_MODULE_ID || coverage !== 'coverage' || segments !== 'segments' || !/^\d+$/.test(String(index))) return null;
  return { index: Number(index), field: typeof field === 'string' ? field : undefined };
}

/** Where each of these fields lived before version 2 (null stands for a list index), and where it lives now. */
const RETIRED: readonly { at: readonly (string | null)[]; now: string }[] = [
  { at: ['healthcare'], now: US_PATHS.coverage },
  { at: ['household', 'filingStatus'], now: US_PATHS.filingStatus },
  { at: ['household', 'people', null, 'socialInsurance'], now: `${US_PATHS.benefits}[i] { id, personId, piaMonthly, claimAge }` },
  { at: ['accounts', null, 'penaltyExempt'], now: `${US_PATHS.accountRules}[i] { accountId, penaltyExempt }` },
];
const spell = (tokens: readonly Token[]): string => tokens.reduce<string>((out, t) => (typeof t === 'number' ? `${out}[${t}]` : out === '' ? t : `${out}.${t}`), '');

/** A sentence when a change would write one of these fields where it lived before version 2, saying where it lives
 *  now; null otherwise. The path comes as its parsed tokens, so every spelling of it is judged alike, and a proposed
 *  value (a whole person, account, household or plan) is searched for the fields where they would land. The earlier
 *  shape is never read: a card on it is sent back. */
export function retiredFieldProblem(tokens: readonly Token[], value?: unknown): string | null {
  for (const r of RETIRED) {
    if (tokens.length >= r.at.length && r.at.every((t, i) => (t === null ? /^\d+$/.test(String(tokens[i])) : t === tokens[i])))
      return `${spell(tokens.slice(0, r.at.length))}: this field is no longer part of the plan; it lives at ${r.now}`;
  }
  // deeper than the longest of the earlier places, nothing below can be one of them
  if (value === null || typeof value !== 'object' || tokens.length >= Math.max(...RETIRED.map((r) => r.at.length))) return null;
  const entries: [Token, unknown][] = Array.isArray(value) ? value.map((v, i) => [i, v]) : Object.entries(value);
  for (const [key, inner] of entries) {
    if (inner === undefined) continue;
    const found = retiredFieldProblem([...tokens, key], inner);
    if (found) return found;
  }
  return null;
}

/** Fills the lists and the toggle a section can be saved without (a card that wrote one field of a new section), in
 *  place, for the app's repair step. A missing section, version or filing status is left for the schema to refuse. */
export function repairUsSection(plan: Plan): void {
  const us = (plan.modules as Record<string, unknown> | undefined)?.[US_MODULE_ID] as Record<string, unknown> | undefined;
  if (us === null || typeof us !== 'object') return;
  for (const key of ['benefits', 'accountRules']) if (!Array.isArray(us[key])) us[key] = [];
  if (us['coverage'] === null || typeof us['coverage'] !== 'object') us['coverage'] = {};
  const coverage = us['coverage'] as Record<string, unknown>;
  if (!Array.isArray(coverage['segments'])) coverage['segments'] = [];
  if (typeof coverage['assumeEnhancedCreditsExtended'] !== 'boolean') coverage['assumeEnhancedCreditsExtended'] = false;
}

const at = (instancePath: string): string => ROOT + instancePath.replace(/\/(\d+)(?=\/|$)/g, '[$1]').replace(/\//g, '.');

/** What the closed schema finds wrong with a section, each line starting with the path; empty when it is sound. With
 *  the plan, a solo plan's income and account are checked against it too (Decision 99). */
export function usPlanProblems(section: unknown, plan?: Plan): string[] {
  const out: string[] = [];
  if (!usPlanSection(section)) {
    for (const e of usPlanSection.errors ?? []) {
      const where = at(e.instancePath);
      if (e.keyword === 'additionalProperties') out.push(`${where}: unknown field "${String(e.params['additionalProperty'])}"`);
      else if (e.keyword === 'required') out.push(`${where}: missing field "${String(e.params['missingProperty'])}"`);
      else if (e.instancePath === '/version') out.push(`${where}: this version of the module's section is not known (expected ${US_PLAN_VERSION})`);
      else out.push(`${where}: ${e.message ?? e.keyword}`);
    }
    return [...new Set(out)];
  }
  const seen = new Set<string>();
  (section as UsPlan).benefits.forEach((b, i) => {
    if (seen.has(b.personId)) out.push(`${US_PATHS.benefits}[${i}].personId: "${b.personId}" already has a benefit; one per person`);
    seen.add(b.personId);
  });
  out.push(...careCostProblems(section as UsPlan, plan));
  if (plan) out.push(...soloPlanProblems(section as UsPlan, plan));
  return out;
}

/** An ongoing care cost must end no earlier than it starts and carry its own id; with the plan, its person must be
 *  in the household. */
function careCostProblems(us: UsPlan, plan?: Plan): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  const people = plan ? new Set(plan.household.people.map((p) => p.id)) : null;
  (us.coverage.careCosts ?? []).forEach((c, i) => {
    const at = `${US_PATHS.careCosts}[${i}]`;
    if (ids.has(c.id)) out.push(`${at}.id: "${c.id}" is already used by another ongoing care cost`);
    ids.add(c.id);
    if (people && !people.has(c.personId)) out.push(`${at}.personId: "${c.personId}" is not a person in the household`);
    if (c.toYear !== undefined && c.toYear < c.fromYear) out.push(`${at}.toYear: ${c.toYear} is before fromYear ${c.fromYear}`);
  });
  return out;
}

/** A solo plan's income must be a self-employment stream of one person, and its account that person's, tax-deferred
 *  or tax-free. */
function soloPlanProblems(us: UsPlan, plan: Plan): string[] {
  const out: string[] = [];
  const owners = new Set<string>();
  (us.soloPlans ?? []).forEach((s, i) => {
    const at = `${US_PATHS.soloPlans}[${i}]`;
    const income = plan.income.find((x) => x.id === s.incomeId);
    if (!income || income.kind !== 'selfEmployment') {
      out.push(`${at}.incomeId: "${s.incomeId}" is not a self-employment income`);
      return;
    }
    // the limits are per person, so a second plan would give the same person a second set of them
    if (income.ownerId !== undefined && owners.has(income.ownerId)) out.push(`${at}.incomeId: "${income.ownerId}" already has a solo plan; one per person`);
    if (income.ownerId !== undefined) owners.add(income.ownerId);
    const account = plan.accounts.find((a) => a.id === s.accountId);
    if (!account) out.push(`${at}.accountId: "${s.accountId}" is not an account`);
    else if (account.ownerId !== income.ownerId) out.push(`${at}.accountId: "${s.accountId}" is not owned by the owner of "${s.incomeId}"`);
    else if (account.taxTreatment !== 'taxDeferred' && account.taxTreatment !== 'taxFree') out.push(`${at}.accountId: "${s.accountId}" is not a tax-deferred or tax-free account`);
  });
  return out;
}

const copy = (plan: Plan): Plan => structuredClone(plan);

/** The module's descriptor of its plan section and its answers to the kernel's analyses (country.ts). */
export const usCountryPlan: CountryPlan = {
  version: US_PLAN_VERSION,
  paths: [US_PATHS.filingStatus, US_PATHS.benefits, US_PATHS.accountRules, US_PATHS.coverage, US_PATHS.soloPlans],
  packKinds: ['social-insurance', 'taxes', 'healthcare', 'prices'],
  problems: usPlanProblems,
  benefits: (plan) => householdBenefits(plan).map((b) => ({ personId: b.personId, monthlyAtFullAge: b.piaMonthly, claimAge: b.claimAge })),
  withClaimAges(plan, ages) {
    const us = usPlan(plan);
    const benefits = us.benefits.map((b) => (ages.has(b.personId) ? { ...b, claimAge: ages.get(b.personId) as number } : b));
    return { ...plan, modules: { ...plan.modules, [US_MODULE_ID]: { ...us, benefits } } };
  },
  incomeTestedCover: (plan) => usPlan(plan).coverage.segments.some((s) => s.coverage === 'marketplace'),
  sensitivityInputs(plan, scale) {
    const us = usPlan(plan);
    const out: ReturnType<CountryPlan['sensitivityInputs']> = [];
    if (us.coverage.segments.some((s) => s.premiumOverrideMonthly !== undefined)) {
      out.push({
        group: 'coverage',
        input: `${US_PATHS.segments}[*].premiumOverrideMonthly`,
        label: 'healthcare premiums (override)',
        apply: (p, d) => {
          const o = copy(p);
          for (const s of usPlan(o).coverage.segments) if (s.premiumOverrideMonthly !== undefined) s.premiumOverrideMonthly *= scale(d);
          return o;
        },
      });
    }
    if (us.coverage.segments.length > 0 || (us.coverage.careCosts ?? []).length > 0) {
      // Every care figure moves together: each row's typed usual cost, each ongoing cost, and the age default a
      // row with no figure is charged. The default lives in the packs, so that half is a changed copy of the packs.
      out.push({
        group: 'coverage',
        input: CARE_COST_LEVER,
        label: 'healthcare out-of-pocket',
        apply: (p, d) => {
          const o = copy(p);
          const cover = usPlan(o).coverage;
          for (const s of cover.segments) if (s.oopOverrideAnnual !== undefined) s.oopOverrideAnnual *= scale(d);
          for (const c of cover.careCosts ?? []) c.amountAnnual *= scale(d);
          return o;
        },
        applyPacks: (packs, d) =>
          Object.fromEntries(
            Object.entries(packs).map(([id, pack]) => {
              const typical = pack.healthcare?.typicalOop;
              if (!pack.healthcare || !typical) return [id, pack];
              const rows = typical.rows.map((r) => ({ ...r, annualOop: { ...r.annualOop, value: r.annualOop.value * scale(d) } }));
              return [id, { ...pack, healthcare: { ...pack.healthcare, typicalOop: { ...typical, rows } } }];
            }),
          ),
      });
    }
    if (householdBenefits(plan).length > 0) {
      out.push({
        group: 'benefits',
        input: `${US_PATHS.benefits}[*].piaMonthly`,
        label: 'social insurance primary amount',
        apply: (p, d) => {
          const o = copy(p);
          for (const b of usPlan(o).benefits) b.piaMonthly *= scale(d);
          return o;
        },
      });
    }
    return out;
  },
};
