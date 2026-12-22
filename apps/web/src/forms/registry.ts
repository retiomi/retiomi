// The field registry: every Plan field, by hand from packages/engine/src/model.ts (criterion 19); the fields the
// country module owns sit at the paths the module publishes (US_PATHS, Decision 94). The generic Form
// renders any entity from it; test/registry.test.ts walks the example household's leaf paths and fails when a
// model field has no registry entry, and checks every field is editable through propose + commit.

import { z } from 'zod';
import { DEBT_KINDS, ageAtYearEnd, homeAt, pricedByCareDefault, typicalCareCost, usPlan, US_PATHS, type BudgetCategory, type DebtKind, type Plan, type TaxTreatment } from '@planner/engine';
import { createResolver, type Pack } from '@planner/packs';
import { formatMoney } from '../format/money.js';
import { wordLabel } from '../format/plan.js';
import type { TopicId } from '../state/topics.js';

export type FieldKind =
  | 'text'
  | 'money'
  | 'number'
  | 'percent'
  | 'integer'
  | 'boolean'
  | 'select'
  | 'yearMonth'
  | 'location'
  | 'taxJurisdiction'
  | 'accountRef'
  | 'incomeRef'
  | 'maxOrMoney'
  | 'personRef'
  | 'ownerRef'
  | 'itineraryRef'
  | 'decisionRef'
  | 'stringList'
  | 'ratesByCategory'
  | 'perAccountBands'
  | 'numberByKey'
  | 'spendByCategory'
  | 'orderList'
  | 'refList'
  | 'backingList'
  | 'yearList'
  | 'month'
  | 'returnKeyRef'
  | 'readonly';

export interface Option {
  value: string;
  label: string;
}

export interface FieldDef {
  /** Path relative to the entity ("taxable.costBasis"). */
  path: string;
  label: string;
  kind: FieldKind;
  schema: z.ZodTypeAny;
  /** Empty input removes the key. */
  optional?: boolean;
  /** yearMonth only: may be null ("open ended"). */
  nullable?: boolean;
  options?: readonly Option[];
  help?: string;
  /** A valid value, for the parity test. */
  sample: unknown;
  /** Set by the engine, an estimator or a helper, never typed: shown read-only or not at all. */
  hidden?: boolean;
  /** Leaf shapes under this field when it is a record; "*" stands for a record key. */
  leaves?: string[];
  /** Render only when the entity satisfies this (e.g. taxable fields for taxable accounts). */
  showWhen?: (entity: Record<string, unknown>) => boolean;
  /** Shown read-only, never typed, while the entity satisfies this: a value the app works out from other fields
   *  (a mortgage payment from the years left, issue 42). `readOnlyHelp` replaces the help then, saying how to type it. */
  readOnlyWhen?: (entity: Record<string, unknown>) => boolean;
  readOnlyHelp?: string;
  /** For a read-only rendering: the kind whose format to show the value in. */
  display?: FieldKind;
  /** Fields with the same group render under one small heading ("Mortgage", "Planned sale"). */
  group?: string;
  /** Folded under the "More options" disclosure (design 3.20): rarely typed, never shown by default. A group here becomes a sub-heading inside it. */
  advanced?: boolean;
  /** Unit shown after a money or number box: "a month", "a year", "years". */
  unit?: string;
  /** Narrow box: ages, years, small counts. */
  short?: boolean;
  /** A rule that looks at the rest of the entry (a last year before the first year): the message to show, or
   *  undefined when the value is fine. The renderer adds it to the field's own check, so a refused value shows the
   *  field's error and is not saved. */
  entryCheck?: (entity: Record<string, unknown>, value: unknown) => string | undefined;
  /** A sentence added to the help from the plan and the loaded packs (the default the plan uses while the field is
   *  empty). Any dollar figure in it is the engine's. Undefined adds nothing. */
  helpFrom?: (ctx: { plan: Plan; entity: Record<string, unknown>; packs: Record<string, Pack> }) => string | undefined;
  /** Adjacent fields with the same pair key share one row: one logical value such as amount and frequency (design 3.2). */
  pair?: string;
}

export interface NestedDef {
  path: string;
  label: string;
  singular: string;
  fields: FieldDef[];
  create: () => unknown;
}

export interface EntityDef {
  key: string;
  label: string;
  singular: string;
  topic: TopicId;
  /** Path of the list this entity lives in, or null for a singular section with `base`. */
  collection: string | null;
  base?: string;
  fields: FieldDef[];
  nested?: NestedDef[];
  create?: (plan: Plan, id: string) => unknown;
  /** Shown above the list when it is empty. */
  empty?: string;
  /** One sentence under the heading. */
  intro?: string;
}

export const BUDGET_CATEGORIES: readonly BudgetCategory[] = ['housing', 'utilities', 'groceries', 'dining', 'transport', 'healthcare', 'insurance', 'leisure', 'travel', 'education', 'gifts', 'subscriptions', 'familySupport', 'other'];
export const INFLATION_CATEGORIES = ['general', 'housing', 'healthcare', 'food', 'insurance', 'utilities', 'travel', 'education', 'leisure', 'transport'] as const;
export const INFLATION_CATEGORY_OPTIONS: readonly Option[] = INFLATION_CATEGORIES.map((c) => ({ value: c, label: wordLabel(c) }));
export const TAX_TREATMENTS: readonly TaxTreatment[] = ['taxable', 'taxDeferred', 'taxFree', 'cash'];

export const DEBT_KIND_LABELS: Record<DebtKind, string> = {
  creditCard: 'Credit card',
  auto: 'Car loan',
  student: 'Student loan',
  homeEquity: 'Home equity line',
  personal: 'Personal loan',
  medical: 'Medical debt',
  other: 'Other loan',
};

const opts = (values: readonly string[], labels?: Record<string, string>): Option[] => values.map((v) => ({ value: v, label: labels?.[v] ?? wordLabel(v) }));

const ym = z.object({ year: z.number().int().min(1900).max(2200), month: z.number().int().min(1).max(12) }).strict();
const ymOrNull = ym.nullable();
const pct = z.number().min(-100).max(100);
const money = z.number().finite();
const nonNeg = z.number().min(0);
const id = z.string().min(1);

/** The sentence beside an empty "Usual care cost": the engine's default for this row in the year the person is the
 *  age shown (their age now, kept inside the row's ages), before the cover's yearly maximum, which the engine applies
 *  afterwards and the sentence names. It prices as the projection does: the packs with the
 *  plan's own price changes, at the row's place or else the home in force that year. It is shown only where that
 *  default is the rule the engine uses: nothing while the field holds a figure or the engine says the row is
 *  priced by another rule, and on marketplace cover it names the year the
 *  household is priced as on Medicaid, which only a projection can tell. Nothing while the packs are not loaded;
 *  once they are, a default the engine cannot work out is said, with the engine's own message. */
function usualCareDefault({ plan, entity, packs }: { plan: Plan; entity: Record<string, unknown>; packs: Record<string, Pack> }): string | undefined {
  if (!pricedByCareDefault(entity)) return undefined;
  if (Object.keys(packs).length === 0) return undefined;
  const person = plan.household.people.find((p) => p.id === entity['personId']);
  const from = entity['fromAge'];
  const to = entity['toAge'];
  if (!person || typeof from !== 'number' || typeof to !== 'number') return undefined;
  const age = Math.min(to, Math.max(from, ageAtYearEnd(person.birth, new Date().getFullYear())));
  // the year the projection prices that age in, and the home it gives that year (the year's first month)
  const home = homeAt(plan.household, { year: person.birth.year + age, month: 1 }).homeLocationId;
  const loc = typeof entity['locationId'] === 'string' ? entity['locationId'] : home;
  let annual: number;
  try {
    annual = typicalCareCost(createResolver(packs, plan.packOverrides), loc, age).annual;
  } catch (e) {
    return `The default could not be worked out: ${e instanceof Error ? e.message : String(e)}`;
  }
  const medicaid = entity['coverage'] === 'marketplace' ? ', or nothing in a year the household is priced as on Medicaid' : '';
  return `Empty now means ${formatMoney(annual)} a year at age ${age}, in today's dollars, or your cover's yearly maximum when that is lower${medicaid}.`;
}

const year = z.number().int().min(1900).max(2200);

const SAMPLE_YM = { year: 2030, month: 6 };

/** The plan lists a goal link may point into (GoalBacking.entity); 'retirement' points at a person. */
export const BACKING_ENTITIES = ['budget', 'oneTime', 'itineraries', 'transfers', 'income', 'realEstate', 'relocations', 'retirement'] as const;

const segmentFields: FieldDef[] = [
  { path: 'startMonth', label: 'First month', kind: 'month', schema: z.number().int().min(1).max(12), sample: 1 },
  { path: 'endMonth', label: 'Last month', kind: 'month', schema: z.number().int().min(1).max(12), sample: 3, help: 'May run past December, for example November to February.' },
  { path: 'locationId', label: 'Where', kind: 'location', schema: id, sample: 'us/ca/san-jose' },
  { path: 'housing', label: 'Housing there', kind: 'select', schema: z.enum(['own-home', 'rent', 'included', 'itinerary']), options: opts(['own-home', 'rent', 'included', 'itinerary'], { 'own-home': 'Own home', rent: 'Rent', included: 'Included', itinerary: 'Itinerary' }), sample: 'rent' },
  { path: 'rentPerMonth', label: 'Rent', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 2500, unit: 'a month', showWhen: (e) => e['housing'] === 'rent' },
  { path: 'itineraryId', label: 'Itinerary', kind: 'itineraryRef', schema: id.optional(), optional: true, sample: 'it-1', showWhen: (e) => e['housing'] === 'itinerary' },
  { path: 'decisionId', label: 'Settled by a decision', kind: 'decisionRef', schema: id.optional(), optional: true, sample: 'd-1', advanced: true },
];

const newSegment = () => ({ startMonth: 1, endMonth: 3, locationId: 'us/ca/san-jose', housing: 'rent', rentPerMonth: 2_500 });

/** Income given per month: chosen in the form, or written by the assistant as amountPerMonth alone. */
// a planned purchase is real only with its date (issue 112): a dateless one must not hide Purchased
const owned = (e: Record<string, unknown>) => (e['plannedPurchase'] as { when?: unknown } | undefined)?.when === undefined;
const payout = (e: Record<string, unknown>) => e['kind'] === 'pension' || e['kind'] === 'annuity';
const monthly = (e: Record<string, unknown>) =>
  e['kind'] !== 'windfall' && (e['amountBasis'] === 'month' || (e['amountBasis'] === undefined && e['amountPerMonth'] !== undefined));
/** Income that starts at an age rather than a date. */
const byAge = (e: Record<string, unknown>) => e['startBasis'] === 'age' || (e['startBasis'] === undefined && e['fromAge'] !== undefined);

export const REGISTRY: EntityDef[] = [
  {
    key: 'plan',
    label: 'Plan',
    singular: 'plan',
    topic: 'scenarios',
    collection: null,
    base: '',
    fields: [
      { path: 'name', label: 'Scenario name', kind: 'text', schema: z.string().min(1).max(80), sample: 'Household B' },
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 'plan-x', hidden: true },
      { path: 'schemaVersion', label: 'Schema version', kind: 'readonly', schema: z.literal(2), sample: 2, hidden: true },
      { path: 'parentId', label: 'Forked from', kind: 'readonly', schema: id.nullable(), sample: null, hidden: true },
      { path: 'createdOn', label: 'Created on', kind: 'readonly', schema: z.string(), sample: '2026-11-02', hidden: true },
    ],
  },
  {
    key: 'goals',
    label: 'What you want retirement to be',
    singular: 'goal',
    topic: 'household',
    collection: 'goals',
    create: (_plan, newId) => ({ id: newId, statement: '', kind: 'other', priority: 'want', setOn: new Date().toISOString().slice(0, 10), backedBy: [] }),
    intro: 'Your goals in your own words. The plan is the means; these are what it is for.',
    empty: 'No goals yet. For example: stop working at 55, or travel for the first few years.',
    fields: [
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 'g-1', hidden: true },
      { path: 'statement', label: 'Goal', kind: 'text', schema: z.string().min(1).max(200), sample: 'Stop working at 55' },
      { path: 'kind', label: 'About', kind: 'select', schema: z.enum(['stop-working', 'travel', 'home', 'family', 'giving', 'lifestyle', 'other']), options: opts(['stop-working', 'travel', 'home', 'family', 'giving', 'lifestyle', 'other'], { 'stop-working': 'When to stop working', travel: 'Travel', home: 'Where and how we live', family: 'Family', giving: 'Giving and leaving', lifestyle: 'How we spend our time', other: 'Something else' }), sample: 'travel' },
      { path: 'priority', label: 'How much it matters', kind: 'select', schema: z.enum(['must', 'want']), options: opts(['must', 'want'], { must: 'Must have', want: 'Would like' }), sample: 'must' },
      { path: 'backedBy', label: 'Backed by', kind: 'backingList', schema: z.array(z.object({ entity: z.enum(BACKING_ENTITIES), id: id }).strict()), leaves: ['backedBy', 'backedBy[].entity', 'backedBy[].id'], sample: [{ entity: 'budget', id: 'groceries' }], help: 'The plan entries that carry this goal: a budget line, a trip, a one-time cost, a retirement date. Whether a goal needs one is your call.' },
      { path: 'setOn', label: 'Set on', kind: 'text', schema: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), sample: '2026-11-04', advanced: true, help: 'Year, month, day: 2026-11-04.' },
    ],
  },
  {
    key: 'household',
    label: 'Where you live',
    singular: 'household',
    topic: 'household',
    collection: null,
    base: 'household',
    fields: [
      { path: 'homeLocationId', label: 'Home', kind: 'location', schema: id, sample: 'us/ca/san-jose', help: 'Where the household lives now. Prices and taxes come from this place.' },
      { path: 'taxResidence', label: 'Taxed in', kind: 'taxJurisdiction', schema: id, sample: 'us-ca', help: 'A relocation changes this from its year.' },
    ],
  },
  {
    key: 'filing',
    label: 'Tax filing',
    singular: 'tax filing',
    topic: 'household',
    collection: null,
    base: US_PATHS.root,
    fields: [
      { path: 'filingStatus', label: 'Filing status', kind: 'select', schema: z.enum(['single', 'marriedJoint', 'marriedSeparate', 'headOfHousehold']), options: opts(['single', 'marriedJoint', 'marriedSeparate', 'headOfHousehold'], { single: 'Single', marriedJoint: 'Married, filing jointly', marriedSeparate: 'Married, filing separately', headOfHousehold: 'Head of household' }), sample: 'single' },
      { path: 'version', label: 'Version', kind: 'readonly', schema: z.literal(1), sample: 1, hidden: true },
    ],
  },
  {
    key: 'people',
    label: 'People',
    singular: 'person',
    topic: 'household',
    collection: 'household.people',
    create: (plan, newId) => ({ id: newId, label: `Person ${plan.household.people.length + 1}`, birth: { year: 1970, month: 1 }, retirement: { year: 2035, month: 1 }, longevityAge: 95 }),
    empty: 'Nobody yet. Add the people whose retirement this plan is about.',
    fields: [
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 'person-9', hidden: true },
      { path: 'label', label: 'Name or nickname', kind: 'text', schema: z.string().min(1).max(40), sample: 'me', help: 'A nickname is enough. No legal name is needed.' },
      { path: 'birth', label: 'Born', kind: 'yearMonth', schema: ym, sample: { year: 1968, month: 2 } },
      { path: 'retirement', label: 'Retires', kind: 'yearMonth', schema: ym, sample: { year: 2030, month: 6 } },
      { path: 'longevityAge', label: 'Plan to age', kind: 'integer', schema: z.number().int().min(50).max(125), sample: 92, short: true, help: 'The projection runs to this birthday.' },
    ],
  },
  {
    key: 'benefits',
    label: 'Retirement benefits',
    singular: 'retirement benefit',
    topic: 'household',
    collection: US_PATHS.benefits,
    create: (plan, newId) => ({ id: newId, personId: plan.household.people.find((p) => !usPlan(plan).benefits.some((b) => b.personId === p.id))?.id ?? '', piaMonthly: 0, claimAge: 67 }),
    empty: 'No retirement benefit yet. Add one for each person who expects one, from their statement.',
    fields: [
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 'benefit-9', hidden: true },
      { path: 'personId', label: 'Person', kind: 'personRef', schema: id, sample: 'person-1', help: 'One benefit for each person.' },
      { path: 'piaMonthly', label: 'Benefit at full retirement age', kind: 'money', schema: nonNeg, sample: 3000, unit: 'a month', help: "In today's dollars." },
      { path: 'claimAge', label: 'Claim at age', kind: 'number', schema: z.number().min(62).max(70), sample: 67, short: true, help: '62 to 70. Half years are fine.' },
      { path: 'colaCategory', label: 'Benefit grows with', kind: 'select', schema: z.enum(['general', 'housing', 'healthcare', 'food', 'insurance', 'utilities', 'travel', 'education', 'leisure', 'transport']).optional(), optional: true, options: INFLATION_CATEGORY_OPTIONS, sample: 'general', help: 'General inflation unless you say otherwise.' },
    ],
  },
  {
    key: 'soloPlans',
    label: 'Solo 401(k)',
    singular: 'Solo 401(k)',
    topic: 'accounts',
    collection: US_PATHS.soloPlans,
    create: (plan, newId) => {
      const income = plan.income.find((s) => s.kind === 'selfEmployment');
      const account = plan.accounts.find((a) => a.ownerId === income?.ownerId && a.taxTreatment === 'taxDeferred');
      return { id: newId, incomeId: income?.id ?? '', accountId: account?.id ?? '', deferral: 'max', employer: 'max' };
    },
    intro: 'A Solo 401(k) on business profit. The planner works out each year\'s amounts from that year\'s profit and the owner\'s age.',
    empty: 'No Solo 401(k). Add one for a person with self-employment income.',
    fields: [
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 'solo-9', hidden: true },
      { path: 'incomeId', label: 'Paid from', kind: 'incomeRef', schema: id, sample: 'business', help: 'A self-employment income.' },
      { path: 'accountId', label: 'Paid into', kind: 'accountRef', schema: id, sample: 'ira-1', help: "The owner's tax-deferred account for pre-tax, or tax-free account for Roth." },
      { path: 'deferral', label: 'Employee deferral', kind: 'maxOrMoney', schema: z.union([z.literal('max'), nonNeg]), sample: 'max', unit: 'a year', help: "Type max for the most the law allows at the owner's age, or a yearly amount in today's dollars." },
      { path: 'employer', label: 'Employer contribution', kind: 'select', schema: z.enum(['max', 'none']), options: opts(['max', 'none'], { max: 'The most the profit allows', none: 'None' }), sample: 'none' },
    ],
  },
  {
    key: 'relocations',
    label: 'Moves',
    singular: 'move',
    topic: 'household',
    collection: 'household.relocations',
    create: (plan, newId) => ({ id: newId, when: { year: 2030, month: 1 }, homeLocationId: plan.household.homeLocationId, taxResidence: plan.household.taxResidence }),
    empty: 'No moves planned. A move changes your home and where you pay tax from a date, for good. For years away that end with a return home, use a yearly pattern under where you live instead.',
    fields: [
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 'rel-9', hidden: true },
      { path: 'when', label: 'When', kind: 'yearMonth', schema: ym, sample: SAMPLE_YM },
      { path: 'homeLocationId', label: 'New home', kind: 'location', schema: id, sample: 'us/ca/san-jose' },
      { path: 'taxResidence', label: 'Taxed in from then', kind: 'taxJurisdiction', schema: id, sample: 'us-ca' },
      { path: 'label', label: 'Name', kind: 'text', schema: z.string().max(80).optional(), optional: true, sample: 'Move' },
    ],
  },
  {
    key: 'accounts',
    label: 'Accounts',
    singular: 'account',
    topic: 'accounts',
    collection: 'accounts',
    create: (plan, newId) => ({ id: newId, label: `Account ${plan.accounts.length + 1}`, ownerId: 'joint', taxTreatment: 'taxable', balance: 0, returnKey: 'equity', taxable: { costBasis: 0, turnoverPct: 0, dividendYieldPct: 0, qualifiedSharePct: 0 }, contributions: [] }),
    empty: 'No accounts yet. Add savings, brokerage, retirement and cash accounts.',
    fields: [
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 'acct-9', hidden: true },
      { path: 'label', label: 'Name', kind: 'text', schema: z.string().min(1).max(60), sample: 'brokerage 2' },
      { path: 'ownerId', label: 'Owner', kind: 'ownerRef', schema: id, sample: 'joint' },
      { path: 'taxTreatment', label: 'Tax treatment', kind: 'select', schema: z.enum(['taxable', 'taxDeferred', 'taxFree', 'cash']), options: opts(TAX_TREATMENTS, { taxable: 'Taxable', taxDeferred: 'Tax deferred', taxFree: 'Tax free', cash: 'Cash' }), sample: 'taxFree' },
      { path: 'balance', label: 'Balance', kind: 'money', schema: money, sample: 123_456 },
      { path: 'returnKey', label: 'Grows like', kind: 'returnKeyRef', schema: z.string().min(1).optional(), optional: true, sample: 'equity', advanced: true, help: 'The row of the return table on the Assumptions page this account follows.' },
      { path: 'taxable.costBasis', label: 'Cost basis', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 100_000, group: 'Taxable account details', advanced: true, showWhen: (e) => e['taxTreatment'] === 'taxable', help: 'What was paid for what is in the account.' },
      { path: 'taxable.turnoverPct', label: 'Sold each year', kind: 'percent', schema: z.number().min(0).max(100).optional(), optional: true, sample: 5, group: 'Taxable account details', advanced: true, showWhen: (e) => e['taxTreatment'] === 'taxable' },
      { path: 'taxable.dividendYieldPct', label: 'Dividend yield', kind: 'percent', schema: z.number().min(0).max(100).optional(), optional: true, sample: 2, group: 'Taxable account details', advanced: true, showWhen: (e) => e['taxTreatment'] === 'taxable' },
      { path: 'taxable.qualifiedSharePct', label: 'Dividends taxed as gains', kind: 'percent', schema: z.number().min(0).max(100).optional(), optional: true, sample: 80, group: 'Taxable account details', advanced: true, showWhen: (e) => e['taxTreatment'] === 'taxable' },
      { path: 'taxable.taxExemptSharePct', label: 'Tax-exempt interest share', kind: 'percent', schema: z.number().min(0).max(100).optional(), optional: true, sample: 40, group: 'Taxable account details', advanced: true, showWhen: (e) => e['taxTreatment'] === 'taxable', help: 'The share of what the account pays out that is interest free of federal income tax, such as from municipal bonds. It still counts toward the income that health premium credits and Medicare surcharges are tested on. State tax is not charged on it either, which understates state tax for bonds of other states.' },
      { path: 'withdrawalRank', label: 'Draw-down order', kind: 'integer', schema: z.number().int().min(0).optional(), optional: true, sample: 1, short: true, advanced: true, help: 'Lower draws first among accounts with the same tax treatment.' },
    ],
    nested: [
      {
        path: 'contributions',
        label: 'Contributions',
        singular: 'contribution',
        create: () => ({ from: { year: 2026, month: 1 }, to: null, amountPerYear: 10_000, inflates: true }),
        fields: [
          { path: 'from', label: 'From', kind: 'yearMonth', schema: ym, sample: { year: 2026, month: 1 } },
          { path: 'to', label: 'To', kind: 'yearMonth', schema: ymOrNull, nullable: true, sample: null },
          { path: 'amountPerYear', label: 'Amount', kind: 'money', schema: nonNeg, sample: 20_000, unit: 'a year' },
          { path: 'employerMatchPerYear', label: 'Employer match', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 5_000, unit: 'a year' },
          { path: 'inflates', label: 'Grows with inflation', kind: 'boolean', schema: z.boolean(), sample: true },
        ],
      },
    ],
  },
  {
    key: 'accountRules',
    label: 'Early withdrawal penalty',
    singular: 'penalty rule',
    topic: 'accounts',
    collection: US_PATHS.accountRules,
    create: (plan) => ({ accountId: plan.accounts.find((a) => a.taxTreatment === 'taxDeferred')?.id ?? '', penaltyExempt: true }),
    intro: 'An account whose early withdrawals carry no penalty. Rarely needed.',
    empty: 'None. Early withdrawals from tax-deferred accounts carry the penalty.',
    fields: [
      { path: 'accountId', label: 'Account', kind: 'accountRef', schema: id, sample: 'ira-1' },
      { path: 'penaltyExempt', label: 'No early withdrawal penalty', kind: 'boolean', schema: z.boolean(), sample: true },
    ],
  },
  {
    key: 'realEstate',
    label: 'Property',
    singular: 'property',
    topic: 'home',
    collection: 'realEstate',
    create: (plan, newId) => ({ id: newId, label: plan.realEstate.length === 0 ? 'Home' : `Property ${plan.realEstate.length + 1}`, locationId: plan.household.homeLocationId, value: 0, purchasePrice: 0, isPrimaryHome: plan.realEstate.length === 0 }),
    empty: 'No property yet. Add the home and anything else the household owns.',
    fields: [
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 're-9', hidden: true },
      { path: 'label', label: 'Name', kind: 'text', schema: z.string().min(1).max(60), sample: 'condo' },
      { path: 'locationId', label: 'Where', kind: 'location', schema: id, sample: 'us/ca/san-jose' },
      { path: 'value', label: 'Value today', kind: 'money', schema: nonNeg, sample: 800_000, help: 'For a home you will buy, what it would cost today; its price grows with home prices to the month you buy.' },
      { path: 'purchasePrice', label: 'Purchase price', kind: 'money', schema: nonNeg, sample: 500_000, showWhen: owned },
      { path: 'purchaseDate', label: 'Purchased', kind: 'yearMonth', schema: ym.optional(), optional: true, sample: { year: 2015, month: 3 }, showWhen: owned },
      { path: 'isPrimaryHome', label: 'Primary home', kind: 'boolean', schema: z.boolean(), sample: false },
      { path: 'mortgage.balance', label: 'Balance owed', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 300_000, group: 'Mortgage', showWhen: owned },
      { path: 'mortgage.ratePct', label: 'Interest rate', kind: 'percent', schema: z.number().min(0).max(30).optional(), optional: true, sample: 3.5, group: 'Mortgage', showWhen: owned },
      { path: 'mortgage.paymentMonthly', label: 'Payment', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 2_000, unit: 'a month', group: 'Mortgage', help: 'Principal and interest only.', showWhen: owned, readOnlyWhen: (e) => typeof (e['mortgage'] as Record<string, unknown> | undefined)?.['termYearsLeft'] === 'number', readOnlyHelp: 'Worked out from the balance, rate and years left. Clear Years left to type the payment instead.' },
      { path: 'mortgage.termYearsLeft', label: 'Years left', kind: 'number', schema: z.number().min(0).max(50).optional(), optional: true, sample: 22, unit: 'years', group: 'Mortgage', help: 'Instead of the payment: the payment is then worked out from the balance and rate.', showWhen: owned },
      { path: 'mortgage.extraMonthly', label: 'Extra toward the balance', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 300, unit: 'a month', group: 'Mortgage', help: 'Paid on top of the payment every month; it ends the mortgage sooner.', showWhen: owned },
      { path: 'mortgage.endDate', label: 'Paid off', kind: 'yearMonth', schema: ym.optional(), optional: true, sample: { year: 2040, month: 12 }, group: 'Mortgage', showWhen: owned },
      { path: 'propertyTaxAnnual', label: 'Property tax', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 9_000, unit: 'a year', group: 'Running costs', advanced: true, help: 'Leave empty to use the local rule.' },
      { path: 'insuranceAnnual', label: 'Insurance', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 2_000, unit: 'a year', group: 'Running costs', advanced: true },
      { path: 'maintenancePctOfValue', label: 'Upkeep, share of value', kind: 'percent', schema: z.number().min(0).max(20).optional(), optional: true, sample: 1, group: 'Running costs', advanced: true, help: 'Each year.' },
      { path: 'rentalIncomeAnnual', label: 'Rental income', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 24_000, unit: 'a year', group: 'Running costs', advanced: true },
      { path: 'appreciationCategory', label: 'Value grows with', kind: 'select', schema: z.enum(['general', 'housing', 'healthcare', 'food', 'insurance', 'utilities', 'travel', 'education', 'leisure', 'transport']).optional(), optional: true, options: INFLATION_CATEGORY_OPTIONS, sample: 'housing', advanced: true, help: 'Housing inflation unless you say otherwise.' },
      { path: 'plannedPurchase.when', label: 'Buy in', kind: 'yearMonth', schema: ym.optional(), optional: true, sample: { year: 2030, month: 6 }, group: 'Planned purchase', advanced: true, help: 'For a home not yet yours: until this month it has no value in the plan and no costs.' },
      { path: 'plannedPurchase.fromAccountId', label: 'Paid from', kind: 'accountRef', schema: id.optional(), optional: true, sample: 'brokerage', group: 'Planned purchase', advanced: true, help: 'The price less any loan comes from this account.' },
      { path: 'plannedPurchase.closingCostPct', label: 'Buying costs', kind: 'percent', schema: z.number().min(0).max(10).optional(), optional: true, sample: 2, group: 'Planned purchase', advanced: true, help: 'A share of the price, spent the month you buy.' },
      { path: 'plannedPurchase.loan.sharePct', label: 'Loan, share of the price', kind: 'percent', schema: z.number().min(0).max(100).optional(), optional: true, sample: 60, group: 'Planned purchase', advanced: true },
      { path: 'plannedPurchase.loan.ratePct', label: 'Loan rate', kind: 'percent', schema: z.number().min(0).max(30).optional(), optional: true, sample: 6, group: 'Planned purchase', advanced: true },
      { path: 'plannedPurchase.loan.termYears', label: 'Loan term', kind: 'integer', schema: z.number().int().min(1).max(40).optional(), optional: true, sample: 30, unit: 'years', short: true, group: 'Planned purchase', advanced: true },
      { path: 'plannedSale.when', label: 'Sale date', kind: 'yearMonth', schema: ym.optional(), optional: true, sample: { year: 2035, month: 6 }, group: 'Planned sale' },
      { path: 'plannedSale.proceedsToAccountId', label: 'Proceeds go to', kind: 'accountRef', schema: id.optional(), optional: true, sample: 'brokerage', group: 'Planned sale' },
      { path: 'plannedSale.sellingCostPct', label: 'Selling cost', kind: 'percent', schema: z.number().min(0).max(20).optional(), optional: true, sample: 6, group: 'Planned sale' },
      { path: 'plannedSale.gainExclusionOverride', label: 'Gain exclusion', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 500_000, group: 'Planned sale', advanced: true, help: 'Leave empty to use the tax rule for a primary home.' },
    ],
  },
  {
    key: 'debts',
    label: 'Debts',
    singular: 'debt',
    topic: 'debts',
    collection: 'debts',
    create: (plan, newId) => ({ id: newId, label: `Debt ${(plan.debts ?? []).length + 1}`, kind: 'creditCard', balance: 0, ratePct: 0, paymentMonthly: 0 }),
    empty: 'No debts. Mortgages are kept with their property.',
    fields: [
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 'debt-9', hidden: true },
      { path: 'label', label: 'Name', kind: 'text', schema: z.string().min(1).max(60), sample: 'Visa card' },
      { path: 'kind', label: 'Kind', kind: 'select', schema: z.enum(DEBT_KINDS), options: opts(DEBT_KINDS, DEBT_KIND_LABELS), sample: 'auto' },
      { path: 'balance', label: 'Owed today', kind: 'money', schema: nonNeg, sample: 12_000 },
      { path: 'ratePct', label: 'Interest rate', kind: 'percent', schema: z.number().min(0).max(60), sample: 19.9, help: 'The yearly rate (APR).' },
      { path: 'paymentMonthly', label: 'Payment', kind: 'money', schema: nonNeg, sample: 350, unit: 'a month' },
      { path: 'extraMonthly', label: 'Extra toward the balance', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 100, unit: 'a month', help: 'Paid on top of the payment every month; it ends the debt sooner.' },
      { path: 'lumpSum.amount', label: 'Amount', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 5_000, group: 'One payment toward it', help: 'Paid from cash in the month below, never more than is owed then.' },
      { path: 'lumpSum.when', label: 'When', kind: 'yearMonth', schema: ym.optional(), optional: true, sample: { year: 2027, month: 1 }, group: 'One payment toward it' },
    ],
  },
  {
    key: 'income',
    label: 'Income',
    singular: 'income',
    topic: 'income',
    collection: 'income',
    create: (plan, newId) => ({ id: newId, label: `Income ${plan.income.length + 1}`, ownerId: plan.household.people[0]?.id ?? 'joint', kind: 'work', amountPerYear: 0, from: { year: 2026, month: 1 }, to: null, colaCategory: 'general', taxable: true }),
    empty: 'No income yet. Add salaries, pensions, rent and anything else that comes in.',
    fields: [
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 'inc-9', hidden: true },
      { path: 'label', label: 'Name', kind: 'text', schema: z.string().min(1).max(60), sample: 'consulting' },
      { path: 'ownerId', label: 'Whose', kind: 'ownerRef', schema: id, sample: 'person-1' },
      { path: 'kind', label: 'Kind', kind: 'select', schema: z.enum(['work', 'selfEmployment', 'pension', 'annuity', 'passive', 'windfall', 'rental', 'other']), options: opts(['work', 'selfEmployment', 'pension', 'annuity', 'passive', 'windfall', 'rental', 'other'], { work: 'Work', selfEmployment: 'Self-employment', passive: 'Passive income', windfall: 'One-time windfall', rental: 'Rent received' }), sample: 'pension' },
      { path: 'amountPerYear', label: 'Amount', kind: 'money', schema: nonNeg, sample: 50_000, unit: 'a year', pair: 'amount', help: 'A windfall is the whole amount, paid on the start date.', showWhen: (e) => !monthly(e) },
      { path: 'amountPerMonth', label: 'Amount', kind: 'money', schema: nonNeg.optional(), sample: 300, unit: 'a month', pair: 'amount', showWhen: monthly },
      { path: 'amountBasis', label: 'Given', kind: 'select', schema: z.enum(['year', 'month']).optional(), options: [{ value: 'year', label: 'Per year' }, { value: 'month', label: 'Per month' }], sample: 'month', pair: 'amount', showWhen: (e) => e['kind'] !== 'windfall' },
      { path: 'startBasis', label: 'Starts at', kind: 'select', schema: z.enum(['date', 'age']).optional(), options: [{ value: 'date', label: 'A date' }, { value: 'age', label: 'An age' }], sample: 'age', pair: 'start' },
      { path: 'from', label: 'From', kind: 'yearMonth', schema: ym, sample: { year: 2030, month: 1 }, pair: 'start', showWhen: (e) => !byAge(e) },
      { path: 'fromAge', label: 'Age (59.5 is 59 and a half)', kind: 'number', schema: z.number().min(0).max(120).optional(), sample: 59.5, unit: 'years', pair: 'start', showWhen: byAge },
      { path: 'to', label: 'To', kind: 'yearMonth', schema: ymOrNull, nullable: true, sample: { year: 2035, month: 12 } },
      { path: 'colaCategory', label: 'Grows with', kind: 'select', schema: z.enum(['none', 'general', 'housing', 'healthcare', 'food', 'insurance', 'utilities', 'travel', 'education', 'leisure', 'transport']), options: [{ value: 'none', label: 'Does not grow' }, ...INFLATION_CATEGORY_OPTIONS], sample: 'none' },
      { path: 'taxable', label: 'Taxable income', kind: 'boolean', schema: z.boolean(), sample: false },
      { path: 'survivorPct', label: 'Continues to a survivor', kind: 'percent', schema: z.number().min(0).max(100).optional(), optional: true, sample: 50, advanced: true, help: 'Pensions and annuities: the share paid after the owner dies.' },
      { path: 'colaFixedPct', label: 'Rises each year by', kind: 'percent', schema: z.number().min(0).max(10).optional(), optional: true, sample: 2, group: 'Pension details', showWhen: payout, help: 'A set yearly rise, from the January after it starts. The amount above is the first year\'s. Replaces "Grows with".' },
      { path: 'taxablePct', label: 'Taxable share', kind: 'percent', schema: z.number().min(0).max(100).optional(), optional: true, sample: 85, group: 'Pension details', showWhen: (e) => payout(e) && e['taxable'] === true, help: 'When part of each payment returns money paid in after tax, the share that is taxed. Empty means all of it.' },
      { path: 'lumpSumOffer', label: 'Lump sum offered instead', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 650_000, group: 'Pension details', showWhen: (e) => e['kind'] === 'pension', help: 'If the plan offers a lump sum in place of the income, its amount at the start date. Ways to improve the plan prices this offer.' },
      { path: 'toAccountId', label: 'Unspent income goes to', kind: 'accountRef', schema: id.optional(), optional: true, sample: 'cash', advanced: true },
    ],
  },
  {
    key: 'budget',
    label: 'Regular spending',
    singular: 'spending line',
    topic: 'expenses',
    collection: 'budget',
    create: (_plan, newId) => ({ id: newId, category: 'other', label: 'New line', amount: 0, frequency: 'monthly', essential: false, deductible: false, start: null, end: null, scope: 'everywhere' }),
    empty: 'No spending yet. Add the regular costs of living: housing, food, transport, insurance and the rest.',
    fields: [
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 'bl-9', hidden: true },
      { path: 'label', label: 'Name', kind: 'text', schema: z.string().min(1).max(60), sample: 'restaurants' },
      { path: 'category', label: 'Category', kind: 'select', schema: z.enum(BUDGET_CATEGORIES as [BudgetCategory, ...BudgetCategory[]]), options: opts(BUDGET_CATEGORIES), sample: 'dining' },
      { path: 'amount', label: 'Amount', kind: 'money', schema: nonNeg, sample: 500, help: "In today's dollars, at home prices.", pair: 'amount' },
      { path: 'frequency', label: 'How often', kind: 'select', schema: z.enum(['monthly', 'yearly']), options: opts(['monthly', 'yearly'], { monthly: 'Every month', yearly: 'Every year' }), sample: 'yearly', pair: 'amount' },
      { path: 'scope', label: 'When away from home', kind: 'select', schema: z.enum(['home', 'follows-me', 'everywhere']), options: opts(['home', 'follows-me', 'everywhere'], { home: 'Keeps running at home', 'follows-me': 'Follows you (local prices)', everywhere: 'Same everywhere' }), sample: 'home' },
      { path: 'essential', label: 'Essential', kind: 'boolean', schema: z.boolean(), sample: true, help: 'Never offered as a cut.' },
      { path: 'deductible', label: 'Tax deductible', kind: 'boolean', schema: z.boolean(), sample: false, advanced: true },
      { path: 'start', label: 'Starts', kind: 'yearMonth', schema: ymOrNull, nullable: true, sample: { year: 2030, month: 1 }, group: 'Only for part of the plan', advanced: true },
      { path: 'end', label: 'Ends', kind: 'yearMonth', schema: ymOrNull, nullable: true, sample: null, group: 'Only for part of the plan', advanced: true },
      { path: 'decisionId', label: 'Settled by a decision', kind: 'decisionRef', schema: id.optional(), optional: true, sample: 'd-1', advanced: true },
    ],
  },
  {
    key: 'oneTime',
    label: 'One-time costs',
    singular: 'one-time cost',
    topic: 'expenses',
    collection: 'oneTime',
    create: (_plan, newId) => ({ id: newId, label: 'One-time cost', amount: 0, when: { year: 2030, month: 6 }, category: 'other' }),
    empty: 'Nothing yet. A new roof, a wedding, a car: costs that happen once.',
    fields: [
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 'ot-9', hidden: true },
      { path: 'label', label: 'Name', kind: 'text', schema: z.string().min(1).max(60), sample: 'new roof' },
      { path: 'amount', label: 'Amount', kind: 'money', schema: nonNeg, sample: 30_000 },
      { path: 'when', label: 'When', kind: 'yearMonth', schema: ym, sample: SAMPLE_YM },
      { path: 'category', label: 'Category', kind: 'select', schema: z.enum(BUDGET_CATEGORIES as [BudgetCategory, ...BudgetCategory[]]), options: opts(BUDGET_CATEGORIES), sample: 'housing' },
      { path: 'fromAccountId', label: 'Paid from', kind: 'accountRef', schema: id.optional(), optional: true, sample: 'cash', advanced: true },
      { path: 'deductible', label: 'Tax deductible', kind: 'boolean', schema: z.boolean().optional(), optional: true, sample: false, advanced: true },
    ],
  },
  {
    key: 'transfers',
    label: 'Transfers and conversions',
    singular: 'transfer',
    topic: 'money-flows',
    collection: 'transfers',
    create: (plan, newId) => ({ id: newId, kind: 'conversion', fromAccountId: plan.accounts.find((a) => a.taxTreatment === 'taxDeferred')?.id ?? '', toAccountId: plan.accounts.find((a) => a.taxTreatment === 'taxFree')?.id ?? '', amount: 0, when: { year: 2030, month: 12 } }),
    empty: 'No transfers yet. A conversion moves money from a tax deferred account to a tax free one and pays the tax now.',
    fields: [
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 'tr-9', hidden: true },
      { path: 'kind', label: 'Kind', kind: 'select', schema: z.enum(['conversion', 'transfer']), options: opts(['conversion', 'transfer'], { conversion: 'Conversion, tax deferred to tax free', transfer: 'Transfer' }), sample: 'transfer' },
      { path: 'fromAccountId', label: 'From', kind: 'accountRef', schema: id, sample: 'ira-1' },
      { path: 'toAccountId', label: 'To', kind: 'accountRef', schema: id, sample: 'roth-1' },
      { path: 'amount', label: 'Amount', kind: 'money', schema: nonNeg, sample: 50_000 },
      { path: 'when', label: 'When', kind: 'yearMonth', schema: ym, sample: SAMPLE_YM },
      { path: 'taxFromAccountId', label: 'Tax paid from', kind: 'accountRef', schema: id.optional(), optional: true, sample: 'brokerage' },
      { path: 'label', label: 'Name', kind: 'text', schema: z.string().max(80).optional(), optional: true, sample: 'ladder', advanced: true },
      { path: 'generatedBy.helper', label: 'Generated by', kind: 'readonly', schema: z.literal('fill-to-bracket').optional(), optional: true, hidden: true, sample: 'fill-to-bracket' },
      { path: 'generatedBy.bracketTopPct', label: 'Bracket top', kind: 'readonly', schema: pct.optional(), optional: true, hidden: true, sample: 24 },
      { path: 'generatedBy.limit', label: 'Held under', kind: 'readonly', schema: z.enum(['medicare', 'marketplace']).optional(), optional: true, hidden: true, sample: 'medicare' },
    ],
  },
  {
    key: 'patterns',
    label: 'Yearly patterns',
    singular: 'pattern',
    topic: 'live-travel',
    collection: 'calendar.patterns',
    create: (_plan, newId) => ({ id: newId, fromYear: 2030, toYear: null, segments: [] }),
    empty: 'None yet. A pattern says where you spend each year without changing where you pay tax: winters away, or every month abroad from one year to another and then back. Trips go under travel.',
    fields: [
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 'pat-9', hidden: true },
      { path: 'fromYear', label: 'First year', kind: 'integer', schema: z.number().int().min(1900).max(2200), sample: 2031, short: true, pair: 'years' },
      { path: 'toYear', label: 'Last year', kind: 'integer', schema: z.number().int().min(1900).max(2200).nullable(), nullable: true, sample: 2040, short: true, help: 'Leave empty to keep repeating.', pair: 'years' },
    ],
    nested: [{ path: 'segments', label: 'Where the year is spent', singular: 'stay', create: newSegment, fields: segmentFields }],
  },
  {
    key: 'overrides',
    label: 'One-off years',
    singular: 'year',
    topic: 'live-travel',
    collection: 'calendar.overrides',
    create: () => ({ year: 2033, segments: [] }),
    empty: 'None yet. An override replaces the pattern for one particular year.',
    fields: [{ path: 'year', label: 'Year', kind: 'integer', schema: z.number().int().min(1900).max(2200), sample: 2033, short: true }],
    nested: [{ path: 'segments', label: 'Where the year is spent', singular: 'stay', create: newSegment, fields: segmentFields }],
  },
  {
    key: 'itineraries',
    label: 'Trips',
    singular: 'trip',
    topic: 'live-travel',
    collection: 'itineraries',
    create: (plan, newId) => ({ id: newId, label: `Trip ${plan.itineraries.length + 1}`, legs: [], recurrence: 'once', firstYear: 2030, lastYear: null }),
    empty: 'No trips yet. An itinerary is a trip with one or more legs, priced where it goes.',
    fields: [
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 'it-9', hidden: true },
      { path: 'label', label: 'Name', kind: 'text', schema: z.string().min(1).max(60), sample: 'cruise' },
      { path: 'recurrence', label: 'Repeats', kind: 'select', schema: z.enum(['once', 'annual', 'everyNYears']), options: opts(['once', 'annual', 'everyNYears'], { once: 'Once', annual: 'Every year', everyNYears: 'Every N years' }), sample: 'annual' },
      { path: 'everyN', label: 'Every how many years', kind: 'integer', schema: z.number().int().min(2).optional(), optional: true, sample: 3, short: true, showWhen: (e) => e['recurrence'] === 'everyNYears' },
      { path: 'firstYear', label: 'First year', kind: 'integer', schema: z.number().int().min(1900).max(2200), sample: 2031, short: true, pair: 'years' },
      { path: 'lastYear', label: 'Last year', kind: 'integer', schema: z.number().int().min(1900).max(2200).nullable(), nullable: true, sample: null, short: true, help: 'Leave empty for no end.', pair: 'years' },
      { path: 'style', label: 'Style', kind: 'select', schema: z.enum(['hostel', 'mid-range', 'premium']).optional(), optional: true, options: opts(['hostel', 'mid-range', 'premium'], { hostel: 'Budget', 'mid-range': 'Mid range', premium: 'Premium' }), sample: 'mid-range' },
      { path: 'decisionId', label: 'Settled by a decision', kind: 'decisionRef', schema: id.optional(), optional: true, sample: 'd-1', advanced: true },
    ],
    nested: [
      {
        path: 'legs',
        label: 'Legs',
        singular: 'leg',
        create: () => ({ locationId: 'us/ca/sf-bay-area', nights: 7, lodgingPerNight: 150, dailySpend: {}, transportToNext: 0 }),
        fields: [
          { path: 'locationId', label: 'Where', kind: 'location', schema: id, sample: 'us/ca/sf-bay-area' },
          { path: 'nights', label: 'Nights', kind: 'integer', schema: z.number().int().min(0), sample: 14, short: true },
          { path: 'lodgingPerNight', label: 'Lodging', kind: 'money', schema: nonNeg, sample: 180, unit: 'a night' },
          { path: 'transportToNext', label: 'Travel to the next leg', kind: 'money', schema: nonNeg, sample: 400 },
          { path: 'dailySpend', label: 'Spending each day', kind: 'spendByCategory', schema: z.record(z.string(), nonNeg), leaves: ['dailySpend.*'], sample: { dining: 60, leisure: 30 }, group: 'Spending each day, by category' },
          { path: 'notes', label: 'Notes', kind: 'text', schema: z.string().max(200).optional(), optional: true, sample: 'train' },
        ],
      },
    ],
  },
  {
    key: 'healthSegments',
    label: 'Coverage',
    singular: 'coverage',
    topic: 'healthcare',
    collection: US_PATHS.segments,
    create: (plan) => {
      // A new period starts at the person's age this year, not at 0.
      const p = plan.household.people[0];
      const fromAge = p ? Math.max(0, Math.min(64, new Date().getFullYear() - p.birth.year)) : 0;
      return { personId: p?.id ?? '', fromAge, toAge: 64, coverage: 'marketplace', tier: 'silver' };
    },
    empty: 'No coverage yet. Add one row per person and age range: who is covered, from what age to what age, and how.',
    fields: [
      { path: 'personId', label: 'Person', kind: 'personRef', schema: id, sample: 'person-1' },
      { path: 'fromAge', label: 'From age', kind: 'integer', schema: z.number().int().min(0).max(130), sample: 60, short: true, pair: 'ages' },
      { path: 'toAge', label: 'To age', kind: 'integer', schema: z.number().int().min(0).max(130), sample: 64, short: true, help: '130 means for life.', pair: 'ages' },
      { path: 'coverage', label: 'Coverage', kind: 'select', schema: z.enum(['employer', 'marketplace', 'medicare', 'medicare-advantage', 'national-health', 'private-intl', 'none']), options: opts(['employer', 'marketplace', 'medicare', 'medicare-advantage', 'national-health', 'private-intl', 'none'], { employer: 'Employer plan', marketplace: 'Marketplace plan', medicare: 'Medicare with a supplement', 'medicare-advantage': 'Medicare Advantage', 'national-health': 'National health system', 'private-intl': 'Private international', none: 'None' }), sample: 'employer' },
      { path: 'tier', label: 'Plan tier', kind: 'select', schema: z.enum(['bronze', 'silver', 'gold', 'platinum', 'catastrophic']).optional(), optional: true, options: opts(['bronze', 'silver', 'gold', 'platinum', 'catastrophic']), sample: 'gold', showWhen: (e) => e['coverage'] === 'marketplace' },
      { path: 'medigapLetter', label: 'Supplemental plan', kind: 'select', schema: z.enum(['A', 'B', 'D', 'G', 'HDG', 'K', 'L', 'M', 'N']).optional(), optional: true, options: opts(['A', 'B', 'D', 'G', 'HDG', 'K', 'L', 'M', 'N'], { A: 'Plan A', B: 'Plan B', D: 'Plan D', G: 'Plan G', HDG: 'High deductible Plan G', K: 'Plan K', L: 'Plan L', M: 'Plan M', N: 'Plan N' }), sample: 'N', showWhen: (e) => e['coverage'] === 'medicare' },
      { path: 'oopOverrideAnnual', label: 'Usual care cost', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 2_000, unit: 'a year', help: 'What you pay yourself in an ordinary year: deductibles, copays, prescriptions. Leave out anything entered under Ongoing care costs. Leave it empty to use the national average for the age.', helpFrom: usualCareDefault },
      { path: 'employerPremiumMonthly', label: 'Your share of the premium', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 400, unit: 'a month', showWhen: (e) => e['coverage'] === 'employer' },
      { path: 'employerOopMaxAnnual', label: "Plan's out-of-pocket maximum", kind: 'money', schema: nonNeg.optional(), optional: true, sample: 6_000, unit: 'a year', showWhen: (e) => e['coverage'] === 'employer' },
      { path: 'locationId', label: 'Priced where', kind: 'location', schema: id.optional(), optional: true, sample: 'us/ca/san-jose', advanced: true, help: 'Leave empty to use the home location.' },
      { path: 'planId', label: 'Plan code', kind: 'text', schema: z.string().optional(), optional: true, sample: 'plan-x', advanced: true },
      { path: 'premiumOverrideMonthly', label: 'Premium, if you know it', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 900, unit: 'a month', group: 'Your own figures', advanced: true, help: 'Leave empty to estimate from the location data.' },
      { path: 'medigapPremiumOverrideMonthly', label: 'Supplemental premium', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 200, unit: 'a month', group: 'Your own figures', advanced: true },
      { path: 'decisionId', label: 'Settled by a decision', kind: 'decisionRef', schema: id.optional(), optional: true, sample: 'd-1', advanced: true },
      { path: 'basis', label: 'Estimate basis', kind: 'readonly', schema: z.unknown().optional(), optional: true, hidden: true, leaves: ['basis.estimator', 'basis.answers.*', 'basis.rows[].packId', 'basis.rows[].path', 'basis.rows[].asOf', 'basis.confidence', 'basis.low', 'basis.expected', 'basis.high', 'basis.rows'], sample: { estimator: 'healthcare', answers: {}, rows: [], confidence: 'low' } },
    ],
  },
  {
    key: 'careCosts',
    label: 'Ongoing care costs',
    singular: 'ongoing care cost',
    topic: 'healthcare',
    collection: US_PATHS.careCosts,
    create: (plan, newId) => ({ id: newId, personId: plan.household.people[0]?.id ?? '', label: 'Ongoing care cost', amountAnnual: 0, fromYear: new Date().getFullYear(), growth: 'healthcare', covered: true }),
    intro: 'An amount you pay yourself each year for something that lasts, such as a regular prescription or care at home. You do not need to say what it is for.',
    empty: 'Nothing yet. Add a cost you expect to pay year after year.',
    fields: [
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 'care-9', hidden: true },
      { path: 'personId', label: 'Person', kind: 'personRef', schema: id, sample: 'person-1' },
      { path: 'label', label: 'Name', kind: 'text', schema: z.string().min(1).max(60), sample: 'Ongoing prescription' },
      { path: 'amountAnnual', label: 'Amount', kind: 'money', schema: nonNeg, sample: 4_800, unit: 'a year', help: "In today's dollars." },
      { path: 'fromYear', label: 'First year', kind: 'integer', schema: year, sample: 2030, short: true, pair: 'years', entryCheck: (e, v) => (typeof v === 'number' && typeof e['toYear'] === 'number' && e['toYear'] < v ? `The first year cannot be after the last year, ${e['toYear']}` : undefined) },
      { path: 'toYear', label: 'Last year', kind: 'integer', schema: year.optional(), optional: true, sample: 2040, short: true, pair: 'years', help: 'Empty means for life.', entryCheck: (e, v) => (typeof v === 'number' && typeof e['fromYear'] === 'number' && v < e['fromYear'] ? `The last year cannot be before the first year, ${e['fromYear']}` : undefined) },
      { path: 'growth', label: 'Grows with', kind: 'select', schema: z.enum(['healthcare', 'general', 'none']), options: opts(['healthcare', 'general', 'none'], { healthcare: 'Healthcare prices', general: 'General prices', none: 'Does not grow' }), sample: 'healthcare' },
      { path: 'covered', label: 'Insurance covers it', kind: 'boolean', schema: z.boolean(), sample: true, help: 'On: it counts toward your plan\'s out-of-pocket maximum. Off: you pay it in full every year.' },
    ],
  },
  {
    key: 'healthcare',
    label: 'Premium credits',
    singular: 'premium credits',
    topic: 'healthcare',
    collection: null,
    base: US_PATHS.coverage,
    fields: [{ path: 'assumeEnhancedCreditsExtended', label: 'Assume the enhanced premium credits are extended', kind: 'boolean', schema: z.boolean(), sample: true, help: 'Off means each year uses the law in force for that year.' }],
  },
  {
    key: 'assumptions',
    label: 'Assumptions',
    singular: 'assumptions',
    topic: 'assumptions',
    collection: null,
    base: 'assumptions',
    fields: [
      { path: 'forecastMode', label: 'Return band', kind: 'select', schema: z.enum(['pessimistic', 'expected', 'optimistic']), options: opts(['pessimistic', 'expected', 'optimistic'], { pessimistic: 'Pessimistic', expected: 'Expected', optimistic: 'Optimistic' }), sample: 'pessimistic', help: 'Which row of the return table this scenario runs on.' },
      { path: 'deflator', label: "Today's dollars use", kind: 'select', schema: z.enum(['general', 'lived']), options: opts(['general', 'lived'], { general: 'General inflation', lived: 'Lived inflation' }), sample: 'lived', help: 'Lived inflation weights each category by what this household spends.' },
      { path: 'inflationProfile.preset', label: 'Inflation rates', kind: 'select', schema: z.enum(['lived', 'official', 'custom']), options: opts(['lived', 'official', 'custom'], { lived: 'Lived, by category', official: 'Official rate', custom: 'Custom' }), sample: 'lived', help: 'Lived and official come from the location data.' },
      { path: 'inflationProfile.ratesPct', label: 'Inflation by category', kind: 'ratesByCategory', schema: z.record(z.string(), pct), leaves: ['inflationProfile.ratesPct.*'], sample: { general: 3, housing: 3, healthcare: 3, food: 3, insurance: 3, utilities: 3, travel: 3, education: 3, leisure: 3, transport: 3 } },
      { path: 'inflationProfile.benefitColaPct', label: 'Benefit cost of living rise', kind: 'percent', schema: pct, sample: 2.5, unit: 'a year' },
      { path: 'inflationProfile.housingAppreciationPct', label: 'Home values rise', kind: 'percent', schema: pct, sample: 3.5, unit: 'a year' },
      { path: 'returnProfile.preset', label: 'Return rates', kind: 'select', schema: z.enum(['reference', 'custom']), options: opts(['reference', 'custom'], { reference: 'Reference table, by equity share', custom: 'Custom' }), sample: 'reference', help: 'Reference fills the expected rate from the location data for each equity share.' },
      { path: 'returnProfile.equitySharePct', label: 'Equity share', kind: 'numberByKey', schema: z.record(z.string(), z.number().min(0).max(100)).optional(), optional: true, leaves: ['returnProfile.equitySharePct.*'], sample: { equity: 60, cash: 0 } },
      { path: 'returnProfile.perAccount', label: 'Return and deviation by band', kind: 'perAccountBands', schema: z.record(z.string(), z.record(z.string(), z.object({ nominalMeanPct: pct, deviationPct: z.number().min(0).max(100) }))), leaves: ['returnProfile.perAccount.*.*.nominalMeanPct', 'returnProfile.perAccount.*.*.deviationPct'], sample: { equity: { pessimistic: { nominalMeanPct: 5, deviationPct: 12 }, expected: { nominalMeanPct: 7, deviationPct: 12 }, optimistic: { nominalMeanPct: 9, deviationPct: 12 } }, cash: { pessimistic: { nominalMeanPct: 2, deviationPct: 0.5 }, expected: { nominalMeanPct: 3, deviationPct: 0.5 }, optimistic: { nominalMeanPct: 4, deviationPct: 0.5 } } } },
      { path: 'monteCarloPaths', label: 'Simulated paths', kind: 'integer', schema: z.number().int().min(100).max(10_000), sample: 1000, short: true, advanced: true, help: '100 to 10,000. More paths, slower runs.' },
      { path: 'monteCarloSeed', label: 'Random seed', kind: 'integer', schema: z.number().int().min(0), sample: 7, short: true, advanced: true, help: 'The same seed always gives the same paths.' },
      { path: 'heirsTaxRatePct', label: "Heirs' tax rate", kind: 'percent', schema: z.number().min(0).max(50).optional(), optional: true, sample: 24, short: true, advanced: true, help: "The income tax rate your heirs pay as they draw an inherited tax-deferred account, 0 to 50%. Left empty, 24%. The estate after tax subtracts it from the tax-deferred balances left at the end." },
      { path: 'displayDollars', label: 'Display dollars', kind: 'readonly', schema: z.literal('today'), sample: 'today', hidden: true },
    ],
  },
  {
    key: 'withdrawal',
    label: 'Where spending comes from',
    singular: 'withdrawal order',
    topic: 'money-flows',
    collection: null,
    base: 'withdrawal',
    fields: [
      { path: 'order', label: 'Draw from accounts in this order', kind: 'orderList', schema: z.array(z.enum(['taxable', 'taxDeferred', 'taxFree', 'cash'])).length(4), leaves: ['order[]'], sample: ['cash', 'taxable', 'taxFree', 'taxDeferred'], help: 'Income is always spent first.' },
      { path: 'withinTier', label: 'Among accounts of one kind', kind: 'select', schema: z.enum(['lowestGrowthFirst', 'custom']), options: opts(['lowestGrowthFirst', 'custom'], { lowestGrowthFirst: 'Lowest expected growth first', custom: 'In the order set on each account' }), sample: 'custom' },
    ],
  },
  {
    key: 'legacy',
    label: 'What to leave behind',
    singular: 'legacy',
    topic: 'estate',
    collection: null,
    base: 'legacy',
    fields: [{ path: 'amountTodayDollars', label: 'Amount to leave behind', kind: 'money', schema: nonNeg, sample: 500_000, help: "In today's dollars. Zero means the plan may spend everything." }],
  },
  {
    key: 'ltc',
    label: 'Long-term care',
    singular: 'long-term care',
    topic: 'estate',
    collection: null,
    base: 'ltc',
    fields: [
      { path: 'approach', label: 'How care would be paid for', kind: 'select', schema: z.enum(['self-fund', 'insured', 'public-safety-net']), options: opts(['self-fund', 'insured', 'public-safety-net'], { 'self-fund': 'From savings', insured: 'Insurance', 'public-safety-net': 'Public safety net' }), sample: 'insured' },
      { path: 'reserveTodayDollars', label: 'Reserve set aside', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 300_000, showWhen: (e) => e['approach'] === 'self-fund', help: "In today's dollars." },
      { path: 'insurancePremiumAnnual', label: 'Premium', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 4_000, unit: 'a year', showWhen: (e) => e['approach'] === 'insured' },
      { path: 'insuranceBenefitMonthly', label: 'Benefit', kind: 'money', schema: nonNeg.optional(), optional: true, sample: 6_000, unit: 'a month', showWhen: (e) => e['approach'] === 'insured' },
    ],
  },
  {
    key: 'decisions',
    label: 'Decisions',
    singular: 'decision',
    topic: 'estate',
    collection: 'decisions',
    create: (_plan, newId) => ({ id: newId, kind: 'lifestyle', statement: '', affects: [], madeOn: new Date().toISOString().slice(0, 10) }),
    empty: 'No decisions recorded. A decision is a choice the household has made that the plan must respect.',
    fields: [
      { path: 'id', label: 'Id', kind: 'readonly', schema: id, sample: 'd-9', hidden: true },
      { path: 'statement', label: 'Decision', kind: 'text', schema: z.string().min(1).max(200), sample: 'We move to Nevada in 2027' },
      { path: 'kind', label: 'Kind', kind: 'select', schema: z.enum(['location', 'lifestyle', 'healthcare', 'money', 'exclusion']), options: opts(['location', 'lifestyle', 'healthcare', 'money', 'exclusion'], { location: 'Where we live', lifestyle: 'How we live', healthcare: 'Healthcare path', money: 'Money', exclusion: 'Not for us' }), sample: 'location' },
      { path: 'rationale', label: 'Why', kind: 'text', schema: z.string().max(400).optional(), optional: true, sample: 'family' },
      { path: 'madeOn', label: 'Made on', kind: 'text', schema: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), sample: '2026-11-02', help: 'Year, month, day: 2026-11-02.' },
      { path: 'affects', label: 'Applies to', kind: 'refList', schema: z.array(z.object({ entity: z.string(), id: z.string() }).strict()), leaves: ['affects[].entity', 'affects[].id', 'affects'], sample: [{ entity: 'relocations', id: 'rel-1' }], advanced: true, help: 'Pairs of list and row, for example budget:dining, separated by commas.' },
      { path: 'leverId', label: 'Lever ruled out', kind: 'text', schema: z.string().optional(), optional: true, sample: 'housing.downsize', advanced: true },
    ],
  },
  {
    key: 'packOverrides',
    label: 'Location data overrides',
    singular: 'override',
    topic: 'assumptions',
    collection: 'packOverrides',
    create: (plan) => ({ locationId: plan.household.homeLocationId, path: 'prices.groceries', value: 1 }),
    intro: 'Replace one figure from the location data with your own. Rarely needed.',
    empty: 'No overrides. The location data is used as published.',
    fields: [
      { path: 'locationId', label: 'Place', kind: 'location', schema: id, sample: 'us/ca/fremont' },
      { path: 'path', label: 'Figure', kind: 'text', schema: z.string().min(1), sample: 'prices.dining', help: 'As named in the location data, for example prices.groceries.' },
      { path: 'value', label: 'Value', kind: 'number', schema: z.number(), sample: 1.1 },
    ],
  },
];

/**
 * A topic's forms in the household's order where the registry's order is not it (issue 201): the Household topic
 * starts with the people, since nothing projects without one, then what they want retirement to be, where they live,
 * tax filing and benefits. An entity a topic does not list keeps its registry place after the listed ones.
 */
const TOPIC_ORDER: Partial<Record<TopicId, readonly string[]>> = {
  household: ['people', 'goals', 'household', 'filing', 'benefits'],
};

export function entitiesForTopic(topic: TopicId): EntityDef[] {
  const defs = REGISTRY.filter((e) => e.topic === topic);
  const order = TOPIC_ORDER[topic];
  if (!order) return defs;
  const rank = (key: string) => {
    const i = order.indexOf(key);
    return i === -1 ? order.length : i;
  };
  // a stable sort keeps unlisted entities in registry order
  return [...defs].sort((a, b) => rank(a.key) - rank(b.key));
}

export function entityByKey(key: string): EntityDef {
  const e = REGISTRY.find((x) => x.key === key);
  if (!e) throw new Error(`registry: no entity "${key}"`);
  return e;
}

/** The leaf shapes one field covers: a yearMonth is two leaves, a string list is its items, records use "*". */
export function fieldLeaves(f: FieldDef): string[] {
  if (f.leaves) return f.leaves;
  if (f.kind === 'yearMonth') return [f.path, `${f.path}.year`, `${f.path}.month`];
  if (f.kind === 'stringList') return [f.path, `${f.path}[]`];
  return [f.path];
}

/** Every leaf shape the registry covers: "accounts[].taxable.costBasis", "assumptions.inflationProfile.ratesPct.*". */
export function coveredShapes(): Set<string> {
  const out = new Set<string>();
  const join = (prefix: string, leaf: string) => (prefix === '' ? leaf : `${prefix}.${leaf}`);
  for (const e of REGISTRY) {
    const prefix = e.collection !== null ? `${e.collection}[]` : (e.base ?? '');
    if (e.collection !== null) out.add(e.collection);
    for (const f of e.fields) for (const leaf of fieldLeaves(f)) out.add(join(prefix, leaf));
    for (const n of e.nested ?? []) {
      out.add(join(prefix, n.path));
      for (const f of n.fields) for (const leaf of fieldLeaves(f)) out.add(join(prefix, `${n.path}[].${leaf}`));
    }
  }
  return out;
}
