// Statement files (Decision 93). CSV and OFX files are read by rules on this device and cause no request. A PDF is
// sent through the proxy's statement route, ten pages at a time, to the model the household was shown and agreed
// to. Rows from every file are pooled by @planner/estimators and become the same proposed cards as a pasted
// statement: nothing is written until a card is accepted, and no file is kept.

import { CATEGORY_LABEL, ESSENTIAL_DEFAULT, SCOPE_DEFAULT, existingLineFor, poolStatements, readCsvStatement, readOfx, type PoolCard, type PoolOptions, type PoolResult, type SignReading, type StatementFile, type StatementRow } from '@planner/estimators';
import type { BudgetCategory, BudgetLine, Plan } from '@planner/engine';
import { formatMoney } from '../format/money.js';
import type { PlanStore } from '../state/store.js';
import type { AssistantClient } from './client.js';
import type { AssistantSettings } from './conversation.js';
import { QUOTE_CAP } from './statement.js';

export const MAX_FILES = 5;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const PAGES_PER_RANGE = 10;

export type FileKind = 'csv' | 'ofx' | 'pdf';

export function kindOfFile(name: string): FileKind | null {
  const ext = /\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.toLowerCase();
  if (ext === 'csv') return 'csv';
  if (ext === 'ofx' || ext === 'qfx') return 'ofx';
  if (ext === 'pdf') return 'pdf';
  return null;
}

export interface ChosenFile {
  name: string;
  size: number;
}

/** Which of the chosen files are read and which are refused before any reading: over five, over 10 MB, or not one of the four kinds. */
export function checkFiles<T extends ChosenFile>(files: readonly T[]): { accepted: { file: T; kind: FileKind }[]; refused: { name: string; reason: string }[] } {
  const accepted: { file: T; kind: FileKind }[] = [];
  const refused: { name: string; reason: string }[] = [];
  for (const file of files) {
    const kind = kindOfFile(file.name);
    if (kind === null) refused.push({ name: file.name, reason: 'not a CSV, OFX, QFX or PDF file' });
    else if (file.size > MAX_FILE_BYTES) refused.push({ name: file.name, reason: 'larger than 10 MB' });
    else if (accepted.length >= MAX_FILES) refused.push({ name: file.name, reason: `not read: at most ${MAX_FILES} files at once` });
    else accepted.push({ file, kind });
  }
  return { accepted, refused };
}

export type LocalReading = { ok: true; file: StatementFile; sign?: SignReading } | { ok: false; reason: string };

/** A CSV or OFX file read by rules on this device. `flip` reads a one-amount-column CSV the other way. */
export function readLocalFile(name: string, kind: 'csv' | 'ofx', text: string, flip = false): LocalReading {
  if (kind === 'ofx') {
    const r = readOfx(text);
    if (!r.ok) return { ok: false, reason: r.reason };
    return { ok: true, file: { name, source: 'ofx', rows: r.rows, ...(r.accountId !== undefined ? { accountId: r.accountId } : {}) } };
  }
  const r = readCsvStatement(text, { flip });
  if (!r.ok) return { ok: false, reason: r.columns.length > 0 ? `${r.reason}; the columns found were ${r.columns.join(', ')}` : r.reason };
  return { ok: true, file: { name, source: 'csv', rows: r.rows }, ...(r.sign ? { sign: r.sign } : {}) };
}

/** "Purchases were read as spending (the largest: SHOP, $84.10) and ... as money in." */
export function signSentence(name: string, sign: SignReading): string {
  const spent = sign.spending === 'positive' ? sign.largestPositive : sign.largestNegative;
  const received = sign.spending === 'positive' ? sign.largestNegative : sign.largestPositive;
  return `${name} has one amount column with both signs. The ${sign.spending} amounts were read as spending (the largest is ${spent.description}, ${formatMoney(Math.abs(spent.amount))}) and the others as money in (the largest is ${received.description}, ${formatMoney(Math.abs(received.amount))}).`;
}

// ---- the destination a PDF goes to, and the household's consent to it ----

export interface Destination {
  provider: string;
  model: string;
}

export const sameDestination = (a: Destination | undefined | null, b: Destination | undefined | null): boolean => !!a && !!b && a.provider === b.provider && a.model === b.model;

/** True when the household has not yet confirmed sending a PDF to this provider and model. */
export function consentNeeded(settings: AssistantSettings, destination: Destination): boolean {
  return !sameDestination(settings.statementConsent, destination);
}

export function disclosure(destination: Destination, providerLabel: string): string {
  return `A PDF is sent whole to ${providerLabel}, model ${destination.model}, to be read. This app's server keeps none of it. CSV and OFX files are read on this device and are not sent anywhere; only merchant names the rules cannot place are sent, to be categorised.`;
}

// ---- reading a PDF through the proxy ----

export interface PdfRow {
  date: string;
  description: string;
  amount: number;
  kind: 'purchase' | 'payment' | 'refund' | 'fee' | 'interest' | 'transfer';
}

export interface RangeAnswer {
  rows: PdfRow[];
  account: { lastFour: string } | null;
  period: { from: string; to: string } | null;
  printedTotals: { purchases: number | null; payments: number | null } | null;
  pages: number;
  range: { from: number; to: number };
  complete: boolean;
}

export type RangeOutcome =
  | { kind: 'read'; answer: RangeAnswer }
  /** The range failed (cut off, wrong shape, refused by the provider, timed out): it may be asked once more. */
  | { kind: 'failed-range'; pages?: number }
  /** The file itself is refused: not a PDF, protected, too many pages. */
  | { kind: 'refused'; reason: string }
  | { kind: 'destination-changed'; destination: Destination | null }
  /** The allowance is spent, or the route cannot answer: the remaining PDFs stop. */
  | { kind: 'stopped'; reason: string };

export interface StatementApi {
  readRange(pdfBase64: string, range: number, expected: Destination): Promise<RangeOutcome>;
}

export type PdfReading =
  | { kind: 'read'; file: StatementFile; ranges: number }
  | { kind: 'refused'; reason: string }
  | { kind: 'destination-changed'; destination: Destination | null }
  | { kind: 'stopped'; reason: string };

/** A model's row as the pool reads it: money out positive. The kind decides the side except for a transfer, where the proxy's instruction has the model sign it. */
export function pdfRow(r: PdfRow): StatementRow {
  const size = Math.abs(r.amount);
  const amount = r.kind === 'payment' || r.kind === 'refund' ? -size : r.kind === 'transfer' ? r.amount : size;
  return { date: r.date, description: r.description, amount, kind: r.kind };
}

const pagesWords = (ranges: { from: number; to: number }[]): string => ranges.map((r) => (r.from === r.to ? `${r.from}` : `${r.from} to ${r.to}`)).join(', ');

/**
 * Reads one PDF range by range. A failed range, or one the model says is not complete, is asked once more; failing
 * again it leaves the file incomplete: its rows are still used, the pages not read are named and its printed total
 * is not checked. `onProgress` is told which range is being read.
 */
export async function readPdf(api: StatementApi, name: string, pdfBase64: string, expected: Destination, onProgress: (range: number, of: number | null) => void = () => {}): Promise<PdfReading> {
  const rows: StatementRow[] = [];
  const failed: { from: number; to: number }[] = [];
  let pages: number | null = null;
  let lastFour: string | undefined;
  let purchases: number | null = null;
  let payments: number | null = null;
  const total = (): number | null => (pages === null ? null : Math.ceil(pages / PAGES_PER_RANGE));
  for (let range = 0; total() === null || range < (total() as number); range++) {
    onProgress(range + 1, total());
    let answer: RangeAnswer | null = null;
    // the fullest answer the model itself called incomplete: its rows are used if no complete one comes
    let partial: RangeAnswer | null = null;
    for (let attempt = 0; attempt < 2 && answer === null; attempt++) {
      const out = await api.readRange(pdfBase64, range, expected);
      if (out.kind === 'refused' || out.kind === 'destination-changed' || out.kind === 'stopped') return out;
      if (out.kind === 'failed-range') {
        if (out.pages !== undefined) pages = out.pages;
        continue;
      }
      pages = out.answer.pages;
      // the model's own word that it returned every row; anything else is a failed range, asked once more
      if (out.answer.complete) answer = out.answer;
      else if (partial === null || out.answer.rows.length > partial.rows.length) partial = out.answer;
    }
    if (pages === null) return { kind: 'refused', reason: 'the file could not be read' };
    if (answer === null) {
      failed.push({ from: range * PAGES_PER_RANGE + 1, to: Math.min(pages, (range + 1) * PAGES_PER_RANGE) });
      if (partial !== null) rows.push(...partial.rows.map(pdfRow));
      continue;
    }
    rows.push(...answer.rows.map(pdfRow));
    if (answer.account?.lastFour) lastFour = answer.account.lastFour;
    // each printed total from the first range that prints it
    if (purchases === null) purchases = answer.printedTotals?.purchases ?? null;
    if (payments === null) payments = answer.printedTotals?.payments ?? null;
  }
  if (rows.length === 0) return { kind: 'refused', reason: 'no rows could be read from it; it may be a scan with no text' };
  const file: StatementFile = { name, source: 'pdf', rows, ...(lastFour !== undefined ? { lastFour } : {}) };
  if (failed.length > 0) file.pagesNotRead = pagesWords(failed);
  else {
    if (purchases !== null) file.printedPurchases = purchases;
    if (payments !== null) file.printedPayments = payments;
  }
  return { kind: 'read', file, ranges: total() as number };
}

/** The sentence for each code the statement route refuses a whole file with. */
export const REFUSAL_TEXT: Record<string, string> = {
  'not-a-pdf': 'it is not a PDF the server could read',
  'pdf-protected': 'it is password-protected; save an unprotected copy and add that',
  'too-many-pages': 'it has more than 50 pages',
  'no-such-range': 'the server could not find the pages asked for',
  'statement-calls': 'it needed more reads than one file is allowed',
  request: 'the server refused the request',
};

export interface StatementClientOptions {
  fetch: typeof fetch;
  installId: string;
  ownKey: () => { key: string; provider: string; model?: string } | null;
  baseUrl?: string;
}

/** POST /api/statement. The body is the file, the range and the destination the household was shown; nothing else. */
export function statementApi(o: StatementClientOptions): StatementApi {
  return {
    async readRange(pdfBase64, range, expected) {
      const headers: Record<string, string> = { 'content-type': 'application/json', 'x-install-id': o.installId };
      const own = o.ownKey();
      if (own) {
        headers['x-provider-key'] = own.key;
        headers['x-provider'] = own.provider;
      }
      let res: Response;
      try {
        res = await o.fetch(`${o.baseUrl ?? ''}/api/statement`, { method: 'POST', headers, body: JSON.stringify({ file: { mediaType: 'application/pdf', data: pdfBase64 }, range, expected }) });
      } catch {
        return { kind: 'failed-range' };
      }
      let json: Record<string, unknown> | null = null;
      try {
        const v: unknown = await res.json();
        json = v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
      } catch {
        json = null;
      }
      if (res.ok) return json && Array.isArray(json['rows']) && typeof json['pages'] === 'number' ? { kind: 'read', answer: json as unknown as RangeAnswer } : { kind: 'failed-range' };
      const code = typeof json?.['error'] === 'string' ? (json['error'] as string) : 'unknown';
      if (res.status === 409 && code === 'destination-changed') {
        const provider = json?.['provider'];
        const model = json?.['model'];
        return { kind: 'destination-changed', destination: typeof provider === 'string' && typeof model === 'string' ? { provider, model } : null };
      }
      // the four ways a range fails: cut off, wrong shape, refused, timed out
      if (code.startsWith('range-')) return typeof json?.['pages'] === 'number' ? { kind: 'failed-range', pages: json['pages'] as number } : { kind: 'failed-range' };
      if (code in REFUSAL_TEXT) return { kind: 'refused', reason: REFUSAL_TEXT[code] as string };
      if (res.status === 413) return { kind: 'refused', reason: 'it is too large to send' };
      if (code === 'budget') return { kind: 'stopped', reason: 'the allowance for today is spent' };
      if (code === 'statement-files') return { kind: 'stopped', reason: 'five files are already being read from this browser; try again in half an hour' };
      if (res.status === 503) return { kind: 'stopped', reason: code === 'provider-key' ? 'the model provider refused the key' : code === 'provider-limit' ? 'the model provider account has reached its limit' : 'the assistant is not available on this server' };
      return { kind: 'refused', reason: `the server refused it (${code})` };
    },
  };
}

// ---- categorising the names the rules cannot place ----

export const CATEGORIES = Object.keys(CATEGORY_LABEL) as BudgetCategory[];

export const CATEGORISE_SYSTEM = `You are given a JSON array of merchant names from a household's statements. Reply with one JSON object and nothing else: each name as a key, and as its value the one budget category that fits it best from this list: ${CATEGORIES.join(', ')}. Use "other" when none fits.`;

/** One metered call to the small model carrying the names and nothing else. Any failure leaves every name in Other. */
export async function categoriseNames(client: Pick<AssistantClient, 'beginTurn' | 'complete'>, names: readonly string[]): Promise<{ categories: Record<string, BudgetCategory>; failed: boolean }> {
  if (names.length === 0) return { categories: {}, failed: false };
  try {
    client.beginTurn();
    const res = await client.complete({ tier: 'small', system: CATEGORISE_SYSTEM, messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify(names) }] }] });
    const text = res.message.content.map((p) => (p.type === 'text' ? p.text : '')).join('');
    const parsed: unknown = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    const categories: Record<string, BudgetCategory> = {};
    if (parsed && typeof parsed === 'object') {
      for (const name of names) {
        const c = (parsed as Record<string, unknown>)[name];
        if (typeof c === 'string' && (CATEGORIES as string[]).includes(c) && c !== 'other') categories[name] = c as BudgetCategory;
      }
    }
    return { categories, failed: false };
  } catch {
    return { categories: {}, failed: true };
  }
}

// ---- pooled rows to cards ----

export interface UploadCard {
  title: string;
  /** The proposed line, in the category the household may have changed. */
  line: BudgetLine;
  /** Set when the plan already has this line: the card changes its amount instead of adding a second line. */
  existing: { index: number; label: string; oldAmount: number; newAmount: number; frequency: BudgetLine['frequency'] } | null;
  notes: string[];
  quote: string;
  /** The pooled line this card stands for (the first, when several were joined); the category choice is kept by it. */
  poolIndex: number;
}

const per = (f: BudgetLine['frequency']): string => (f === 'monthly' ? 'a month' : 'a year');

function quoteOf(sources: readonly PoolCard['sources'][number][]): string {
  const joined = sources.map((s) => `${s.date} ${s.description} ${formatMoney(s.amount)} (${s.file})`).join('\n');
  return joined.length <= QUOTE_CAP ? joined : `${joined.slice(0, QUOTE_CAP - 1)}…`;
}

/**
 * One card per pooled line, in the category given for it (the household's dropdown choice), set beside the plan's
 * budget. Pooled lines that match the same existing budget line are one card that changes it to their sum: two cards
 * each setting one figure could not both be accepted.
 */
export function uploadCards(pool: PoolResult, budget: readonly BudgetLine[], categories: Readonly<Record<number, BudgetCategory>>, newId: () => string): UploadCard[] {
  const out: UploadCard[] = [];
  const changing = new Map<number, { card: UploadCard; sources: PoolCard['sources']; shown: number; frequency: BudgetLine['frequency'] | null }>();
  pool.cards.forEach((c, i) => {
    const category = categories[i] ?? c.line.category;
    const label = c.kind === 'category' ? `${CATEGORY_LABEL[category]} (one-off spending)` : c.line.label;
    const line: BudgetLine = { ...c.line, id: newId(), category, label, essential: ESSENTIAL_DEFAULT[category], scope: SCOPE_DEFAULT[category] };
    const match = existingLineFor(line, budget);
    const rowsWord = (n: number): string => `${n} ${n === 1 ? 'row' : 'rows'}`;
    if (!match) {
      const name = c.kind === 'category' || c.kind === 'transfer' ? label : `${label} (${CATEGORY_LABEL[category].toLowerCase()})`;
      out.push({ title: `${name}: about ${formatMoney(line.amount)} ${per(line.frequency)} from ${rowsWord(c.sources.length)}`, line, existing: null, notes: c.notes, quote: quoteOf(c.sources), poolIndex: i });
      return;
    }
    const old = budget[match.index] as BudgetLine;
    const before = changing.get(match.index);
    const sources = [...(before?.sources ?? []), ...c.sources];
    const newAmount = (before?.card.existing?.newAmount ?? 0) + match.amount;
    // what the statements show is said in their own frequency only when every joined line has the same one
    const frequency = before === undefined || before.frequency === line.frequency ? line.frequency : null;
    const shown = (before?.shown ?? 0) + line.amount;
    const same = frequency === null || old.frequency === frequency ? '' : `; the statements show ${formatMoney(shown)} ${per(frequency)}`;
    const card: UploadCard = {
      title: `${old.label}: ${formatMoney(old.amount)} to ${formatMoney(newAmount)} ${per(old.frequency)} from ${rowsWord(sources.length)}${same}`,
      line: before?.card.line ?? line,
      existing: { index: match.index, label: old.label, oldAmount: old.amount, newAmount, frequency: old.frequency },
      notes: [...new Set([...(before?.card.notes ?? []), ...c.notes])],
      quote: quoteOf(sources),
      poolIndex: before?.card.poolIndex ?? i,
    };
    if (before) out[out.indexOf(before.card)] = card;
    else out.push(card);
    changing.set(match.index, { card, sources, shown, frequency });
  });
  return out;
}

/** Proposes the cards: a new line added at the end of the plan's lines when accepted, or a change to an existing line's amount. Returns the card ids. */
export function proposeUploadCards(store: PlanStore, plan: Plan, cards: readonly UploadCard[]): string[] {
  // a new line names the end of the list as it is now; the store places it at the end as it is when accepted
  const next = plan.budget.length;
  return cards.map((c) => {
    const title = c.notes.length > 0 ? `${c.title}. ${c.notes.join(' ')}` : c.title;
    const changes = c.existing ? [{ path: `budget[${c.existing.index}].amount`, label: `${c.existing.label} amount`, old: c.existing.oldAmount, new: c.existing.newAmount }] : [{ path: `budget[${next}]`, label: 'budget line', old: undefined, new: c.line }];
    return store.propose({ planId: plan.id, title, changes, source: { kind: 'estimator', quote: c.quote }, impact: 'low' });
  });
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export interface UploadSummary {
  read: string[];
  refused: { name: string; reason: string }[];
  incomplete: string[];
  /** PDFs not read because the allowance ran out or the route stopped. */
  stopped: number;
  pdfDestination: Destination | null;
  namesLeftInOther: number;
  categoriseFailed: boolean;
}

/** The reply in the conversation: counts only. No row, merchant or amount is in it, since later turns send it to the model. */
export function uploadReply(pool: PoolResult, cards: number, s: UploadSummary): string[] {
  const out: string[] = [];
  const where = s.pdfDestination ? ` CSV and OFX files were read on this device; PDFs were read by ${s.pdfDestination.model}.` : ' They were read on this device and were not sent anywhere.';
  out.push(`I read ${plural(s.read.length, 'statement file')} and ${plural(pool.rowsRead, 'row')}.${where} ${cards === 0 ? 'None of it was spending I could place, so there are no cards.' : `There ${cards === 1 ? 'is 1 card' : `are ${cards} cards`} below to look at, each with the rows that fed it.`}`);
  const l = pool.leftOut;
  const left = [l.duplicates > 0 ? `${plural(l.duplicates, 'row')} already counted from another file of the same account` : '', l.payments > 0 ? plural(l.payments, 'card payment') : '', l.transfers > 0 ? `${plural(l.transfers, 'transfer')} between accounts or seen only once or twice` : '', l.moneyIn > 0 ? `${plural(l.moneyIn, 'row')} of money coming in` : '', l.statementLines > 0 ? plural(l.statementLines, 'interest, fee or balance line') : ''].filter((x) => x !== '');
  if (left.length > 0) out.push(`Left out: ${left.join('; ')}.`);
  const months = pool.accounts.map((a) => a.months);
  if (months.length > 0) {
    const all = months.every((m) => m === months[0]);
    const basis = all ? plural(months[0] as number, 'month') : pool.accounts.map((a) => `${plural(a.months, 'month')} of ${a.files.join(' and ')}`).join(', ');
    out.push(Math.min(...months) < 12 ? `The budget rests on ${basis}, which is less than a year.` : `Months covered: ${basis}.`);
  }
  if (s.refused.length > 0) out.push(`Not read: ${s.refused.map((r) => `${r.name} (${r.reason})`).join('; ')}.`);
  if (s.incomplete.length > 0) out.push(`Only partly read: ${s.incomplete.join(', ')}. Its cards say which pages are missing.`);
  if (s.stopped > 0) out.push(`${plural(s.stopped, 'PDF was', 'PDFs were')} not read because the allowance for today is spent.`);
  if (s.categoriseFailed) out.push('The merchant names I could not place stayed in Other because the categorising call failed.');
  else if (s.namesLeftInOther > 0) out.push(`${plural(s.namesLeftInOther, 'merchant name')} could not be placed and stayed in Other.`);
  return out;
}

export function poolWith(files: readonly StatementFile[], opts: PoolOptions): PoolResult {
  return poolStatements(files, opts);
}
