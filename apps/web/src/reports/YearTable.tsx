// The year-by-year table (Decision 73): every year's income, spending, taxes, what was saved or drawn, required
// withdrawals, conversions and what is left, in today's dollars with a switch to future dollars. The first column
// stays put while the table scrolls sideways (docs/design.md 7.8). "Download as a spreadsheet" saves the same rows as
// CSV in both dollar bases; the file is made in the browser and goes nowhere else.
import type { Plan, Report, ReportFigures } from '@planner/engine';
import { useState } from 'react';
import { formatMoney } from '../format/money.js';

const COLUMNS: { key: keyof ReportFigures; label: string }[] = [
  { key: 'income', label: 'Income' },
  { key: 'spending', label: 'Spending' },
  { key: 'taxes', label: 'Taxes' },
  { key: 'savedOrDrawn', label: 'Saved (+) or drawn (−)' },
  { key: 'rmd', label: 'Required withdrawals' },
  { key: 'conversions', label: 'Roth conversions' },
  { key: 'liquidEnd', label: 'Savings at year end' },
  { key: 'homeEquityEnd', label: 'Home equity' },
  { key: 'debtPayments', label: 'Debt payments' },
  { key: 'debtOwedEnd', label: 'Debts owed' },
  { key: 'netWorthEnd', label: 'Net worth' },
];

/** The columns for this report: the debt columns only when the plan has debts other than a mortgage. */
function columnsFor(report: Report): typeof COLUMNS {
  const debts = report.table.some((r) => r.future.debtPayments > 0.5 || r.future.debtOwedEnd > 0.5);
  return debts ? COLUMNS : COLUMNS.filter((c) => c.key !== 'debtPayments' && c.key !== 'debtOwedEnd');
}

export function YearTable({ plan, report }: { plan: Plan; report: Report }) {
  const [basis, setBasis] = useState<'today' | 'future'>('today');
  const columns = columnsFor(report);
  const people = plan.household.people;
  return (
    <div className="year-table">
      <div className="year-table-tools">
        <div className="segmented" role="radiogroup" aria-label="Dollar basis">
          <button type="button" role="radio" aria-checked={basis === 'today'} className={basis === 'today' ? 'on' : ''} onClick={() => setBasis('today')} data-action="basis-today">
            Today&apos;s dollars
          </button>
          <button type="button" role="radio" aria-checked={basis === 'future'} className={basis === 'future' ? 'on' : ''} onClick={() => setBasis('future')} data-action="basis-future">
            Future dollars
          </button>
        </div>
        <button type="button" className="btn quiet" onClick={() => downloadCsv(plan, report)} data-action="download-csv">
          Download as a spreadsheet
        </button>
      </div>
      <div className="table-scroll pinned-first" tabIndex={0} aria-label="Year by year, scrolls sideways">
        <table className="data" data-testid="year-table" data-basis={basis}>
          <caption className="visually-hidden">Year by year, {basis === 'today' ? "today's dollars" : 'future dollars, the dollars of each year'}</caption>
          <thead>
            <tr>
              <th scope="col">Year</th>
              {people.map((p) => (
                <th key={p.id} scope="col" className="num">
                  {p.label}&apos;s age
                </th>
              ))}
              {columns.map((c) => (
                <th key={c.key} scope="col" className="num">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.table.map((row) => {
              const f = row[basis];
              return (
                <tr key={row.year} className={f.savedOrDrawn < -0.5 ? 'drawing' : undefined}>
                  <th scope="row">{row.year}</th>
                  {people.map((p) => (
                    <td key={p.id} className="num">
                      {row.ages[p.id] ?? ''}
                    </td>
                  ))}
                  {columns.map((c) => (
                    <td key={c.key} className="num">
                      {c.key === 'savedOrDrawn' ? formatMoney(f[c.key], { signed: true }) : formatMoney(f[c.key])}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The table as CSV text: one row per year, every column in today's and in future dollars, whole dollars. */
export function reportCsv(plan: Plan, report: Report): string {
  const people = plan.household.people;
  const columns = columnsFor(report);
  const head = ['Year', ...people.map((p) => `${p.label} age`), ...columns.flatMap((c) => [`${c.label} (today's dollars)`, `${c.label} (future dollars)`])];
  const lines = [head, ...report.table.map((r) => [String(r.year), ...people.map((p) => String(r.ages[p.id] ?? '')), ...columns.flatMap((c) => [String(Math.round(r.today[c.key])), String(Math.round(r.future[c.key]))])])];
  return lines.map((cells) => cells.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function csvCell(s: string): string {
  // a leading = + - @ would be read as a formula by a spreadsheet; names are the household's own words
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function downloadCsv(plan: Plan, report: Report): void {
  const blob = new Blob([reportCsv(plan, report)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(plan.name || 'plan').replace(/[^\w.-]+/g, '-').slice(0, 60)}-year-by-year.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
