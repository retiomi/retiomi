// Scores one statement read by the model against the rows the synthetic file prints. The bar is every row and every
// total: a missing row, an extra row, a wrong date, amount or kind, a description that is not the printed one, a wrong
// account or printed total, or a page left unread each fail the file. No tolerance: these are printed numbers.
import type { StatementFile } from '@planner/estimators';

export interface ExpectedRow {
  date: string;
  description: string;
  /** As the route gives it: positive, except a transfer into the account. */
  amount: number;
  kind: 'purchase' | 'payment' | 'refund' | 'fee' | 'interest' | 'transfer';
}

export interface StatementCase {
  file: string;
  pages: number;
  lastFour: string;
  printedPurchases: number | null;
  printedPayments: number | null;
  rows: ExpectedRow[];
}

const cents = (n: number): number => Math.round(n * 100);
const letters = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** The amount as the page's reader signs it: money out positive, a payment or refund negative, a transfer as given. */
const signed = (r: ExpectedRow): number => (r.kind === 'payment' || r.kind === 'refund' ? -Math.abs(r.amount) : r.kind === 'transfer' ? r.amount : Math.abs(r.amount));
const key = (date: string, amount: number, kind: string | undefined, description: string): string => `${date} ${cents(amount)} ${kind ?? 'none'} ${letters(description)}`;

export function scoreStatement(expected: StatementCase, read: StatementFile): string[] {
  const failures: string[] = [];
  if (read.pagesNotRead !== undefined) failures.push(`pages ${read.pagesNotRead} were not read`);
  if (read.lastFour !== expected.lastFour) failures.push(`account read as ${read.lastFour ?? 'none'}, printed ${expected.lastFour}`);
  const totals: [string, number | null, number | null][] = [['purchases', read.printedPurchases ?? null, expected.printedPurchases], ['payments', read.printedPayments ?? null, expected.printedPayments]];
  for (const [name, printed, want] of totals) {
    if (want === null ? printed !== null : printed === null || cents(printed) !== cents(want)) failures.push(`printed ${name} read as ${printed ?? 'none'}, printed ${want ?? 'none'}`);
  }
  if (read.rows.length !== expected.rows.length) failures.push(`${read.rows.length} rows read, ${expected.rows.length} printed`);
  const left = new Map<string, number>();
  for (const r of read.rows) {
    const k = key(r.date, r.amount, r.kind, r.description);
    left.set(k, (left.get(k) ?? 0) + 1);
  }
  let missing = 0;
  for (const r of expected.rows) {
    const k = key(r.date, signed(r), r.kind, r.description);
    const n = left.get(k) ?? 0;
    if (n === 0) {
      if (++missing <= 5) failures.push(`not read as printed: ${r.date} ${r.description} ${r.amount} ${r.kind}`);
    } else left.set(k, n - 1);
  }
  if (missing > 5) failures.push(`and ${missing - 5} more rows not read as printed`);
  const extra = [...left.values()].reduce((s, n) => s + n, 0);
  if (extra > 0) failures.push(`${extra} rows read that the file does not print as such`);
  return failures;
}
