// The plan panel's sections (two-panel layout): one header row per category with its total and how much of it the
// household has told us, subsections with their own totals, and the list each subsection edits. Totals come from the
// engine's balanceSheet; completeness from planCoverage. The panel draws this model and nothing else.

import {
  balanceSheet,
  compareYearMonth,
  firstRunning,
  type BalanceSheet,
  type BudgetCategory,
  type IncomeKind,
  type Plan,
  type TaxTreatment,
  type YearMonth,
} from '@planner/engine';
import { formatYearMonth, wordLabel } from '../format/plan.js';
import { formatMoney } from '../format/money.js';
import { planCoverage, type RegionFactSwitch, type TopicCoverage } from '../state/coverage.js';
import type { TopicId } from '../state/topics.js';
import { BUDGET_CATEGORIES, DEBT_KIND_LABELS } from '../forms/registry.js';

/** A list of plan items a subsection edits: the registry entity, which of its items belong here, and what a new one starts as. */
export interface ListRef {
  entity: string;
  filter?: (item: Record<string, unknown>) => boolean;
  seed?: Record<string, unknown>;
  singular?: string;
}

export interface SubSection {
  id: string;
  label: string;
  /** The figure on the subsection's header row, already in words ("$1.5M", "$1,400 a month"). */
  figure?: string;
  /** One line under the label. */
  note?: string;
  list?: ListRef;
  children?: SubSection[];
}

export interface PlanSection {
  id: TopicId;
  label: string;
  /** The header row's figure ("$4.25M", "$5,120 a month") or a short fact for sections without money. */
  figure: string;
  coverage: TopicCoverage | null;
  /** Share of this section's facts the household gave, 0..1; null when the section has no facts to count. */
  known: number | null;
  /** Subsections with their own header rows; empty means the section shows its topic forms. */
  subsections: SubSection[];
}

const TREATMENT: Record<TaxTreatment, string> = {
  cash: 'Cash',
  taxable: 'Taxable',
  taxDeferred: 'Pre-tax (IRA, 401(k))',
  taxFree: 'Roth',
};
const money = (n: number) => formatMoney(n, { compact: true });
const perMonth = (n: number) => `${formatMoney(n)} a month`;
const perYear = (n: number) => `${money(n)} a year`;

export function knownShare(t: TopicCoverage | null | undefined): number | null {
  if (!t) return null;
  const total = t.given + t.assumed + t.missing;
  return total === 0 ? null : t.given / total;
}

function accounts(b: BalanceSheet): SubSection[] {
  const sub = (t: TaxTreatment): SubSection => ({
    id: `accounts-${t}`,
    label: TREATMENT[t],
    figure: money(b.accounts.byTreatment[t]),
    list: {
      entity: 'accounts',
      filter: (a) => a['taxTreatment'] === t,
      seed: { taxTreatment: t, ...(t === 'taxable' ? {} : { taxable: undefined }) },
      singular: `${TREATMENT[t].split(' (')[0]!.toLowerCase().replace('roth', 'Roth')} account`,
    },
  });
  const retirement = b.accounts.byTreatment.taxDeferred + b.accounts.byTreatment.taxFree;
  return [
    sub('cash'),
    sub('taxable'),
    {
      id: 'accounts-retirement',
      label: 'Retirement',
      figure: money(retirement),
      children: [
        sub('taxDeferred'),
        sub('taxFree'),
        { id: 'accounts-penalty', label: 'Early withdrawal penalty', list: { entity: 'accountRules' } },
        { id: 'accounts-solo', label: 'Solo 401(k)', list: { entity: 'soloPlans' } },
      ],
    },
  ];
}

function property(plan: Plan, b: BalanceSheet): SubSection[] {
  const primary = plan.realEstate.filter((r) => r.isPrimaryHome);
  const other = plan.realEstate.filter((r) => !r.isPrimaryHome);
  // a home still to buy (Decision 87) is listed but not counted: it is not the household's yet
  const sum = (rs: typeof plan.realEstate) =>
    rs.reduce((a, r) => a + (r.plannedPurchase || !Number.isFinite(r.value) ? 0 : r.value), 0);
  void b;
  return [
    {
      id: 'home-primary',
      label: 'Your home',
      figure: primary.length ? money(sum(primary)) : 'None yet',
      list: {
        entity: 'realEstate',
        filter: (r) => r['isPrimaryHome'] === true,
        seed: { isPrimaryHome: true },
        singular: 'home',
      },
    },
    {
      id: 'home-other',
      label: 'Other property',
      figure: other.length ? money(sum(other)) : 'None',
      list: {
        entity: 'realEstate',
        filter: (r) => r['isPrimaryHome'] !== true,
        seed: { isPrimaryHome: false, label: 'Rental' },
        singular: 'property',
      },
    },
  ];
}

/** Debts (Decision 75): the mortgages, edited on their property, then each kind of debt as its own list. */
function debts(plan: Plan, b: BalanceSheet): SubSection[] {
  const mortgaged = plan.realEstate.filter((r) => r.mortgage);
  const kind = (id: string, label: string, kinds: string[], singular: string): SubSection => {
    const owed = kinds.reduce((s, k) => s + (b.debts.byKind[k as keyof typeof b.debts.byKind] ?? 0), 0);
    const has = (plan.debts ?? []).some((d) => kinds.includes(d.kind));
    return {
      id,
      label,
      figure: has ? `${money(owed)} owed` : 'None',
      list: { entity: 'debts', filter: (d) => kinds.includes(String(d['kind'])), seed: { kind: kinds[0], label: DEBT_KIND_LABELS[kinds[0] as keyof typeof DEBT_KIND_LABELS] }, singular },
    };
  };
  return [
    {
      id: 'debts-mortgages',
      label: 'Mortgages',
      figure: mortgaged.length ? `${money(b.realEstate.owed)} owed` : 'None',
      note: mortgaged.length
        ? 'Each mortgage belongs to its property. Change the loan here; add or remove one with the property under Property.'
        : 'No property carries a mortgage. Add one with the property under Property.',
    },
    kind('debts-cards', 'Credit cards', ['creditCard'], 'credit card'),
    kind('debts-auto', 'Car loans', ['auto'], 'car loan'),
    kind('debts-student', 'Student loans', ['student'], 'student loan'),
    kind('debts-home-equity', 'Home equity lines', ['homeEquity'], 'home equity line'),
    kind('debts-other', 'Other loans', ['personal', 'medical', 'other'], 'loan'),
  ];
}

/**
 * The plan as the panel's money rows read it (issue 202): the balance sheet this month, and for a row with nothing
 * running now, the balance sheet in the first month something of that row does, named in the figure ("from Jan 2027").
 */
interface Later {
  at: YearMonth;
  now: BalanceSheet;
  sheet: (m: YearMonth) => BalanceSheet;
}

/**
 * A row's figure. When one of its lines runs now, this month's figure, as before. Otherwise its first running month's,
 * read with `later` and named ("from Jan 2027"); `later` leaves lump sums out, since a later row's figure stands for a
 * recurring amount. When nothing recurring ever runs, `none`: the caller's words for that row.
 */
function rowFigure(
  l: Later,
  first: YearMonth | null,
  figure: (b: BalanceSheet) => string,
  none: string,
  opts: { nowSuffix?: string; later?: (b: BalanceSheet) => string } = {},
): string {
  if (!first) return none;
  if (compareYearMonth(first, l.at) <= 0) return `${figure(l.now)}${opts.nowSuffix ?? ''}`;
  return `${(opts.later ?? figure)(l.sheet(first))} from ${formatYearMonth(first)}`;
}

const firstOf = (months: (YearMonth | undefined)[]): YearMonth | null =>
  months.reduce<YearMonth | null>((best, m) => (m && (!best || compareYearMonth(m, best) < 0) ? m : best), null);

function income(b: BalanceSheet, l: Later, byKind: Partial<Record<IncomeKind, YearMonth>>): SubSection[] {
  // a group of kinds keeps today's figure when nothing of it ever runs, and moves to its first month when that is later
  const group = (kinds: IncomeKind[]) => {
    const first = firstOf(kinds.map((x) => byKind[x]));
    const sum = (sheet: BalanceSheet, of = kinds) => of.reduce((a, x) => a + sheet.income.byKind[x], 0);
    const recurring = kinds.filter((x) => x !== 'windfall');
    // nothing of the group ever runs again: None yet, unless a lump sum is paid this month
    return rowFigure(l, first, (sheet) => perYear(sum(sheet)), sum(b) > 0 ? perYear(sum(b)) : 'None yet', {
      later: (sheet) => perYear(sum(sheet, recurring)),
    });
  };
  return [
    {
      id: 'income-work',
      label: 'Work',
      figure: group(['work', 'selfEmployment']),
      list: {
        entity: 'income',
        filter: (s) => s['kind'] === 'work' || s['kind'] === 'selfEmployment',
        seed: { kind: 'work' },
        singular: 'paycheck',
      },
    },
    {
      id: 'income-pensions',
      label: 'Pensions and annuities',
      figure: group(['pension', 'annuity']),
      list: {
        entity: 'income',
        filter: (s) => s['kind'] === 'pension' || s['kind'] === 'annuity',
        seed: { kind: 'pension', label: 'Pension' },
        singular: 'pension',
      },
    },
    {
      id: 'income-other',
      label: 'Rental, investment and other',
      figure: group(['rental', 'passive', 'windfall', 'other']),
      list: {
        entity: 'income',
        filter: (s) => !['work', 'selfEmployment', 'pension', 'annuity'].includes(String(s['kind'])),
        seed: { kind: 'other', label: 'Other income' },
        singular: 'income',
      },
    },
    {
      id: 'income-benefits',
      label: 'Social Security',
      figure: b.benefitsMonthly > 0 ? `${perMonth(b.benefitsMonthly)} at full age` : 'No estimate yet',
      note: "Each person's estimate is under Retirement benefits in Household.",
    },
  ];
}

function expenses(plan: Plan, b: BalanceSheet, l: Later, byCategory: Partial<Record<BudgetCategory, YearMonth>>): SubSection[] {
  const present = new Set(plan.budget.map((l) => l.category));
  const cats = BUDGET_CATEGORIES.filter((c) => present.has(c));
  const subs: SubSection[] = cats.map((c: BudgetCategory) => ({
    id: `expenses-${c}`,
    label: wordLabel(c),
    figure: rowFigure(l, byCategory[c] ?? null, (sheet) => perMonth(sheet.spending.byCategory[c] ?? 0), 'None yet'),
    list: {
      entity: 'budget',
      filter: (l) => l['category'] === c,
      seed: { category: c, label: wordLabel(c) },
      singular: `${wordLabel(c).toLowerCase()} line`,
    },
  }));
  subs.push({
    id: 'expenses-new',
    label: 'Another kind of spending',
    note: 'Add a line, then pick its category; it moves to its own group.',
    list: { entity: 'budget', filter: () => false, singular: 'spending line' },
  });
  subs.push({
    id: 'expenses-one-time',
    label: 'One-time costs',
    figure: b.oneTimeAhead > 0 ? `${money(b.oneTimeAhead)} ahead` : 'None',
    list: { entity: 'oneTime' },
  });
  return subs;
}

function debtFigure(plan: Plan, b: BalanceSheet): string {
  const owed = b.debts.owed + b.realEstate.owed;
  if (owed <= 0) return (plan.debts ?? []).length === 0 && !plan.realEstate.some((r) => r.mortgage) ? 'None' : 'Nothing owed';
  const pay = b.debts.paymentsMonthly + b.mortgagePaymentsMonthly;
  return pay > 0 ? `${money(owed)} owed, ${perMonth(pay)}` : `${money(owed)} owed`;
}

/** The figure a section without money shows: its coverage in words. */
function factFigure(t: TopicCoverage | undefined): string {
  if (!t) return '';
  const total = t.given + t.assumed + t.missing;
  if (t.missing > 0) return `${t.missing} missing`;
  if (t.assumed > 0) return `${t.given} of ${total} from you`;
  return 'Complete';
}

export function planSections(
  plan: Plan,
  today: { year: number; month: number } = currentYearMonth(),
  regionFacts: readonly RegionFactSwitch[] = [],
  packInsured: readonly string[] = [],
): PlanSection[] {
  const b = balanceSheet(plan, today);
  const first = firstRunning(plan, today);
  // one sheet per month, shared by every row that starts then
  const sheets = new Map<string, BalanceSheet>();
  const sheet = (m: YearMonth) => {
    const key = `${m.year}-${m.month}`;
    let s = sheets.get(key);
    if (!s) sheets.set(key, (s = balanceSheet(plan, m)));
    return s;
  };
  const later: Later = { at: today, now: b, sheet };
  const cov = planCoverage(plan, today, regionFacts, packInsured);
  const t = (id: TopicId) => cov.topics.find((x) => x.topic === id);
  const section = (
    id: TopicId,
    label: string,
    figure: string,
    subsections: SubSection[] = [],
  ): PlanSection => ({ id, label, figure, coverage: t(id) ?? null, known: knownShare(t(id)), subsections });
  const people = plan.household.people.length;
  return [
    section(
      'household',
      'Household',
      people === 0 ? 'Nobody yet' : `${people} ${people === 1 ? 'person' : 'people'}`,
    ),
    section('accounts', 'Assets', money(b.accounts.total), accounts(b)),
    section(
      'home',
      'Property',
      plan.realEstate.length === 0
        ? 'None yet'
        : (b.realEstate.owed > 0
            ? `${money(b.realEstate.value)} value, ${money(b.realEstate.owed)} owed`
            : `${money(b.realEstate.value)} value`) + (b.realEstate.toBuy > 0 ? `, ${money(b.realEstate.toBuy)} to buy` : ''),
      property(plan, b),
    ),
    section('debts', 'Debts', debtFigure(plan, b), debts(plan, b)),
    section('income', 'Income', rowFigure(
      later,
      first.income,
      (sheet) => perYear(sheet.income.perYear),
      // only a lump sum, paid this month
      b.income.perYear > 0 ? `${perYear(b.income.perYear)} now` : 'None yet',
      { nowSuffix: ' now', later: (sheet) => perYear(sheet.income.recurringPerYear) },
    ), income(b, later, first.incomeByKind)),
    section('expenses', 'Expenses', rowFigure(later, first.spending, (sheet) => perMonth(sheet.spending.perMonth), 'None yet'), expenses(plan, b, later, first.spendingByCategory)),
    section('healthcare', 'Healthcare', factFigure(t('healthcare'))),
    section('live-travel', 'Where you live and travel', factFigure(t('live-travel'))),
    section('money-flows', 'Withdrawals and transfers', factFigure(t('money-flows'))),
    section(
      'estate',
      'Estate',
      plan.legacy.amountTodayDollars > 0
        ? `${money(plan.legacy.amountTodayDollars)} to leave`
        : factFigure(t('estate')),
    ),
    section('assumptions', 'Assumptions', factFigure(t('assumptions'))),
  ];
}

function currentYearMonth(): { year: number; month: number } {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
}
