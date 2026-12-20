// Rows from several statement files pooled into proposed budget lines (Decision 93). Every row keeps the account it
// came from. Duplicates are removed only within one account across files; a transfer or a card payment is left out
// only when something marks it as one; months and averages are counted account by account. Nothing here writes a
// plan and no model is involved: names the keyword rules cannot place come back for the caller to resolve.

import type { BudgetCategory, BudgetLine } from '@planner/engine';
import { CATEGORY_KEYWORDS, IGNORE_KEYWORDS, normaliseDescription, type CategoryRule } from './budget-from-text.js';
import type { StatementRow } from './csv-columns.js';
import { CATEGORY_LABEL, ESSENTIAL_DEFAULT, SCOPE_DEFAULT } from './defaults.js';

export interface StatementFile {
  /** The file's name: how the reply and the cards refer to it. Unique within one upload. */
  name: string;
  source: 'csv' | 'ofx' | 'pdf';
  rows: StatementRow[];
  /** The OFX account id. */
  accountId?: string;
  /** The last four digits a PDF statement prints. Not an identity: two cards can end alike. */
  lastFour?: string;
  /** A PDF some of whose pages could not be read, as the words for those pages ("11 to 20"). */
  pagesNotRead?: string;
  /** The total purchases a completely read PDF prints. */
  printedPurchases?: number;
  /** The statement's own printed total of payments, when it prints one and every page was read. */
  printedPayments?: number;
}

export interface PoolOptions {
  /** Pairs of file names the household said to count separately although their rows overlap. */
  separate?: ReadonlyArray<readonly [string, string]>;
  /** Categories for merchant names (as `unplacedNames` gave them) the keyword rules could not place. */
  categories?: Readonly<Record<string, BudgetCategory>>;
  rules?: readonly CategoryRule[];
}

export interface PooledRow extends StatementRow {
  file: string;
  /** Index into `accounts`. */
  account: number;
}

export type CardKind = 'monthly' | 'category' | 'single' | 'transfer';

export interface PoolCard {
  kind: CardKind;
  line: BudgetLine;
  sources: PooledRow[];
  /** What the household must know before accepting: pages not read, a printed total the rows miss. */
  notes: string[];
}

export interface AccountJudgement {
  a: string;
  b: string;
  /** Rows equal in date, amount and description in both files: the charges counted once. */
  shared: number;
}

export interface PoolResult {
  cards: PoolCard[];
  /** Each account: the files judged to be it and the distinct months its rows fall in. */
  accounts: { files: string[]; months: number }[];
  /** Pairs of files judged the same account by their rows, each of which the household can undo. */
  judgements: AccountJudgement[];
  rowsRead: number;
  leftOut: { duplicates: number; payments: number; transfers: number; moneyIn: number; statementLines: number };
  /** Normalised merchant names no rule placed (they are in Other): names only, for the one categorising call. */
  unplacedNames: string[];
}

/** A single non-recurring charge this large is its own card. */
export const SINGLE_CHARGE_MIN = 1000;
/** A merchant, or a marked transfer, seen in this many months of an account is a monthly line. */
export const RECURRING_MONTHS = 3;
/** Days apart two rows in different accounts may be and still be the two sides of one movement. */
export const MATCH_DAYS = 5;
/** Equal rows two files must share, and the share of each file's rows in the dates both cover, to be one account. */
export const SAME_ACCOUNT_ROWS = 5;
/** Dollars a completely read PDF's rows may miss its printed total by. */
export const PRINTED_TOTAL_TOLERANCE = 1;

const PAYMENT_WORDS = IGNORE_KEYWORDS.filter((k) => k.includes('payment') || k === 'thank you' || k === 'autopay').filter((k) => !k.startsWith('minimum'));
const STATEMENT_WORDS = IGNORE_KEYWORDS.filter((k) => !PAYMENT_WORDS.includes(k));

const cents = (n: number): number => Math.round(n * 100);
const rowKey = (r: StatementRow): string => `${r.date}|${cents(r.amount)}|${normaliseDescription(r.description)}`;
const merchantKey = (r: StatementRow): string => normaliseDescription(r.description) || r.description.toLowerCase().trim();
const month = (r: StatementRow): string => r.date.slice(0, 7);
const dayNumber = (iso: string): number => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;
const titleCase = (s: string): string => s.replace(/\b\w/g, (c) => c.toUpperCase());
const pairKey = (a: string, b: string): string => (a < b ? `${a}\n${b}` : `${b}\n${a}`);

type Mark = 'payment' | 'transfer' | 'statement' | undefined;

/** What marks a row as not spending: the file's own word for it, or the words in its description. Never its amount. */
export function markOf(r: StatementRow): Mark {
  if (r.kind === 'transfer' || r.kind === 'payment') return r.kind;
  if (r.kind === 'fee' || r.kind === 'interest') return 'statement';
  const d = r.description.toLowerCase();
  if (/\b(transfer|xfer)\b/.test(d)) return 'transfer';
  if (PAYMENT_WORDS.some((k) => d.includes(k))) return 'payment';
  if (STATEMENT_WORDS.some((k) => d.includes(k))) return 'statement';
  return undefined;
}

/** How many rows two files share (equal date, amount and description, each row matched once), and each file's rows in the dates both cover. */
const REFUND_WORDS: readonly string[] = ['return', 'returned', 'refund', 'refunded', 'credit', 'reversal'];

function overlap(a: StatementFile, b: StatementFile): { shared: number; inWindowA: number; inWindowB: number } {
  const counts = new Map<string, number>();
  for (const r of a.rows) counts.set(rowKey(r), (counts.get(rowKey(r)) ?? 0) + 1);
  let shared = 0;
  for (const r of b.rows) {
    const n = counts.get(rowKey(r)) ?? 0;
    if (n > 0) {
      shared++;
      counts.set(rowKey(r), n - 1);
    }
  }
  const dates = (f: StatementFile): string[] => f.rows.map((r) => r.date).sort();
  const da = dates(a);
  const db = dates(b);
  if (da.length === 0 || db.length === 0) return { shared, inWindowA: 0, inWindowB: 0 };
  const from = (da[0] as string) > (db[0] as string) ? (da[0] as string) : (db[0] as string);
  const to = (da[da.length - 1] as string) < (db[db.length - 1] as string) ? (da[da.length - 1] as string) : (db[db.length - 1] as string);
  const within = (ds: string[]): number => ds.filter((d) => d >= from && d <= to).length;
  return { shared, inWindowA: within(da), inWindowB: within(db) };
}

/** Which files are the same account. OFX ids decide when both files have one; otherwise only shared rows do. Two
 *  files known to be different accounts (different ids, different printed digits, or the household saying so) are
 *  never put in one account, whatever a third file shares with each. */
function judgeAccounts(files: readonly StatementFile[], separate: ReadonlySet<string>): { accountOf: number[]; count: number; judgements: AccountJudgement[] } {
  const group = files.map((_, i) => i);
  const members = (g: number): number[] => group.flatMap((x, i) => (x === g ? [i] : []));
  const differ = (i: number, j: number): boolean => {
    const a = files[i] as StatementFile;
    const b = files[j] as StatementFile;
    if (a.accountId !== undefined && b.accountId !== undefined && a.accountId !== b.accountId) return true;
    if (a.lastFour !== undefined && b.lastFour !== undefined && a.lastFour !== b.lastFour) return true;
    return separate.has(pairKey(a.name, b.name));
  };
  const merge = (i: number, j: number): void => {
    const gi = group[i] as number;
    const gj = group[j] as number;
    if (gi === gj) return;
    if (members(gi).some((x) => members(gj).some((y) => differ(x, y)))) return;
    for (const y of members(gj)) group[y] = gi;
  };
  const pairs: [number, number][] = [];
  for (let i = 0; i < files.length; i++) for (let j = i + 1; j < files.length; j++) pairs.push([i, j]);
  // the bank's own id first: it is the strongest word on which files belong together
  for (const [i, j] of pairs) {
    const a = files[i] as StatementFile;
    const b = files[j] as StatementFile;
    if (a.accountId !== undefined && a.accountId === b.accountId) merge(i, j);
  }
  const judgements: AccountJudgement[] = [];
  for (const [i, j] of pairs) {
    const a = files[i] as StatementFile;
    const b = files[j] as StatementFile;
    if (a.accountId !== undefined && b.accountId !== undefined) continue;
    // different printed digits are different accounts; equal digits prove nothing
    if (a.lastFour !== undefined && b.lastFour !== undefined && a.lastFour !== b.lastFour) continue;
    const o = overlap(a, b);
    if (o.shared < SAME_ACCOUNT_ROWS || o.shared * 2 < o.inWindowA || o.shared * 2 < o.inWindowB) continue;
    judgements.push({ a: a.name, b: b.name, shared: o.shared });
    merge(i, j);
  }
  const index = new Map<number, number>();
  const accountOf = files.map((_, i) => {
    const root = group[i] as number;
    if (!index.has(root)) index.set(root, index.size);
    return index.get(root) as number;
  });
  return { accountOf, count: index.size, judgements };
}

/** The same amount in the frequency of a line the plan already has. */
export function inFrequency(amount: number, from: BudgetLine['frequency'], to: BudgetLine['frequency']): number {
  if (from === to) return amount;
  return from === 'monthly' ? amount * 12 : amount / 12;
}

// the whole label: the rest of a category ("Leisure (one-off spending)") is not the household's own Leisure line
const matchLabel = (label: string): string => normaliseDescription(label);

/** The budget line a proposed line would duplicate: same category, same normalised label. The card then changes that
 *  line's amount, put in the frequency the line already has, instead of adding a second line. */
export function existingLineFor(line: BudgetLine, budget: readonly BudgetLine[]): { index: number; amount: number } | null {
  const label = matchLabel(line.label);
  if (label === '') return null;
  const index = budget.findIndex((b) => b.category === line.category && matchLabel(b.label) === label);
  if (index < 0) return null;
  return { index, amount: inFrequency(line.amount, line.frequency, (budget[index] as BudgetLine).frequency) };
}

export function poolStatements(files: readonly StatementFile[], opts: PoolOptions = {}): PoolResult {
  const separate = new Set((opts.separate ?? []).map(([a, b]) => pairKey(a, b)));
  const { accountOf, count, judgements } = judgeAccounts(files, separate);
  const leftOut = { duplicates: 0, payments: 0, transfers: 0, moneyIn: 0, statementLines: 0 };

  // 1. pool account by account, by the files' contents and never their order. A bank id is one charge wherever it
  //    appears. Rows in one file are different charges, so per key the id-less rows of a file are as many charges as
  //    it has beyond the ids of that key it does not carry itself; the file with the most sets the count.
  const pooled: PooledRow[] = [];
  for (let acct = 0; acct < count; acct++) {
    const mine = files.flatMap((f, i) => (accountOf[i] === acct ? [i] : []));
    const keep = files.map((f) => f.rows.map(() => false));
    // An id is matched under ONE key: the first, in sort order, of the keys it appears with in any file. That depends
    // only on content, so which file names an id first changes only the row shown (owner ruling on PR #101, round 2).
    // Known limit, accepted: when one id carries two descriptions and id-less files carry both, the count can exceed
    // the smallest one every file agrees with by a charge.
    const idKeys = new Map<string, string[]>();
    mine.forEach((i) =>
      (files[i] as StatementFile).rows.forEach((r, j) => {
        if (r.id === undefined) return;
        if (!idKeys.has(r.id)) (keep[i] as boolean[])[j] = true;
        idKeys.set(r.id, [...(idKeys.get(r.id) ?? []), rowKey(r)]);
      }),
    );
    const idsOfKey = new Map<string, string[]>();
    for (const [id, keys] of idKeys) {
      const key = [...keys].sort()[0] as string;
      idsOfKey.set(key, [...(idsOfKey.get(key) ?? []), id]);
    }
    const best = new Map<string, { file: number; rows: number[]; n: number }>();
    for (const i of mine) {
      const f = files[i] as StatementFile;
      const carried = new Set(f.rows.flatMap((r) => (r.id === undefined ? [] : [r.id])));
      const idless = new Map<string, number[]>();
      f.rows.forEach((r, j) => {
        if (r.id === undefined) idless.set(rowKey(r), [...(idless.get(rowKey(r)) ?? []), j]);
      });
      for (const [key, rows] of idless) {
        const missing = (idsOfKey.get(key) ?? []).filter((id) => !carried.has(id)).length;
        const n = rows.length - missing;
        if (n > (best.get(key)?.n ?? 0)) best.set(key, { file: i, rows, n });
      }
    }
    for (const { file, rows, n } of best.values()) for (const j of rows.slice(0, n)) (keep[file] as boolean[])[j] = true;
    for (const i of mine) {
      const f = files[i] as StatementFile;
      f.rows.forEach((r, j) => {
        if ((keep[i] as boolean[])[j]) pooled.push({ ...r, file: f.name, account: acct });
        else leftOut.duplicates++;
      });
    }
  }
  const accountMonths = Array.from({ length: count }, (_, a) => Math.max(1, new Set(pooled.filter((r) => r.account === a).map(month)).size));
  const accounts = accountMonths.map((months, a) => ({ files: files.filter((_, i) => accountOf[i] === a).map((f) => f.name), months }));

  // 2. what is not spending. A row leaves only on a mark; equal amounts and near dates prove nothing by themselves.
  const out = new Set<PooledRow>();
  const marks = new Map<PooledRow, Mark>(pooled.map((r) => [r, markOf(r)]));
  /** The other side of a movement: money the other way, equal in amount, in another account, within the days. */
  const otherSide = (r: PooledRow, accept: (o: PooledRow) => boolean): PooledRow | undefined =>
    pooled.find((o) => !out.has(o) && o.account !== r.account && cents(o.amount) === -cents(r.amount) && Math.abs(dayNumber(o.date) - dayNumber(r.date)) <= MATCH_DAYS && accept(o));
  for (const r of pooled) {
    if (marks.get(r) === 'statement') {
      out.add(r);
      leftOut.statementLines++;
    }
  }
  // a marked transfer out matching money in elsewhere; a payment where either side is marked as one
  for (const r of pooled) {
    if (out.has(r) || r.amount <= 0) continue;
    const mark = marks.get(r);
    const match = mark === 'transfer' ? otherSide(r, () => true) : otherSide(r, (o) => mark === 'payment' || marks.get(o) === 'payment');
    if (!match) continue;
    out.add(r);
    out.add(match);
    if (mark === 'transfer') leftOut.transfers += 2;
    else leftOut.payments += 2;
  }
  // money in that is marked: a payment received by a card, a transfer in
  for (const r of pooled) {
    if (out.has(r) || r.amount > 0) continue;
    const mark = marks.get(r);
    if (mark !== 'payment' && mark !== 'transfer') continue;
    out.add(r);
    if (mark === 'payment') leftOut.payments++;
    else leftOut.transfers++;
  }

  const cards: PoolCard[] = [];
  let n = 0;
  const mk = (category: BudgetCategory, label: string, amount: number, frequency: BudgetLine['frequency']): BudgetLine => ({ id: `pool-${++n}`, category, label, amount, frequency, essential: ESSENTIAL_DEFAULT[category], deductible: false, start: null, end: null, scope: SCOPE_DEFAULT[category] });
  const group = <T>(rows: readonly T[], key: (r: T) => string): Map<string, T[]> => {
    const m = new Map<string, T[]>();
    for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
    return m;
  };
  /** A merchant's rows as a monthly figure: its total in each account over that account's months, the accounts added. */
  const monthly = (rows: readonly PooledRow[]): number => [...group(rows, (r) => String(r.account))].reduce((s, [a, rs]) => s + rs.reduce((t, r) => t + r.amount, 0) / (accountMonths[Number(a)] as number), 0);
  const recurs = (rows: readonly PooledRow[]): boolean => [...group(rows, (r) => String(r.account)).values()].some((rs) => new Set(rs.filter((r) => r.amount > 0).map(month)).size >= RECURRING_MONTHS);

  // 3. a marked transfer out with no other side may be rent or support paid by transfer: recurring, its own card
  const transfersOut = pooled.filter((r) => !out.has(r) && r.amount > 0 && marks.get(r) === 'transfer');
  for (const [key, rows] of group(transfersOut, merchantKey)) {
    for (const r of rows) out.add(r);
    if (recurs(rows)) cards.push({ kind: 'transfer', line: mk('other', `${titleCase(key)} (transfer)`, monthly(rows), 'monthly'), sources: rows, notes: [] });
    else leftOut.transfers += rows.length;
  }

  // 4. spending. Money in that is not marked lowers its merchant's total (a refund); a merchant an account only
  //    receives from is not spending at all.
  const table = [...(opts.rules ?? []), ...CATEGORY_KEYWORDS];
  const unplaced = new Set<string>();
  const categoryOf = (key: string, description: string): BudgetCategory => {
    const d = ` ${description.toLowerCase()} `;
    const rule = table.find((t) => t.keywords.some((k) => d.includes(k)));
    if (rule) return rule.category;
    const given = opts.categories?.[key];
    if (given !== undefined) return given;
    // a name is letters; a description that kept a digit may be a date, an amount or an account, and stays here
    if (!/\d/.test(key)) unplaced.add(key);
    return 'other';
  };
  const rest = new Map<BudgetCategory, PooledRow[]>();
  const spending = pooled.filter((r) => !out.has(r));
  // money in from a name an account never pays ("CORNER GROCER RETURN") belongs to the merchant it does pay whose
  // name is the same without the word for a refund
  const paid = new Set(spending.filter((r) => r.amount > 0).map((r) => `${r.account}|${merchantKey(r)}`));
  const merchantOf = (r: PooledRow): string => {
    const key = merchantKey(r);
    if (r.amount >= 0 || paid.has(`${r.account}|${key}`)) return key;
    const bare = key.split(' ').filter((w) => !REFUND_WORDS.includes(w)).join(' ');
    return bare !== '' && paid.has(`${r.account}|${bare}`) ? bare : key;
  };
  for (const [key, all] of group(spending, merchantOf)) {
    const rows: PooledRow[] = [];
    for (const rs of group(all, (r) => String(r.account)).values()) {
      if (rs.reduce((s, r) => s + r.amount, 0) > 0) rows.push(...rs);
      else leftOut.moneyIn += rs.length;
    }
    if (rows.length === 0) continue;
    const category = categoryOf(key, (rows[0] as PooledRow).description);
    if (recurs(rows)) {
      cards.push({ kind: 'monthly', line: mk(category, titleCase(key), monthly(rows), 'monthly'), sources: rows, notes: [] });
      continue;
    }
    // a one-off the household will not repeat can then be rejected on its own; money back from the same merchant
    // comes off its largest such charge, so a refund is never lost in a category's leftover. When the refunds do
    // not fit the single charges, none is its own card: all the merchant's rows go to the category, where they net.
    const singles = rows.filter((r) => r.amount >= SINGLE_CHARGE_MIN).map((r) => ({ amount: r.amount, sources: [r] }));
    const others: PooledRow[] = [];
    let fits = true;
    for (const r of rows) {
      if (r.amount >= SINGLE_CHARGE_MIN) continue;
      const largest = singles.reduce<(typeof singles)[number] | undefined>((a, b) => (a === undefined || b.amount > a.amount ? b : a), undefined);
      if (r.amount >= 0 || largest === undefined) others.push(r);
      else if (largest.amount + r.amount > 0) {
        largest.amount += r.amount;
        largest.sources.push(r);
      } else fits = false;
    }
    if (!fits) {
      rest.set(category, [...(rest.get(category) ?? []), ...rows]);
      continue;
    }
    rest.set(category, [...(rest.get(category) ?? []), ...others]);
    for (const one of singles) cards.push({ kind: 'single', line: mk(category, titleCase(key), one.amount, 'yearly'), sources: one.sources, notes: [] });
  }
  for (const [category, rows] of rest) {
    const yearly = monthly(rows) * 12;
    if (yearly > 0) cards.push({ kind: 'category', line: mk(category, `${CATEGORY_LABEL[category]} (one-off spending)`, yearly, 'yearly'), sources: rows, notes: [] });
  }

  // 5. what a card must say about the files its rows came from
  const fileNotes = new Map<string, string>();
  for (const f of files) {
    if (f.pagesNotRead !== undefined) fileNotes.set(f.name, `Pages ${f.pagesNotRead} of ${f.name} were not read, so this may be too low.`);
    else if (f.printedPurchases !== undefined) {
      const sum = f.rows.filter((r) => r.kind === 'purchase').reduce((s, r) => s + r.amount, 0);
      const diff = cents(sum) - cents(f.printedPurchases);
      if (Math.abs(diff) > PRINTED_TOTAL_TOLERANCE * 100) fileNotes.set(f.name, `The rows read from ${f.name} add up to $${(Math.abs(diff) / 100).toFixed(2)} ${diff < 0 ? 'less' : 'more'} than the total purchases it prints.`);
    }
  }
  for (const c of cards) c.notes = [...new Set(c.sources.map((s) => s.file))].map((f) => fileNotes.get(f)).filter((s): s is string => s !== undefined);

  return { cards, accounts, judgements, rowsRead: files.reduce((s, f) => s + f.rows.length, 0), leftOut, unplacedNames: [...unplaced].sort() };
}
