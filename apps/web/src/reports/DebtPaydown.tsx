// The debt paydown (Decision 75): what each loan owes at the end of every year, mortgages and other debts stacked, in
// today's dollars, with the year each one is paid off marked. Drawn by the shared StackedArea (d3-shape); every figure
// is the engine's (buildReport's debts). Shown in the Debts section and in Reports.
import type { Report } from '@planner/engine';
import { StackedArea } from '../charts/StackedArea.js';
import type { AgeAxis } from '../charts/axis.js';
import { DEBT_KIND_LABELS } from '../forms/registry.js';
import { formatMoney } from '../format/money.js';
import { loanFill } from './labels.js';

export function debtSummary(r: Report): string {
  const d = r.debts;
  const owedNow = d.loans.reduce((s, l) => s + l.owedNow, 0);
  const free = d.debtFreeYear !== null ? `the last is paid off in ${d.debtFreeYear}` : 'some is still owed when the plan ends';
  return `${formatMoney(owedNow, { compact: true })} is owed today across ${d.loans.length === 1 ? 'one loan' : `${d.loans.length} loans`}; ${free}. Interest over the plan comes to ${formatMoney(d.interestTotal.today, { compact: true })} in today's dollars.`;
}

/** "Visa (credit card)", but "Car loan" alone when the name already says what it is. */
function loanLabel(name: string, kind: string): string {
  return name.trim().toLowerCase() === kind.toLowerCase() ? name : `${name} (${kind.toLowerCase()})`;
}

export function DebtPaydown({ report, ages, testId = 'debt-paydown', selectedYear, onYear }: { report: Report; ages?: AgeAxis | undefined; testId?: string; selectedYear?: number | null; onYear?: (year: number) => void }) {
  const d = report.debts;
  if (d.loans.length === 0) return null;
  // only the years while something is owed, plus the year after the last payoff, so the chart is about the debt
  const lastOwing = d.total.reduce((last, v, i) => (v > 0.5 ? i : last), 0);
  const n = Math.min(report.years.length, lastOwing + 2);
  const years = report.years.slice(0, n);
  const markers = d.loans.filter((l) => l.paidOffYear !== null && years.includes(l.paidOffYear)).map((l) => ({ year: l.paidOffYear!, label: `${l.label} paid off` }));
  return (
    <StackedArea
      title="What each loan owes"
      axisTitle="Owed at year end, today's dollars"
      years={years}
      ages={ages ? { label: ages.label, ages: ages.ages.slice(0, n), ...(ages.others ? { others: ages.others.map((o) => ({ label: o.label, ages: o.ages.slice(0, n) })) } : {}) } : undefined}
      markers={markers}
      series={d.loans.map((l, i) => ({ key: l.id, label: loanLabel(l.label, l.kind === 'mortgage' ? 'Mortgage' : DEBT_KIND_LABELS[l.kind]), values: l.values.slice(0, n), fill: loanFill(i) }))}
      total={{ label: 'All loans', values: d.total.slice(0, n) }}
      height={280}
      testId={testId}
      {...(selectedYear !== undefined ? { selectedYear } : {})}
      {...(onYear ? { onYear } : {})}
    />
  );
}
