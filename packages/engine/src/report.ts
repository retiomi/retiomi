// The reports' figures (Decision 73): the money flow of a year or of the whole plan, the spending tree, net worth by
// tax treatment, taxes and required distributions by year, and the year-by-year table. Every figure is in today's
// dollars under the chosen deflator, each year deflated by its own deflator (Decision 37), with the future-dollar
// figure beside it wherever a table shows one. The app draws and labels these; it sums nothing.
//
// The money flow balances by construction. Into the household's cash in a year: income by source, the cash a home
// sale released, and what was drawn from savings. Out of it: spending by group, one-time expenses, taxes, the
// household's own contributions, and what was added to savings. "Drawn from savings" and "added to savings" are the
// one net figure that makes the two sides equal, so it is what the accounts gave up (or took in) beyond their own
// growth: investment growth and the employer match are not cash flow and stay out of the picture. Payments on debts
// other than a mortgage are their own use; mortgage payments stay in housing (Decision 75).

import { CATEGORY_GROUP, type SpendingGroup } from './attribution.js';
import { balancesByTreatment } from './balance-sheet.js';
import { toToday } from './deflate.js';
import { yearSpending } from './lifetime.js';
import { BUDGET_TO_INFLATION, type BudgetCategory, type Debt, type Id, type Plan, type TaxTreatment } from './model.js';
import { INCOME_SOURCES, type IncomeSource, type Projection, type YearRow } from './output.js';

export type ReportDeflator = 'general' | 'lived';

export type FlowSourceKey = IncomeSource | 'homeSale' | 'fromSavings';
export type TaxKey = 'incomeTax' | 'capitalGainsTax' | 'otherFederalTax' | 'stateTax';
export type FlowUseKey = Exclude<SpendingGroup, 'debt'> | 'debtPayments' | 'oneTime' | 'homePurchase' | TaxKey | 'contributions' | 'toSavings';

export interface FlowPart<K extends string> {
  key: K;
  /** Today's dollars. */
  value: number;
  /** Future dollars (for a lifetime flow, the sum of each year's own future dollars). */
  future: number;
}

export interface MoneyFlow {
  /** The year, or null for the whole plan. */
  year: number | null;
  /** Every part in a fixed order, zero ones included, so a chart can ease from one year to the next; a chart skips the zeros. */
  sources: FlowPart<FlowSourceKey>[];
  uses: FlowPart<FlowUseKey>[];
  /** Either side's sum, today's dollars. */
  total: number;
}

export interface SpendingNode {
  key: string;
  /** Today's dollars; a node with children carries the sum of its children. */
  value: number;
  future: number;
  children?: SpendingNode[];
}

export interface TreatmentSeries {
  /** "debts" is what debts other than a mortgage owe, as a negative figure (mortgages are inside home equity). */
  key: TaxTreatment | 'homeEquity' | 'debts';
  /** Today's dollars at the end of each year. */
  values: number[];
}

export interface TaxSeries {
  key: TaxKey;
  values: number[];
}

export interface ReportRow {
  year: number;
  ages: Record<Id, number>;
  /** Today's dollars. */
  today: ReportFigures;
  future: ReportFigures;
}

export interface ReportFigures {
  income: number;
  spending: number;
  taxes: number;
  /** Positive: added to savings; negative: drawn from savings (the money flow's net). */
  savedOrDrawn: number;
  rmd: number;
  conversions: number;
  liquidEnd: number;
  homeEquityEnd: number;
  /** Payments on debts other than a mortgage, and what they owe at year end. */
  debtPayments: number;
  debtOwedEnd: number;
  netWorthEnd: number;
}

/** One loan in the paydown chart: a debt, or a property's mortgage. */
export interface LoanSeries {
  /** The debt's id, or the mortgaged property's id. */
  id: Id;
  label: string;
  kind: 'mortgage' | Debt['kind'];
  /** Owed at the end of each year, today's dollars. */
  values: number[];
  future: number[];
  /** Owed today, before the first year. */
  owedNow: number;
  /** The first year it ends owing nothing; null when it is still owed at the plan's end. */
  paidOffYear: number | null;
}

export interface DebtReport {
  loans: LoanSeries[];
  /** All loans together at each year end, today's dollars. */
  total: number[];
  /** Interest paid each year on debts and on mortgages, today's dollars. */
  interest: { debts: number[]; mortgages: number[] };
  /** Interest over the plan, today's and future dollars. */
  interestTotal: { today: number; future: number };
  /** The year the last loan is paid off; null when some loan outlasts the plan or there are no loans. */
  debtFreeYear: number | null;
}

export interface Report {
  deflator: ReportDeflator;
  years: number[];
  flows: { byYear: MoneyFlow[]; lifetime: MoneyFlow };
  spending: { byYear: SpendingNode[]; lifetime: SpendingNode };
  netWorth: { series: TreatmentSeries[]; total: number[] };
  taxes: { series: TaxSeries[]; total: number[]; effectiveRatePct: number[] };
  rmd: { values: number[]; future: number[]; startYear: number | null };
  debts: DebtReport;
  table: ReportRow[];
}

const SPENDING_GROUPS: readonly Exclude<SpendingGroup, 'debt'>[] = ['living', 'housing', 'healthcare', 'travel', 'other'];
const TAX_KEYS: readonly TaxKey[] = ['incomeTax', 'capitalGainsTax', 'otherFederalTax', 'stateTax'];
const TREATMENTS: readonly TaxTreatment[] = ['cash', 'taxable', 'taxDeferred', 'taxFree'];
const CATEGORIES = Object.keys(BUDGET_TO_INFLATION) as BudgetCategory[];

function deflatorOf(y: YearRow, d: ReportDeflator): number {
  return d === 'lived' ? y.livedDeflator : y.deflator;
}

function taxParts(y: YearRow): Record<TaxKey, number> {
  const t = y.taxes;
  return { incomeTax: t.ordinaryTax, capitalGainsTax: t.capitalGainsTax, otherFederalTax: t.surtax + t.additionalMedicareTax + t.payrollTax + t.selfEmploymentTax + t.penalties, stateTax: t.stateTax };
}

/** One year's flow in future dollars, before deflation: sources and uses with the net that balances them. */
function yearFlowFuture(y: YearRow): { sources: Record<FlowSourceKey, number>; uses: Record<FlowUseKey, number> } {
  const sources = { fromSavings: 0, homeSale: 0 } as Record<FlowSourceKey, number>;
  for (const k of INCOME_SOURCES) sources[k] = y.incomeBySource[k];
  sources.homeSale = Math.max(0, y.homeSaleProceeds);
  // A home bought (Decision 87): the price less the loan, money moved from savings into the home.
  const uses = { debtPayments: y.debtPayments, oneTime: y.oneTime, homePurchase: y.homePurchase ?? 0, contributions: y.contributionsOwn, toSavings: 0 } as Record<FlowUseKey, number>;
  for (const g of SPENDING_GROUPS) uses[g] = 0;
  for (const c of CATEGORIES) uses[CATEGORY_GROUP[c]] += y.expensesByCategory[c];
  uses.healthcare += y.healthcare;
  // A sale that released less than the mortgage took cash from the household: a use, not a negative source.
  if (y.homeSaleProceeds < 0) uses.housing += -y.homeSaleProceeds;
  const tp = taxParts(y);
  for (const k of TAX_KEYS) uses[k] = tp[k];
  let inSum = 0;
  let outSum = 0;
  for (const v of Object.values(sources)) inSum += v;
  for (const v of Object.values(uses)) outSum += v;
  if (outSum > inSum) sources.fromSavings = outSum - inSum;
  else uses.toSavings = inSum - outSum;
  return { sources, uses };
}

const SOURCE_ORDER: readonly FlowSourceKey[] = [...INCOME_SOURCES, 'homeSale', 'fromSavings'];
const USE_ORDER: readonly FlowUseKey[] = [...SPENDING_GROUPS, 'debtPayments', 'oneTime', 'homePurchase', ...TAX_KEYS, 'contributions', 'toSavings'];

function flowOf(rows: readonly YearRow[], d: ReportDeflator, year: number | null): MoneyFlow {
  const src = new Map<FlowSourceKey, FlowPart<FlowSourceKey>>(SOURCE_ORDER.map((k) => [k, { key: k, value: 0, future: 0 }]));
  const use = new Map<FlowUseKey, FlowPart<FlowUseKey>>(USE_ORDER.map((k) => [k, { key: k, value: 0, future: 0 }]));
  for (const y of rows) {
    const f = yearFlowFuture(y);
    const def = deflatorOf(y, d);
    for (const k of SOURCE_ORDER) {
      const p = src.get(k)!;
      p.future += f.sources[k];
      p.value += toToday(f.sources[k], def);
    }
    for (const k of USE_ORDER) {
      const p = use.get(k)!;
      p.future += f.uses[k];
      p.value += toToday(f.uses[k], def);
    }
  }
  // Over several years the net is netted too: a plan that adds in some years and draws in others shows one of the two.
  if (year === null) {
    const net = src.get('fromSavings')!;
    const back = use.get('toSavings')!;
    const v = net.value - back.value;
    const fut = net.future - back.future;
    net.value = Math.max(0, v);
    net.future = Math.max(0, fut);
    back.value = Math.max(0, -v);
    back.future = Math.max(0, -fut);
  }
  const sources = [...src.values()];
  const uses = [...use.values()];
  let total = 0;
  for (const p of sources) total += p.value;
  return { year, sources, uses, total };
}

/** A parent with every child kept, zero ones included (the same tree shape every year, so a chart can ease between them). */
function node(key: string, children: SpendingNode[]): SpendingNode {
  let value = 0;
  let future = 0;
  for (const c of children) {
    value += c.value;
    future += c.future;
  }
  return { key, value, future, children };
}

function spendingOf(rows: readonly YearRow[], d: ReportDeflator, key: string): SpendingNode {
  const cat = new Map<string, { value: number; future: number }>();
  const add = (k: string, v: number, def: number) => {
    const c = cat.get(k) ?? { value: 0, future: 0 };
    c.value += toToday(v, def);
    c.future += v;
    cat.set(k, c);
  };
  for (const y of rows) {
    const def = deflatorOf(y, d);
    for (const c of CATEGORIES) add(c, y.expensesByCategory[c], def);
    add('premiums', y.healthcarePremiums, def);
    add('outOfPocket', y.healthcareOutOfPocket, def);
    add('oneTime', y.oneTime, def);
  }
  const leaf = (k: string): SpendingNode => ({ key: k, ...(cat.get(k) ?? { value: 0, future: 0 }) });
  const groups = SPENDING_GROUPS.map((g) => {
    const members = CATEGORIES.filter((c) => CATEGORY_GROUP[c] === g).map(leaf);
    if (g === 'healthcare') members.push(leaf('premiums'), leaf('outOfPocket'));
    if (g === 'other') members.push(leaf('oneTime'));
    return node(g, members);
  });
  return node(key, groups);
}

/** Every report figure from one projection. */
export function buildReport(plan: Plan, p: Projection, deflator: ReportDeflator = 'general'): Report {
  const rows = p.years;
  const years = rows.map((y) => y.year);
  const today = (y: YearRow, v: number) => toToday(v, deflatorOf(y, deflator));

  const byTreatment = balancesByTreatment(plan, rows);
  const nwSeries: TreatmentSeries[] = [
    ...TREATMENTS.map((t) => ({ key: t, values: rows.map((y, i) => today(y, byTreatment[i]![t])) })),
    { key: 'homeEquity' as const, values: rows.map((y) => today(y, y.homeEquityEnd)) },
    { key: 'debts' as const, values: rows.map((y) => -today(y, y.debtOwedEnd)) },
  ];

  const taxSeries: TaxSeries[] = TAX_KEYS.map((k) => ({ key: k, values: rows.map((y) => today(y, taxParts(y)[k])) }));

  const firstRmd = rows.find((y) => y.rmd > 0);

  const figures = (y: YearRow, f: (v: number) => number): ReportFigures => {
    const flow = yearFlowFuture(y);
    return {
      income: f(y.income),
      spending: f(yearSpending(y)),
      taxes: f(y.taxes.total),
      savedOrDrawn: f(flow.uses.toSavings - flow.sources.fromSavings),
      rmd: f(y.rmd),
      conversions: f(y.conversions),
      liquidEnd: f(y.liquidEnd),
      homeEquityEnd: f(y.homeEquityEnd),
      debtPayments: f(y.debtPayments),
      debtOwedEnd: f(y.debtOwedEnd),
      netWorthEnd: f(y.netWorthEnd),
    };
  };

  return {
    deflator,
    years,
    flows: { byYear: rows.map((y) => flowOf([y], deflator, y.year)), lifetime: flowOf(rows, deflator, null) },
    spending: { byYear: rows.map((y) => spendingOf([y], deflator, String(y.year))), lifetime: spendingOf(rows, deflator, 'lifetime') },
    netWorth: { series: nwSeries, total: rows.map((y) => today(y, y.netWorthEnd)) },
    taxes: { series: taxSeries, total: rows.map((y) => today(y, y.taxes.total)), effectiveRatePct: rows.map((y) => y.taxes.effectiveRatePct) },
    rmd: { values: rows.map((y) => today(y, y.rmd)), future: rows.map((y) => y.rmd), startYear: firstRmd ? firstRmd.year : null },
    debts: debtReport(plan, rows, deflator),
    table: rows.map((y) => ({ year: y.year, ages: y.ages, today: figures(y, (v) => today(y, v)), future: figures(y, (v) => v) })),
  };
}

/** The paydown: each loan's balance by year, when it is paid off, and the interest paid along the way. */
function debtReport(plan: Plan, rows: readonly YearRow[], d: ReportDeflator): DebtReport {
  const loans: LoanSeries[] = [];
  const series = (id: Id, label: string, kind: LoanSeries['kind'], owedNow: number, startYear?: number): LoanSeries => {
    const future = rows.map((y) => y.loansOwedEnd[id] ?? 0);
    const values = rows.map((y, i) => toToday(future[i]!, deflatorOf(y, d)));
    // A loan taken later (Decision 90) owes nothing until it starts: its payoff is looked for from the year it is
    // taken, so one cleared before its first December still shows, paid off in that year.
    const from = startYear === undefined ? 0 : rows.findIndex((y) => y.year >= startYear);
    const k = from < 0 ? -1 : future.findIndex((v, i) => i >= from && v <= 0.005);
    return { id, label, kind, values, future, owedNow, paidOffYear: k >= 0 ? rows[k]!.year : null };
  };
  for (const r of plan.realEstate) {
    if (r.mortgage && r.mortgage.balance > 0) loans.push(series(r.id, r.label, 'mortgage', r.mortgage.balance));
    else if (r.plannedPurchase?.loan && r.plannedPurchase.loan.sharePct > 0 && rows.some((y) => y.year === r.plannedPurchase!.when.year)) loans.push(series(r.id, r.label, 'mortgage', 0, r.plannedPurchase.when.year));
  }
  for (const debt of plan.debts ?? []) if (debt.balance > 0) loans.push(series(debt.id, debt.label, debt.kind, debt.balance));
  const total = rows.map((_, i) => loans.reduce((s, l) => s + l.values[i]!, 0));
  const debts = rows.map((y) => toToday(y.debtInterest, deflatorOf(y, d)));
  const mortgages = rows.map((y) => toToday(y.mortgageInterest, deflatorOf(y, d)));
  let today = 0;
  let future = 0;
  rows.forEach((y, i) => {
    today += debts[i]! + mortgages[i]!;
    future += y.debtInterest + y.mortgageInterest;
  });
  const open = loans.some((l) => l.paidOffYear === null);
  const debtFreeYear = loans.length === 0 || open ? null : Math.max(...loans.map((l) => l.paidOffYear!));
  return { loans, total, interest: { debts, mortgages }, interestTotal: { today, future }, debtFreeYear };
}
