// Shapes the engine's Projection into what the panels draw. The only arithmetic is the engine's own toToday()
// applied with the engine's own per-year deflators; grouping follows the engine's CATEGORY_GROUP.

import { balancesByTreatment, CATEGORY_GROUP, toToday, yearSpending, type BudgetCategory, type LeverRow, type LeversResult, type Plan, type Projection, type YearRow } from '@planner/engine';
import type { AgeAxis } from '../charts/axis.js';
import type { StackedSeries } from '../charts/StackedBars.js';

export type DeflatorName = 'general' | 'lived';

export function deflatorOf(y: YearRow, name: DeflatorName): number {
  return name === 'lived' ? y.livedDeflator : y.deflator;
}

export function deflatorRatePct(plan: Plan, projection: Projection, name: DeflatorName): number {
  if (name === 'general') return projection.headline.generalInflationPct;
  // the lived deflator compounds the lived general rate; the plan's inflation profile holds it when preset = lived,
  // otherwise the engine's livedDeflator curve implies it. Report the implied annual rate from the horizon.
  const last = projection.years[projection.years.length - 1];
  if (!last || projection.years.length < 2) return plan.assumptions.inflationProfile.ratesPct.general;
  return (Math.pow(last.livedDeflator, 1 / (projection.years.length - 1)) - 1) * 100;
}

export function netWorthSeries(projection: Projection, deflator: DeflatorName): { years: number[]; today: number[]; future: number[] } {
  const years = projection.years.map((y) => y.year);
  const future = projection.years.map((y) => y.netWorthEnd);
  const today = projection.years.map((y) => toToday(y.netWorthEnd, deflatorOf(y, deflator)));
  return { years, today, future };
}

export function incomeVsExpenses(projection: Projection, deflator: DeflatorName) {
  const years = projection.years.map((y) => y.year);
  return {
    years,
    expenses: projection.years.map((y) => toToday(yearSpending(y), deflatorOf(y, deflator))),
    expensesFuture: projection.years.map((y) => yearSpending(y)),
    income: projection.years.map((y) => toToday(y.income, deflatorOf(y, deflator))),
    incomeFuture: projection.years.map((y) => y.income),
    /** Payments on debts other than a mortgage (Decision 75): cash that leaves like spending; zero for most plans. */
    debtPayments: projection.years.map((y) => toToday(y.debtPayments, deflatorOf(y, deflator))),
    debtPaymentsFuture: projection.years.map((y) => y.debtPayments),
    outFuture: projection.years.map((y) => yearSpending(y) + y.debtPayments),
  };
}

/** Today's and future dollars for one series. */
export interface Dual {
  today: number[];
  future: number[];
}

/** What the "Does the money last" panel draws (issue 195): every series by year, today's dollars first. */
export interface MoneyLastsView {
  years: number[];
  netWorth: Dual;
  income: Dual;
  /** Spending with healthcare, one-time costs and debt payments: everything that leaves in the year. */
  spending: Dual;
  /** Income less spending; negative in a shortfall year. */
  gap: Dual;
  /** Net worth at the start of the first year, today's dollars. */
  startNetWorth: number;
  /** The middle 8 of 10 simulated futures' net worth, today's dollars; null until the simulation is ready. */
  band: { low: number[]; high: number[] } | null;
  markers: { year: number; label: string }[];
}

/** A loan's payoff as the report gives it (`buildReport(...).debts.loans`). */
export interface LoanPayoff {
  label: string;
  kind: string;
  paidOffYear: number | null;
}

/** The engine's milestones a year chart marks on its timeline. */
export const EVENT_KINDS = new Set(['retirement', 'claim', 'relocation', 'purchase', 'sale', 'depletion']);

/** The engine's life events, plus the year each loan is paid off and each spending line with an end date ends. */
export function moneyLastsMarkers(plan: Plan, projection: Projection, loans: readonly LoanPayoff[]): { year: number; label: string }[] {
  const first = projection.years[0]?.year ?? 0;
  const last = projection.years[projection.years.length - 1]?.year ?? -1;
  const inside = (y: number | null | undefined): y is number => typeof y === 'number' && y >= first && y <= last;
  const tidy = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  return [
    ...projection.milestones.filter((m) => EVENT_KINDS.has(m.kind) && inside(m.year)).map((m) => ({ year: m.year, label: m.label })),
    ...loans.filter((l) => inside(l.paidOffYear)).map((l) => ({ year: l.paidOffYear!, label: l.kind === 'mortgage' ? `${tidy(l.label)} mortgage paid off` : `${tidy(l.label)} paid off` })),
    ...plan.budget.filter((b) => inside(b.end?.year)).map((b) => ({ year: b.end!.year, label: `${tidy(b.label)} ends` })),
  ];
}

export function moneyLastsView(plan: Plan, projection: Projection, deflator: DeflatorName, loans: readonly LoanPayoff[], band: { low: number[]; high: number[] } | null = null): MoneyLastsView {
  const rows = projection.years;
  const dual = (pick: (y: YearRow) => number): Dual => ({ today: rows.map((y) => toToday(pick(y), deflatorOf(y, deflator))), future: rows.map(pick) });
  const income = dual((y) => y.income);
  const spending = dual((y) => yearSpending(y) + y.debtPayments);
  return {
    years: rows.map((y) => y.year),
    netWorth: dual((y) => y.netWorthEnd),
    income,
    spending,
    gap: { today: income.today.map((v, i) => v - spending.today[i]!), future: income.future.map((v, i) => v - spending.future[i]!) },
    startNetWorth: rows[0]?.netWorthStart ?? 0,
    band: band && band.low.length === rows.length ? band : null,
    markers: moneyLastsMarkers(plan, projection, loans),
  };
}

/** One sentence from the figures: where spending runs over income, and whether net worth ends above where it starts. */
export function moneyLastsSummary(v: Pick<MoneyLastsView, 'years' | 'gap' | 'netWorth' | 'startNetWorth'>): string {
  const short = v.gap.today.map((g, i) => (g < 0 ? i : -1)).filter((i) => i >= 0);
  const n = v.years.length;
  const end = v.netWorth.today[n - 1] ?? 0;
  const worth = ` Net worth ends ${end >= v.startNetWorth ? 'above' : 'below'} where it starts.`;
  if (short.length === 0) return `Income covers spending in every year.${worth}`;
  if (short.length === n) return `Spending is more than income every year; savings make up the difference.${worth}`;
  if (short.every((i, k) => i === k)) return `Spending is more than income until ${v.years[short.length]}; savings make up the difference.${worth}`;
  const from = short[0]!;
  if (short.every((i, k) => i === from + k) && short[short.length - 1] === n - 1) return `Income covers spending until ${v.years[from]}; from then on savings make up the difference.${worth}`;
  return `Spending is more than income in ${short.length} of ${n} years, first in ${v.years[short[0]!]}; savings make up the difference.${worth}`;
}

export const EXPENSE_GROUPS: { key: string; label: string }[] = [
  { key: 'housing', label: 'Housing' },
  { key: 'living', label: 'Living' },
  { key: 'other', label: 'Other' },
  { key: 'travel', label: 'Travel' },
  { key: 'healthcare', label: 'Healthcare' },
  { key: 'oneTime', label: 'One-time' },
  { key: 'debts', label: 'Debt payments' },
];

/** Expenses by group with travel and healthcare as their own series (D6), today's dollars. */
export function expensesByGroup(projection: Projection, deflator: DeflatorName): { years: number[]; series: StackedSeries[]; futureTotals: number[] } {
  const years = projection.years.map((y) => y.year);
  const groups: Record<string, number[]> = {};
  for (const g of EXPENSE_GROUPS) groups[g.key] = years.map(() => 0);
  projection.years.forEach((y, i) => {
    const d = deflatorOf(y, deflator);
    for (const [cat, amount] of Object.entries(y.expensesByCategory) as [BudgetCategory, number][]) {
      const group = cat === 'travel' ? 'travel' : cat === 'healthcare' ? 'healthcare' : CATEGORY_GROUP[cat];
      groups[group]![i] = (groups[group]![i] ?? 0) + toToday(amount, d);
    }
    groups['healthcare']![i] = (groups['healthcare']![i] ?? 0) + toToday(y.healthcare, d);
    groups['oneTime']![i] = toToday(y.oneTime, d);
    groups['debts']![i] = toToday(y.debtPayments, d);
  });
  return {
    years,
    series: EXPENSE_GROUPS.filter((g) => groups[g.key]!.some((v) => v !== 0)).map((g) => ({ key: g.key, label: g.label, values: groups[g.key]! })),
    futureTotals: projection.years.map((y) => yearSpending(y) + y.debtPayments),
  };
}

export function ribbonMonths(projection: Projection): { year: number; month: number; locationId: string }[] {
  return projection.months.map((m) => ({ year: m.year, month: m.month, locationId: m.locationId }));
}

export interface CliffRow {
  year: number;
  personId: string;
  netPremium: number;
  thresholdIncome: number;
  /** The income under which there is no credit (Decision 92); absent on projections made before it. */
  floorIncome?: number;
  projectedIncome: number;
  distance: number;
}

/** Pre-65 years: the income at which the credit is lost and how far the household sits from it (criterion 6b). */
export function cliffRows(projection: Projection): CliffRow[] {
  return projection.healthcare
    .filter((h) => h.cliff)
    .map((h) => ({ year: h.year, personId: h.personId, netPremium: h.netPremium, thresholdIncome: h.cliff!.thresholdIncome, ...(h.cliff!.floorIncome !== undefined ? { floorIncome: h.cliff!.floorIncome } : {}), projectedIncome: h.cliff!.projectedIncome, distance: h.cliff!.distance }));
}

export function attributionParts(projection: Projection): { label: string; value: number }[] {
  const a = projection.attribution.horizon;
  const growth = Object.values(a.growthByAccount).reduce((s, v) => s + v, 0);
  const spending = Object.values(a.spendingByGroup).reduce((s, v) => s + v, 0);
  const taxes = Object.values(a.taxes).reduce((s, v) => s + v, 0);
  return [
    { label: 'Investment growth', value: growth },
    { label: 'Contributions', value: a.contributions },
    { label: 'Income', value: a.income },
    { label: 'Spending', value: -(spending - a.spendingByGroup.debt) },
    ...(a.spendingByGroup.debt > 0.5 ? [{ label: 'Interest on debts', value: -a.spendingByGroup.debt }] : []),
    { label: 'Taxes', value: -taxes },
    { label: 'One-time expenses', value: -a.oneTime },
    { label: 'Home equity change', value: a.homeEquityChange },
  ];
}

/** Person 1's age in each projection year, for the time axis (docs/design.md 4.11). Undefined without people. */
export function ageAxis(plan: Plan, projection: Projection): AgeAxis | undefined {
  const [p, ...rest] = plan.household.people;
  if (!p) return undefined;
  const agesOf = (id: string) => projection.years.map((y) => y.ages[id]);
  return { label: p.label, ages: agesOf(p.id), ...(rest.length ? { others: rest.map((o) => ({ label: o.label, ages: agesOf(o.id) })) } : {}) };
}

/** Person 1's age in a given year, read from the projection; undefined when the year is outside it. */
export function ageIn(plan: Plan, projection: Projection, year: number | null): { label: string; age: number } | undefined {
  const p = plan.household.people[0];
  if (!p || year === null) return undefined;
  const row = projection.years.find((y) => y.year === year);
  const age = row?.ages[p.id];
  return age === undefined ? undefined : { label: p.label, age };
}

/** The first year spending (with healthcare and one-time costs) is larger than income, or null if it never is. */
export function firstShortfallYear(projection: Projection): number | null {
  const row = projection.years.find((y) => yearSpending(y) + y.debtPayments > y.income);
  return row ? row.year : null;
}

/** The expense group with the largest lifetime total in today's dollars, for the chart's summary sentence. */
export function largestGroup(series: StackedSeries[]): string | null {
  let best: { label: string; sum: number } | null = null;
  for (const s of series) {
    const sum = s.values.reduce((acc, v) => acc + v, 0);
    if (!best || sum > best.sum) best = { label: s.label, sum };
  }
  return best ? best.label : null;
}

/** Display-only share of one engine total in another, whole percent; null when the base is not positive. */
export function sharePct(part: number, whole: number): number | null {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return null;
  return Math.round((part / whole) * 100);
}

/** The lever that moves the chance of success most, among choices the household has not ruled out. */
export function biggestChanceLever(levers: LeversResult, plan: Plan): LeverRow | null {
  const excluded = new Set(plan.decisions.filter((d) => d.kind === 'exclusion' && d.leverId).map((d) => d.leverId!));
  let best: LeverRow | null = null;
  for (const row of levers.choices) {
    if (excluded.has(row.leverId) || row.chanceOfSuccessDelta === null || row.chanceOfSuccessDelta <= 0) continue;
    if (!best || row.chanceOfSuccessDelta > best.chanceOfSuccessDelta!) best = row;
  }
  return best;
}

const SAVINGS_GROUPS = [
  { key: 'taxDeferred', label: 'Pre-tax' },
  { key: 'taxFree', label: 'Roth' },
  { key: 'taxable', label: 'Taxable' },
  { key: 'cash', label: 'Cash' },
] as const;

/** Savings at the end of each year by tax treatment, today's dollars, for the plan panel's bar chart. Empty groups drop out. */
export function savingsSeries(plan: Plan, projection: Projection, deflator: DeflatorName): { years: number[]; series: StackedSeries[]; futureTotals: number[]; todayTotals: number[]; flows: { label: string; values: number[] }[] } {
  const rows = balancesByTreatment(plan, projection.years);
  const years = projection.years.map((y) => y.year);
  const series: StackedSeries[] = SAVINGS_GROUPS.map((g) => ({ key: g.key, label: g.label, values: rows.map((r, i) => toToday(r[g.key], deflatorOf(projection.years[i]!, deflator))) })).filter((s) => s.values.some((v) => v > 0));
  const futureTotals = projection.years.map((y) => y.liquidEnd);
  const todayTotals = projection.years.map((y) => toToday(y.liquidEnd, deflatorOf(y, deflator)));
  // the year's money flows beside the balances, so the change in savings can be read off the row (issue 86)
  const flow = (label: string, pick: (y: YearRow) => number) => ({ label, values: projection.years.map((y) => toToday(pick(y), deflatorOf(y, deflator))) });
  const flows = [flow('Income', (y) => y.income), flow('Spending', yearSpending), flow('Taxes', (y) => y.taxes.total), flow('Withdrawn', (y) => y.withdrawals)];
  return { years, series, futureTotals, todayTotals, flows };
}
