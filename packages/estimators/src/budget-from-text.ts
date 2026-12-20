// Budget from pasted statement text (D4 "paste a statement", Decision 43). No model here: a parser for the common
// pasted shapes (CSV with header, tab-separated, free text), a keyword categoriser and a roll-up into proposed
// BudgetLine[]. The assistant may also feed lines it extracted; everything comes back as proposals and nothing
// writes a plan.

import type { BudgetCategory, BudgetLine } from '@planner/engine';
import { readCsvStatement } from './csv-columns.js';
import { CATEGORY_LABEL, ESSENTIAL_DEFAULT, SCOPE_DEFAULT } from './defaults.js';

export interface RawLine {
  /** ISO date YYYY-MM-DD when the line had one; YYYY-MM when only a month was readable. */
  date: string | undefined;
  description: string;
  /** Positive = money spent; negative = a refund or credit. */
  amount: number;
  raw: string;
  /** 1-based line number in the pasted text. */
  line: number;
}

export interface SkippedLine {
  line: number;
  raw: string;
  reason: string;
}

export interface ParseResult {
  lines: RawLine[];
  skipped: SkippedLine[];
}

/** Lines that are not spending: payments to the card, balances, totals, interest and fees of the statement itself. */
export const IGNORE_KEYWORDS: readonly string[] = [
  'payment - thank you',
  'payment thank you',
  'thank you',
  'payment received',
  'autopay',
  'online payment',
  'previous balance',
  'new balance',
  'statement balance',
  'balance forward',
  'opening balance',
  'closing balance',
  'minimum payment',
  'minimum due',
  'total due',
  'interest charge',
  'late fee',
];

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

const ISO_DATE = /\b(\d{4})-(\d{2})-(\d{2})\b/;
const US_DATE = /\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/;
const DMY_TEXT = /\b(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b/;
const MDY_TEXT = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/;
/** A money token: optional sign or parentheses, optional currency sign, digits with optional thousands and cents. */
const MONEY = /\(?-?\s*[$€£]?\s*-?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?\)?-?|\(?-?\s*[$€£]?\s*-?\d+(?:\.\d{1,2})?\)?-?/g;

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function monthFromName(name: string): number | undefined {
  return MONTHS[name.slice(0, 4).toLowerCase()] ?? MONTHS[name.slice(0, 3).toLowerCase()];
}

/** Finds the first date in a string; returns the ISO date and the string with that date removed. */
export function extractDate(text: string): { date: string | undefined; rest: string } {
  let m = ISO_DATE.exec(text);
  if (m) return { date: `${m[1]}-${m[2]}-${m[3]}`, rest: text.replace(m[0], ' ') };
  m = US_DATE.exec(text);
  if (m) {
    const yearRaw = Number(m[3]);
    const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
    return { date: `${year}-${pad(Number(m[1]))}-${pad(Number(m[2]))}`, rest: text.replace(m[0], ' ') };
  }
  m = DMY_TEXT.exec(text);
  if (m) {
    const month = monthFromName(m[2] as string);
    if (month !== undefined) return { date: `${m[3]}-${pad(month)}-${pad(Number(m[1]))}`, rest: text.replace(m[0], ' ') };
  }
  m = MDY_TEXT.exec(text);
  if (m) {
    const month = monthFromName(m[1] as string);
    if (month !== undefined) return { date: `${m[3]}-${pad(month)}-${pad(Number(m[2]))}`, rest: text.replace(m[0], ' ') };
  }
  return { date: undefined, rest: text };
}

/** Parses a money token: "(84.20)", "-84.20", "$1,234.56", "84.20-" all read; parentheses and minus mean negative. */
export function parseMoney(token: string): number | undefined {
  const t = token.trim();
  if (t === '') return undefined;
  const negative = t.startsWith('(') || t.includes('-');
  const digits = t.replace(/[^0-9.]/g, '');
  if (digits === '' || !/\d/.test(digits)) return undefined;
  const n = Number(digits);
  if (!Number.isFinite(n)) return undefined;
  return negative ? -n : n;
}

function isHeader(fields: string[]): boolean {
  const lower = fields.map((f) => f.trim().toLowerCase());
  return lower.some((f) => f === 'date' || f === 'description' || f === 'amount' || f === 'memo' || f === 'payee' || f === 'debit' || f === 'credit');
}

function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (ch === ',' && !quoted) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((f) => f.trim());
}

function shouldIgnore(description: string): boolean {
  const d = description.toLowerCase();
  return IGNORE_KEYWORDS.some((k) => d.includes(k));
}

function parseFields(fields: string[], raw: string, lineNo: number): RawLine | SkippedLine {
  // The amount is the last field that reads as money; the date is any field that reads as a date; the rest is the description.
  let amount: number | undefined;
  let amountIdx = -1;
  for (let i = fields.length - 1; i >= 0; i--) {
    const f = fields[i] as string;
    if (/[A-Za-z]{2,}/.test(f.replace(/[$€£]/g, ''))) continue;
    const n = parseMoney(f);
    if (n !== undefined) {
      amount = n;
      amountIdx = i;
      break;
    }
  }
  if (amount === undefined) return { line: lineNo, raw, reason: 'no amount found' };
  let date: string | undefined;
  const descParts: string[] = [];
  fields.forEach((f, i) => {
    if (i === amountIdx) return;
    if (date === undefined) {
      const d = extractDate(f);
      if (d.date !== undefined) {
        date = d.date;
        const rest = d.rest.trim();
        if (rest !== '') descParts.push(rest);
        return;
      }
    }
    if (f.trim() !== '') descParts.push(f.trim());
  });
  const description = descParts.join(' ').replace(/\s+/g, ' ').trim();
  if (description === '') return { line: lineNo, raw, reason: 'no description found' };
  return { date, description, amount, raw, line: lineNo };
}

function parseFreeText(text: string, raw: string, lineNo: number): RawLine | SkippedLine {
  const { date, rest } = extractDate(text);
  const tokens = [...rest.matchAll(MONEY)].filter((m) => /\d/.test(m[0]) && !/^\d{1,2}$/.test(m[0].trim()));
  const last = tokens[tokens.length - 1];
  if (!last) return { line: lineNo, raw, reason: 'no amount found' };
  const amount = parseMoney(last[0]);
  if (amount === undefined) return { line: lineNo, raw, reason: 'no amount found' };
  const description = (rest.slice(0, last.index) + rest.slice((last.index ?? 0) + last[0].length)).replace(/\s+/g, ' ').trim();
  if (description === '') return { line: lineNo, raw, reason: 'no description found' };
  return { date, description, amount, raw, line: lineNo };
}

/**
 * Parses pasted statement text into raw lines. Text with a header row is read by its column names; otherwise each
 * line is read as tab-separated fields, comma-separated fields or free text.
 * Payment, balance and fee lines are skipped by keyword. When most amounts are negative (bank-style debits) the
 * sign is flipped so spending is positive; refunds then come out negative.
 */
export function parseStatementTextDetailed(text: string): ParseResult {
  if (text.trim() === '') throw new Error('statement text is empty');
  const rawLines = text.split(/\r?\n/);
  const lines: RawLine[] = [];
  const skipped: SkippedLine[] = [];
  // text that starts with a header row is read by its column names (Decision 93), so a balance column is never the
  // amount; text with no header is read line by line as before
  const byColumns = readCsvStatement(text);
  if (byColumns.ok) {
    const read = new Map(byColumns.lines.map((n, i) => [n, byColumns.rows[i] as { date: string; description: string; amount: number }]));
    let header = false;
    rawLines.forEach((raw, i) => {
      if (raw.trim() === '') return;
      const row = read.get(i + 1);
      if (!header) {
        header = true;
        skipped.push({ line: i + 1, raw, reason: 'header' });
      } else if (!row) skipped.push({ line: i + 1, raw, reason: 'no amount found' });
      else if (shouldIgnore(row.description)) skipped.push({ line: i + 1, raw, reason: 'payment, balance or fee line' });
      else lines.push({ date: row.date, description: row.description, amount: row.amount, raw, line: i + 1 });
    });
    return { lines, skipped };
  }
  // a header the column reader refuses (two possible amount columns, no date column) is not guessed at
  if (byColumns.reason !== 'no header row' && byColumns.reason !== 'the file is empty') {
    let header = false;
    rawLines.forEach((raw, i) => {
      if (raw.trim() === '') return;
      skipped.push({ line: i + 1, raw, reason: header ? `columns unclear: ${byColumns.reason}` : 'header' });
      header = true;
    });
    return { lines, skipped };
  }
  let headerSeen = false;
  rawLines.forEach((raw, i) => {
    const lineNo = i + 1;
    const trimmed = raw.trim();
    if (trimmed === '') return;
    let fields: string[] | undefined;
    if (trimmed.includes('\t')) fields = trimmed.split('\t').map((f) => f.trim());
    else if (trimmed.includes(',') && splitCsv(trimmed).length >= 3) fields = splitCsv(trimmed);
    if (fields && !headerSeen && isHeader(fields)) {
      headerSeen = true;
      skipped.push({ line: lineNo, raw, reason: 'header' });
      return;
    }
    const parsed = fields ? parseFields(fields, raw, lineNo) : parseFreeText(trimmed, raw, lineNo);
    if ('reason' in parsed) {
      skipped.push(parsed);
      return;
    }
    if (shouldIgnore(parsed.description)) {
      skipped.push({ line: lineNo, raw, reason: 'payment, balance or fee line' });
      return;
    }
    lines.push(parsed);
  });
  const negatives = lines.filter((l) => l.amount < 0).length;
  if (lines.length > 0 && negatives * 2 > lines.length) {
    for (const l of lines) l.amount = -l.amount;
  }
  return { lines, skipped };
}

export function parseStatementText(text: string): RawLine[] {
  return parseStatementTextDetailed(text).lines;
}

export interface CategoryRule {
  category: BudgetCategory;
  /** Lower-case substrings matched against the lower-cased description. */
  keywords: string[];
}

/** Generic words only: never a real merchant. Caller rules are checked first. */
export const CATEGORY_KEYWORDS: readonly CategoryRule[] = [
  { category: 'groceries', keywords: ['market', 'grocery', 'grocer', 'foods', 'supermarket', 'produce', 'bakery', 'butcher'] },
  { category: 'dining', keywords: ['restaurant', 'cafe', 'coffee', 'bistro', 'diner', 'pizza', 'burger', 'taco', 'sushi', 'bar & grill', 'grill', 'eatery', 'takeout', 'delivery'] },
  { category: 'utilities', keywords: ['electric', 'water', 'gas company', 'gas & electric', 'power', 'energy', 'internet', 'broadband', 'wireless', 'mobile', 'telecom', 'sewer', 'trash', 'waste'] },
  { category: 'insurance', keywords: ['insurance', 'assurance', 'mutual', 'indemnity'] },
  { category: 'healthcare', keywords: ['pharmacy', 'clinic', 'dental', 'dentist', 'medical', 'hospital', 'optical', 'optometry', 'physio', 'therapy', 'doctor', 'health'] },
  { category: 'travel', keywords: ['airline', 'airways', 'air ', 'hotel', 'inn ', 'resort', 'hostel', 'rental car', 'car rental', 'cruise', 'rail', 'train', 'ferry', 'lodging', 'vacation rental', 'holiday rental'] },
  { category: 'subscriptions', keywords: ['subscription', 'membership', 'streaming', 'monthly plan', 'premium plan', 'news', 'magazine', 'gym', 'club dues'] },
  { category: 'transport', keywords: ['fuel', 'petrol', 'gasoline', 'gas station', 'parking', 'toll', 'transit', 'metro', 'bus ', 'taxi', 'rideshare', 'ride share', 'auto repair', 'tire', 'car wash'] },
  { category: 'leisure', keywords: ['cinema', 'theatre', 'theater', 'museum', 'concert', 'tickets', 'books', 'bookshop', 'sports', 'golf', 'hobby', 'games'] },
  { category: 'gifts', keywords: ['gift', 'donation', 'charity', 'florist', 'flowers'] },
  { category: 'education', keywords: ['tuition', 'school', 'college', 'university', 'course', 'lessons'] },
];

export interface ProposedLine extends RawLine {
  category: BudgetCategory;
  matchedKeyword: string | undefined;
}

export function categorise(raw: RawLine[], rules: readonly CategoryRule[] = []): ProposedLine[] {
  const table = [...rules, ...CATEGORY_KEYWORDS];
  return raw.map((r) => {
    const d = ` ${r.description.toLowerCase()} `;
    for (const rule of table) {
      const hit = rule.keywords.find((k) => d.includes(k));
      if (hit !== undefined) return { ...r, category: rule.category, matchedKeyword: hit };
    }
    return { ...r, category: 'other', matchedKeyword: undefined };
  });
}

/** Lower-case, drop store numbers, reference codes and punctuation, collapse spaces: "CORNER MARKET #112" -> "corner market". */
export function normaliseDescription(description: string): string {
  return description
    .toLowerCase()
    .replace(/#?\b\d[\w-]*\b/g, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleCase(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

function yearMonth(date: string | undefined): string | undefined {
  return date === undefined ? undefined : date.slice(0, 7);
}

export interface RolledLine {
  line: BudgetLine;
  /** The parsed lines that fed this budget line, duplicates across cards already collapsed. */
  sources: ProposedLine[];
}

/**
 * Rolls categorised lines covering `months` months into proposed budget lines, each with the raw lines that fed it.
 * A merchant seen in three or more distinct months is a monthly line (total / months); everything else is summed
 * per category into one yearly line (total x 12 / months). Identical charges (same date, merchant, amount) across
 * cards are counted once.
 */
export function rollUpDetailed(lines: ProposedLine[], months: number): RolledLine[] {
  if (!Number.isFinite(months) || months < 1) throw new Error(`months must be at least 1, got ${months}`);
  const seen = new Set<string>();
  const unique: ProposedLine[] = [];
  for (const l of lines) {
    const key = `${l.date ?? ''}|${normaliseDescription(l.description)}|${l.amount}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(l);
  }

  const byMerchant = new Map<string, ProposedLine[]>();
  for (const l of unique) {
    const key = normaliseDescription(l.description) || l.description.toLowerCase();
    const group = byMerchant.get(key);
    if (group) group.push(l);
    else byMerchant.set(key, [l]);
  }

  const out: RolledLine[] = [];
  const rest = new Map<BudgetCategory, { total: number; sources: ProposedLine[] }>();
  let n = 0;
  const mk = (category: BudgetCategory, label: string, amount: number, frequency: BudgetLine['frequency']): BudgetLine => ({
    id: `roll-${++n}`,
    category,
    label,
    amount,
    frequency,
    essential: ESSENTIAL_DEFAULT[category],
    deductible: false,
    start: null,
    end: null,
    scope: SCOPE_DEFAULT[category],
  });

  for (const [key, group] of byMerchant) {
    const distinctMonths = new Set(group.map((l) => yearMonth(l.date)).filter((m): m is string => m !== undefined));
    const total = group.reduce((s, l) => s + l.amount, 0);
    const category = (group[0] as ProposedLine).category;
    if (distinctMonths.size >= 3) {
      out.push({ line: mk(category, titleCase(key), total / months, 'monthly'), sources: group });
    } else {
      const bucket = rest.get(category) ?? { total: 0, sources: [] };
      bucket.total += total;
      bucket.sources.push(...group);
      rest.set(category, bucket);
    }
  }
  for (const [category, bucket] of rest) {
    if (bucket.total === 0) continue;
    out.push({ line: mk(category, `${CATEGORY_LABEL[category]} (one-off spending)`, (bucket.total * 12) / months, 'yearly'), sources: bucket.sources });
  }
  return out;
}

/** rollUpDetailed without the sources. */
export function rollUp(lines: ProposedLine[], months: number): BudgetLine[] {
  return rollUpDetailed(lines, months).map((g) => g.line);
}

export interface BudgetFromTextResult {
  /** Proposed budget lines from the lines a keyword placed; nothing uncategorised is in here. */
  lines: BudgetLine[];
  /** The same lines with the raw lines that fed each one. */
  groups: RolledLine[];
  /** Every parsed line with its category, "other" where no keyword matched. */
  proposed: ProposedLine[];
  /** Lines no keyword placed: for the household (or the model, in their words) to name. */
  uncategorised: ProposedLine[];
  skipped: SkippedLine[];
  /** Distinct months seen in the dated lines (at least 1). */
  monthsCovered: number;
}

function unplaced(l: ProposedLine): boolean {
  return l.category === 'other' && l.matchedKeyword === undefined;
}

/**
 * parse -> categorise -> rollUp, with the months covered taken from the dates in the text unless given. Lines no
 * keyword placed stay out of the roll-up and come back as `uncategorised`; a caller rule that names "other" on
 * purpose counts as placed.
 */
export function budgetFromText(text: string, opts: { months?: number; rules?: readonly CategoryRule[] } = {}): BudgetFromTextResult {
  const parsed = parseStatementTextDetailed(text);
  const proposed = categorise(parsed.lines, opts.rules);
  const monthsSeen = new Set(proposed.map((l) => yearMonth(l.date)).filter((m): m is string => m !== undefined)).size;
  const monthsCovered = opts.months ?? Math.max(1, monthsSeen);
  const groups = rollUpDetailed(proposed.filter((l) => !unplaced(l)), monthsCovered);
  return { lines: groups.map((g) => g.line), groups, proposed, uncategorised: proposed.filter(unplaced), skipped: parsed.skipped, monthsCovered };
}
