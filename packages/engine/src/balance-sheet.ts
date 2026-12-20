// The plan as it stands on one month, summed for the plan panel's header rows: account balances by tax treatment,
// property value and what is owed on it, income running that month by kind, spending running that month by
// category. Inputs only, no projection: the figures are what the household entered, added up. The UI never adds
// money itself (AGENTS.md), so the totals live here.

import { DEBT_KINDS, type BudgetCategory, type DebtKind, type IncomeKind, type Plan, type TaxTreatment, type YearMonth } from './model.js';
import { planModules } from './country.js';
import { COUNTRY_MODULES } from './modules/index.js';
import { compareYearMonth, inRange } from './time.js';

export interface BalanceSheet {
  accounts: { total: number; byTreatment: Record<TaxTreatment, number> };
  realEstate: { value: number; owed: number; equity: number; toBuy: number };
  /** Debts other than a mortgage (Decision 75): what is owed, and the regular payments plus extra, per month. */
  debts: { owed: number; byKind: Record<DebtKind, number>; paymentsMonthly: number };
  /** Every mortgage's payment plus extra, per month. */
  mortgagePaymentsMonthly: number;
  /** Income streams running in the month, per year. Windfalls count only in the month they pay. `recurringPerYear`
   *  leaves out a windfall paid in the month, so a row that stands for a yearly amount can read it (issue 202). */
  income: { perYear: number; recurringPerYear: number; byKind: Record<IncomeKind, number> };
  /** Social insurance at full retirement age, per month, today's dollars, for everyone who has an estimate. */
  benefitsMonthly: number;
  /** Budget lines running in the month, per month (a yearly line counts a twelfth). */
  spending: { perMonth: number; byCategory: Partial<Record<BudgetCategory, number>> };
  /** Every one-time cost still ahead, by its amount. */
  oneTimeAhead: number;
}


export function balanceSheet(plan: Plan, at: YearMonth): BalanceSheet {
  const byTreatment: Record<TaxTreatment, number> = { cash: 0, taxable: 0, taxDeferred: 0, taxFree: 0 };
  for (const a of plan.accounts)
    byTreatment[a.taxTreatment] =
      (byTreatment[a.taxTreatment] ?? 0) + (Number.isFinite(a.balance) ? a.balance : 0);
  const total = byTreatment.cash + byTreatment.taxable + byTreatment.taxDeferred + byTreatment.taxFree;

  let value = 0;
  let owed = 0;
  let toBuy = 0;
  for (const r of plan.realEstate) {
    // a home bought later is not the household's yet (Decision 87): its today's value is shown apart
    if (r.plannedPurchase && compareYearMonth(r.plannedPurchase.when, at) > 0) {
      toBuy += Number.isFinite(r.value) ? r.value : 0;
      continue;
    }
    value += Number.isFinite(r.value) ? r.value : 0;
    owed += r.mortgage && Number.isFinite(r.mortgage.balance) ? r.mortgage.balance : 0;
  }

  const debtByKind = Object.fromEntries(DEBT_KINDS.map((k) => [k, 0])) as Record<DebtKind, number>;
  let debtOwed = 0;
  let debtPayments = 0;
  for (const d of plan.debts ?? []) {
    const b = Number.isFinite(d.balance) ? Math.max(0, d.balance) : 0;
    debtByKind[d.kind] = (debtByKind[d.kind] ?? 0) + b;
    debtOwed += b;
    if (b > 0) debtPayments += (Number.isFinite(d.paymentMonthly) ? d.paymentMonthly : 0) + (d.extraMonthly ?? 0);
  }
  let mortgagePaymentsMonthly = 0;
  for (const r of plan.realEstate)
    if (r.mortgage && r.mortgage.balance > 0) mortgagePaymentsMonthly += (Number.isFinite(r.mortgage.paymentMonthly) ? r.mortgage.paymentMonthly : 0) + (r.mortgage.extraMonthly ?? 0);

  const byKind: Record<IncomeKind, number> = {
    work: 0,
    selfEmployment: 0,
    pension: 0,
    annuity: 0,
    passive: 0,
    windfall: 0,
    rental: 0,
    other: 0,
  };
  for (const s of plan.income) {
    const live = s.kind === 'windfall' ? s.from && compareYearMonth(s.from, at) === 0 : inRange(at, s.from ?? null, s.to ?? null);
    if (live && Number.isFinite(s.amountPerYear)) byKind[s.kind] += s.amountPerYear;
  }
  const perYear = Object.values(byKind).reduce((a, b) => a + b, 0);
  const recurringPerYear = perYear - byKind.windfall;

  let benefitsMonthly = 0;
  for (const m of planModules(COUNTRY_MODULES, plan))
    for (const b of m.plan.benefits(plan)) if (Number.isFinite(b.monthlyAtFullAge)) benefitsMonthly += b.monthlyAtFullAge;

  const byCategory: Partial<Record<BudgetCategory, number>> = {};
  let perMonth = 0;
  for (const b of plan.budget) {
    if (!inRange(at, b.start ?? null, b.end ?? null) || !Number.isFinite(b.amount)) continue;
    const monthly = b.frequency === 'yearly' ? b.amount / 12 : b.amount;
    byCategory[b.category] = (byCategory[b.category] ?? 0) + monthly;
    perMonth += monthly;
  }

  let oneTimeAhead = 0;
  for (const o of plan.oneTime)
    if (o.when && compareYearMonth(o.when, at) >= 0 && Number.isFinite(o.amount)) oneTimeAhead += o.amount;

  return {
    accounts: { total, byTreatment },
    realEstate: { value, owed, equity: value - owed, toBuy },
    debts: { owed: debtOwed, byKind: debtByKind, paymentsMonthly: debtPayments },
    mortgagePaymentsMonthly,
    income: { perYear, recurringPerYear, byKind },
    benefitsMonthly,
    spending: { perMonth, byCategory },
    oneTimeAhead,
  };
}

/**
 * The first month on or after `at` in which income, and spending, runs (issue 202): the plan panel's rows read that
 * month when nothing runs now, so a plan whose every line starts next month does not read $0. `at` itself when
 * something runs now; null when nothing ever runs again. Lines with no finite amount are skipped, as balanceSheet skips
 * them. Social insurance is not income here: the panel shows it apart, at full retirement age. A windfall is a lump
 * sum, not a yearly figure, so it never decides the month an income row reads.
 */
export interface FirstRunning {
  income: YearMonth | null;
  incomeByKind: Partial<Record<IncomeKind, YearMonth>>;
  spending: YearMonth | null;
  spendingByCategory: Partial<Record<BudgetCategory, YearMonth>>;
}

export function firstRunning(plan: Plan, at: YearMonth): FirstRunning {
  const earlier = (a: YearMonth | null | undefined, b: YearMonth): YearMonth => (a && compareYearMonth(a, b) <= 0 ? a : b);
  // the first month of [from, to] that is not before `at`, or null when the range is wholly before it
  const firstFrom = (from: YearMonth | null, to: YearMonth | null): YearMonth | null => {
    const start = from && compareYearMonth(from, at) > 0 ? from : at;
    return to && compareYearMonth(to, start) < 0 ? null : start;
  };
  const out: FirstRunning = { income: null, incomeByKind: {}, spending: null, spendingByCategory: {} };
  for (const s of plan.income) {
    if (!Number.isFinite(s.amountPerYear) || s.kind === 'windfall') continue;
    const m = firstFrom(s.from ?? null, s.to ?? null);
    if (!m) continue;
    out.incomeByKind[s.kind] = earlier(out.incomeByKind[s.kind], m);
    out.income = earlier(out.income, m);
  }
  for (const b of plan.budget) {
    if (!Number.isFinite(b.amount)) continue;
    const m = firstFrom(b.start ?? null, b.end ?? null);
    if (!m) continue;
    out.spendingByCategory[b.category] = earlier(out.spendingByCategory[b.category], m);
    out.spending = earlier(out.spending, m);
  }
  return out;
}

/** Each projection year's closing account balances summed by tax treatment, future dollars (the savings chart). */
export function balancesByTreatment(
  plan: Plan,
  years: readonly { balancesEnd: Record<string, number> }[],
): Record<TaxTreatment, number>[] {
  const treatment = new Map(plan.accounts.map((a) => [a.id, a.taxTreatment] as const));
  return years.map((y) => {
    const out: Record<TaxTreatment, number> = { cash: 0, taxable: 0, taxDeferred: 0, taxFree: 0 };
    for (const [id, v] of Object.entries(y.balancesEnd)) {
      const t = treatment.get(id);
      if (t && Number.isFinite(v)) out[t] += v;
    }
    return out;
  });
}
