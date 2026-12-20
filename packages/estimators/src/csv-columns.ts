// A statement CSV read by its header (Decision 93). Columns are placed by name, never by position: one date column,
// one or more description columns, and either one amount column or a debit and credit pair. A balance column and
// anything else is ignored. A file with no header, or whose columns are unclear, is not read: the caller is told why
// and which column names were found. No model here.

import { extractDate, parseMoney } from './budget-from-text.js';

export type RowKind = 'purchase' | 'payment' | 'refund' | 'fee' | 'interest' | 'transfer';

/** One transaction from any kind of statement file. */
export interface StatementRow {
  /** ISO date YYYY-MM-DD. */
  date: string;
  description: string;
  /** Positive is money out of the account (spending); negative is money in. */
  amount: number;
  /** What the file itself says the row is (the OFX type, the PDF kind). Absent when the file does not say. */
  kind?: RowKind;
  /** The file's own word for the transaction, lower-case (the OFX TRNTYPE: debit, credit, xfer...). */
  type?: string;
  /** The bank's own id for the transaction (OFX FITID). */
  id?: string;
}

export interface SignReading {
  /** Which sign of the file's one amount column was read as spending. */
  spending: 'positive' | 'negative';
  /** The largest row of each sign as the file wrote it, for the sentence that says how the file was read. */
  largestPositive: { description: string; amount: number };
  largestNegative: { description: string; amount: number };
}

export type CsvReading =
  | { ok: true; rows: StatementRow[]; /** For each row, the 1-based line of the text it came from. */ lines: number[]; /** Present when one amount column held both signs. */ sign?: SignReading; /** Data lines with no date or no amount. */ skipped: number }
  | { ok: false; reason: string; columns: string[] };

const DESCRIPTION_NAMES = ['description', 'payee', 'name', 'merchant', 'memo'];

function splitLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else quoted = !quoted;
    } else if (ch === delimiter && !quoted) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((f) => f.trim());
}

const norm = (name: string): string => name.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
const hasWord = (name: string, word: string): boolean => ` ${name} `.includes(` ${word} `);

function looksLikeData(fields: string[]): boolean {
  return fields.some((f) => f !== '' && (extractDate(f).date !== undefined || (!/[A-Za-z]{2,}/.test(f) && parseMoney(f) !== undefined)));
}

/**
 * Reads statement CSV text (comma or tab separated). `flip` reads a one-amount-column file with the other sign as
 * spending than the one most rows have.
 */
export function readCsvStatement(text: string, opts: { flip?: boolean } = {}): CsvReading {
  const numbered = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l, i) => ({ l, n: i + 1 })).filter((x) => x.l.trim() !== '');
  const lines = numbered.map((x) => x.l);
  const first = lines[0];
  if (first === undefined) return { ok: false, reason: 'the file is empty', columns: [] };
  const delimiter = first.includes('\t') ? '\t' : ',';
  const header = splitLine(first, delimiter);
  const names = header.map(norm);
  const known = (n: string): boolean => hasWord(n, 'date') || DESCRIPTION_NAMES.some((d) => hasWord(n, d)) || hasWord(n, 'amount') || hasWord(n, 'debit') || hasWord(n, 'credit');
  if (!names.some(known) || looksLikeData(header)) return { ok: false, reason: 'no header row', columns: [] };
  const columns = header.filter((h) => h !== '');
  const where = (test: (n: string) => boolean): number[] => names.map((n, i) => (test(n) ? i : -1)).filter((i) => i >= 0);
  const dates = where((n) => hasWord(n, 'date'));
  // a card export carries the day of the purchase and the day it posted: the purchase day is the one a household knows
  const dateIdx = dates.find((i) => hasWord(names[i] as string, 'transaction') || names[i] === 'date') ?? dates[0];
  if (dateIdx === undefined) return { ok: false, reason: 'no date column', columns };
  // who was paid first, the memo last, whatever order the file has them in
  const rank = (i: number): number => DESCRIPTION_NAMES.findIndex((d) => hasWord(names[i] as string, d));
  const descIdx = where((n) => DESCRIPTION_NAMES.some((d) => hasWord(n, d)) && !hasWord(n, 'date')).sort((a, b) => rank(a) - rank(b));
  if (descIdx.length === 0) return { ok: false, reason: 'no description column', columns };
  const amounts = where((n) => hasWord(n, 'amount'));
  const debits = where((n) => hasWord(n, 'debit') && !hasWord(n, 'amount'));
  const credits = where((n) => hasWord(n, 'credit') && !hasWord(n, 'amount'));
  if (amounts.length > 1) return { ok: false, reason: `two columns could each be the amount (${amounts.map((i) => header[i]).join(', ')})`, columns };
  const pair = debits.length === 1 && credits.length === 1;
  if (amounts.length === 1 && (debits.length > 0 || credits.length > 0)) return { ok: false, reason: 'an amount column and a debit or credit column: it is unclear which holds the amount', columns };
  if (amounts.length === 0 && !pair) return { ok: false, reason: debits.length > 1 || credits.length > 1 ? 'more than one debit or credit column' : 'no amount column and no debit and credit pair', columns };

  const rows: StatementRow[] = [];
  const rowLines: number[] = [];
  let skipped = 0;
  for (const { l: line, n: lineNo } of numbered.slice(1)) {
    const f = splitLine(line, delimiter);
    const date = extractDate(f[dateIdx] ?? '').date;
    const description = descIdx.map((i) => f[i] ?? '').filter((s) => s !== '').join(' ').replace(/\s+/g, ' ').trim();
    let amount: number | undefined;
    if (pair) {
      const debit = parseMoney(f[debits[0] as number] ?? '');
      const credit = parseMoney(f[credits[0] as number] ?? '');
      // the debits are spending; a credit is money in
      if (debit !== undefined && debit !== 0) amount = Math.abs(debit);
      else if (credit !== undefined && credit !== 0) amount = -Math.abs(credit);
    } else amount = parseMoney(f[amounts[0] as number] ?? '');
    if (date === undefined || amount === undefined || description === '') {
      skipped++;
      continue;
    }
    rows.push({ date, description, amount });
    rowLines.push(lineNo);
  }
  if (rows.length === 0) return { ok: false, reason: 'no rows with a date, a description and an amount', columns };
  if (pair) return { ok: true, rows, lines: rowLines, skipped };

  // one amount column: no rule can know which sign is spending, so the sign most rows have is taken and said
  const positives = rows.filter((r) => r.amount > 0);
  const negatives = rows.filter((r) => r.amount < 0);
  const mixed = positives.length > 0 && negatives.length > 0;
  let spending: 'positive' | 'negative' = negatives.length > positives.length ? 'negative' : 'positive';
  if (opts.flip === true && mixed) spending = spending === 'positive' ? 'negative' : 'positive';
  const largest = (rs: StatementRow[]): { description: string; amount: number } => {
    const r = rs.reduce((a, b) => (Math.abs(b.amount) > Math.abs(a.amount) ? b : a));
    return { description: r.description, amount: r.amount };
  };
  const sign: SignReading | undefined = mixed ? { spending, largestPositive: largest(positives), largestNegative: largest(negatives) } : undefined;
  if (spending === 'negative') for (const r of rows) r.amount = -r.amount;
  return { ok: true, rows, lines: rowLines, skipped, ...(sign ? { sign } : {}) };
}
