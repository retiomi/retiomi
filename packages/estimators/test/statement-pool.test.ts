// Decision 93 (criterion 57): rows from several statement files pooled into proposed budget lines.

import type { BudgetLine } from '@planner/engine';
import { describe, expect, it } from 'vitest';
import { existingLineFor, poolStatements, readCsvStatement, type PoolResult, type StatementFile, type StatementRow } from '../src/index.js';

const d = (month: number, day: number): string => `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
const row = (date: string, description: string, amount: number, extra: Partial<StatementRow> = {}): StatementRow => ({ date, description, amount, ...extra });
const months = (n: number, f: (m: number) => StatementRow[]): StatementRow[] => Array.from({ length: n }, (_, i) => f(i + 1)).flat();
const csv = (name: string, rows: StatementRow[]): StatementFile => ({ name, source: 'csv', rows });
const ofx = (name: string, accountId: string, rows: StatementRow[]): StatementFile => ({ name, source: 'ofx', accountId, rows });
const card = (r: PoolResult, label: string) => r.cards.find((c) => c.line.label === label);
const total = (r: PoolResult) => r.cards.reduce((s, c) => s + (c.line.frequency === 'monthly' ? c.line.amount * 12 : c.line.amount), 0);

/** Twelve months of one card: a grocer every month, a cafe twice, a card payment each month and one large charge. */
const cardYear = (): StatementRow[] => [
  ...months(12, (m) => [row(d(m, 3), 'CORNER GROCER #12', 100), row(d(m, 20), 'PAYMENT - THANK YOU', -400)]),
  row(d(2, 9), 'HILL CAFE', 30),
  row(d(5, 9), 'HILL CAFE', 30),
  row(d(7, 14), 'ROOF REPAIR CO', 2400),
];

describe('one account in two files', () => {
  it('a CSV and an OFX file of the same card are judged one account and every shared charge is counted once', () => {
    const rows = cardYear();
    const alone = poolStatements([csv('card.csv', rows)]);
    const both = poolStatements([csv('card.csv', rows), ofx('card.ofx', 'CARD-9', rows.map((r, i) => ({ ...r, id: `F${i}` })))]);
    expect(both.accounts).toEqual([{ files: ['card.csv', 'card.ofx'], months: 12 }]);
    expect(both.judgements).toEqual([{ a: 'card.csv', b: 'card.ofx', shared: rows.length }]);
    expect(both.leftOut.duplicates).toBe(rows.length);
    expect(total(both)).toBeCloseTo(total(alone), 6);
    // a merchant seen in three months is a monthly line at its average; the single large charge is its own card
    expect(card(both, 'Corner Grocer')!.line).toMatchObject({ amount: 100, frequency: 'monthly', category: 'groceries' });
    expect(card(both, 'Roof Repair Co')!).toMatchObject({ kind: 'single', line: { amount: 2400, frequency: 'yearly' } });
    expect(card(both, 'Dining out (one-off spending)')!.line.amount).toBeCloseTo(60, 6);
    // the card payments are left out
    expect(both.leftOut.payments).toBe(12);
    expect(both.cards.some((c) => /payment/i.test(c.line.label))).toBe(false);
  });

  it('two OFX files with the same account id are one account with no judgement to undo, matched by transaction id', () => {
    const a = ofx('jan.ofx', 'ACCT-1', [row(d(1, 3), 'GROCER', 50, { id: 'X1' }), row(d(1, 9), 'CAFE', 5, { id: 'X2' })]);
    const b = ofx('jan-again.ofx', 'ACCT-1', [row(d(1, 3), 'GROCER STORE', 50, { id: 'X1' }), row(d(1, 12), 'CAFE', 6, { id: 'X3' })]);
    const r = poolStatements([a, b]);
    expect(r.accounts).toHaveLength(1);
    expect(r.judgements).toEqual([]);
    expect(r.leftOut.duplicates).toBe(1);
  });

  it('Count them separately restores the charges merged between two files judged the same by their rows', () => {
    const rows = cardYear();
    const files = [csv('a.csv', rows), csv('b.csv', rows)];
    const merged = poolStatements(files);
    const apart = poolStatements(files, { separate: [['b.csv', 'a.csv']] });
    expect(apart.accounts).toHaveLength(2);
    expect(apart.leftOut.duplicates).toBe(0);
    expect(apart.judgements).toEqual(merged.judgements);
    expect(card(apart, 'Corner Grocer')!.line.amount).toBeCloseTo(200, 6);
  });

  it('four shared rows are not enough, and neither are five that are under half of a file', () => {
    const shared = [1, 2, 3, 4].map((i) => row(d(3, i), `SHOP ${'abcd'[i - 1]}`, 10 * i));
    expect(poolStatements([csv('a.csv', shared), csv('b.csv', shared)]).accounts).toHaveLength(2);
    const five = [...shared, row(d(3, 5), 'SHOP E', 55)];
    const big = [...five, ...Array.from({ length: 8 }, (_, i) => row(d(3, 5), `OTHER ${'abcdefgh'[i]}`, 7))];
    expect(poolStatements([csv('a.csv', five), csv('b.csv', big)]).accounts).toHaveLength(2);
    expect(poolStatements([csv('a.csv', five), csv('b.csv', five)]).accounts).toHaveLength(1);
  });
});

describe('different accounts', () => {
  it('two accounts each paying the same merchant the same amount on the same day keep both charges', () => {
    const r = poolStatements([ofx('one.ofx', 'A', [row(d(3, 2), 'GROCER', 50, { id: '1' })]), ofx('two.ofx', 'B', [row(d(3, 2), 'GROCER', 50, { id: '1' })])]);
    expect(r.accounts).toHaveLength(2);
    expect(r.leftOut.duplicates).toBe(0);
    expect(r.cards.flatMap((c) => c.sources)).toHaveLength(2);
  });

  it('two PDFs with equal account digits whose rows do not overlap stay two accounts; two equal rows in one file are two charges', () => {
    const a: StatementFile = { name: 'a.pdf', source: 'pdf', lastFour: '4242', rows: [row(d(3, 2), 'GROCER', 50, { kind: 'purchase' }), row(d(3, 2), 'GROCER', 50, { kind: 'purchase' })] };
    const b: StatementFile = { name: 'b.pdf', source: 'pdf', lastFour: '4242', rows: [row(d(4, 2), 'GROCER', 50, { kind: 'purchase' })] };
    const r = poolStatements([a, b]);
    expect(r.accounts).toHaveLength(2);
    expect(r.cards.flatMap((c) => c.sources)).toHaveLength(3);
  });

  it('months and averages are counted per account: a $100 subscription in three months of one account is $100 a month, not $25', () => {
    const cardFile = csv('card.csv', months(12, (m) => [row(d(m, 3), 'CORNER GROCER', 200)]));
    const checking = csv('checking.csv', months(3, (m) => [row(d(m, 5), 'NEWS SUBSCRIPTION', 100)]));
    const r = poolStatements([cardFile, checking]);
    expect(r.accounts.map((a) => a.months)).toEqual([12, 3]);
    expect(card(r, 'News Subscription')!.line).toMatchObject({ amount: 100, frequency: 'monthly' });
    expect(card(r, 'Corner Grocer')!.line.amount).toBe(200);
  });
});

describe('transfers and payments leave only on a mark', () => {
  const checking = (rows: StatementRow[]) => ofx('checking.ofx', 'CHK', rows);
  const savings = (rows: StatementRow[]) => ofx('savings.ofx', 'SAV', rows);

  it('a marked transfer matched by an equal credit in another uploaded account is left out with it', () => {
    const r = poolStatements([checking([row(d(3, 2), 'TO SAVINGS', 2000, { kind: 'transfer' })]), savings([row(d(3, 4), 'FROM CHECKING', -2000)])]);
    expect(r.cards).toEqual([]);
    expect(r.leftOut.transfers).toBe(2);
  });

  it('an unmarked rent debit beside an unrelated equal refund in another account stays spending', () => {
    const r = poolStatements([checking([row(d(3, 2), 'OAK STREET RENTALS', 2000)]), savings([row(d(3, 4), 'TAX REFUND', -2000)])]);
    expect(r.cards).toHaveLength(1);
    expect(r.cards[0]!).toMatchObject({ kind: 'single', line: { amount: 2000 } });
    expect(r.leftOut.moneyIn).toBe(1);
  });

  it('"PAYMENT TO SAVINGS" with no marker is kept as spending; the words transfer or xfer mark a row', () => {
    const r = poolStatements([checking([row(d(3, 2), 'PAYMENT TO SAVINGS', 300), row(d(3, 3), 'ONLINE XFER 99', 40), row(d(3, 4), 'Transfer to J', 50)])]);
    expect(r.cards.flatMap((c) => c.sources.map((s) => s.description))).toEqual(['PAYMENT TO SAVINGS']);
    expect(r.leftOut.transfers).toBe(2);
  });

  it('an unmatched marked transfer seen in three months is proposed as its own card; a single one is left out and counted', () => {
    const r = poolStatements([checking([...months(3, (m) => [row(d(m, 1), 'LANDLORD', 1500, { kind: 'transfer' })]), row(d(2, 9), 'ONE OFF', 75, { kind: 'transfer' })])]);
    expect(r.cards).toHaveLength(1);
    expect(r.cards[0]!).toMatchObject({ kind: 'transfer', line: { label: 'Landlord (transfer)', amount: 1500, frequency: 'monthly', category: 'other' } });
    expect(r.leftOut.transfers).toBe(1);
  });

  it('a card payment is left out when either side is marked: the unmarked debit in checking goes with the marked credit on the card', () => {
    const cardFile = ofx('card.ofx', 'CARD', [row(d(3, 10), 'PAYMENT RECEIVED', -640, { kind: 'payment' }), row(d(3, 2), 'GROCER', 640)]);
    const r = poolStatements([checking([row(d(3, 8), 'CARD COMPANY EPAY', 640)]), cardFile]);
    expect(r.leftOut.payments).toBe(2);
    expect(r.cards.flatMap((c) => c.sources.map((s) => s.description))).toEqual(['GROCER']);
  });

  it('a marked payment out with no other side is a bill paid: spending', () => {
    const r = poolStatements([checking([row(d(3, 8), 'CITY WATER', 80, { kind: 'payment' })])]);
    expect(r.cards).toHaveLength(1);
  });
});

describe('refunds, money in and reading a file the other way', () => {
  it('a refund lowers its merchant; a merchant an account only receives from is not spending', () => {
    const r = poolStatements([csv('a.csv', [row(d(3, 2), 'SHOE SHOP', 120), row(d(3, 9), 'SHOE SHOP', -20), row(d(3, 15), 'EMPLOYER PAYROLL', -3000)])]);
    expect(total(r)).toBeCloseTo(100 * 12, 6);
    expect(r.leftOut.moneyIn).toBe(1);
  });

  it('a $100 purchase and two $20 refunds: read the other way gives $60 of spending', () => {
    const text = 'Date,Description,Amount\n2026-03-02,SHOE SHOP,100.00\n2026-03-03,SHOE SHOP,-20.00\n2026-03-04,SHOE SHOP,-20.00';
    const spending = (flip: boolean) => {
      const read = readCsvStatement(text, { flip });
      if (!read.ok) throw new Error(read.reason);
      return poolStatements([csv('a.csv', read.rows)]).cards.flatMap((c) => c.sources).reduce((s, x) => s + x.amount, 0);
    };
    expect(spending(false)).toBe(0);
    expect(spending(true)).toBe(60);
  });

  it('$1,000.00 once is its own card; $999.99 once is folded into its category', () => {
    const r = poolStatements([csv('a.csv', [row(d(3, 2), 'CITY DENTAL', 1000), row(d(3, 9), 'HILL CLINIC', 999.99)])]);
    expect(card(r, 'City Dental')!.kind).toBe('single');
    expect(card(r, 'Healthcare (one-off spending)')!.sources.map((s) => s.description)).toEqual(['HILL CLINIC']);
  });

  it('interest and fee lines of the statement itself are left out', () => {
    const r = poolStatements([{ name: 'a.pdf', source: 'pdf', rows: [row(d(3, 2), 'GROCER', 50, { kind: 'purchase' }), row(d(3, 28), 'PURCHASE INTEREST', 12, { kind: 'interest' }), row(d(3, 28), 'LATE FEE', 25)] }]);
    expect(r.leftOut.statementLines).toBe(2);
    expect(r.cards).toHaveLength(1);
  });
});

describe('names the rules cannot place', () => {
  it('come back as names only, sit in Other, and take the category the caller gives', () => {
    const files = [csv('a.csv', [row(d(3, 2), 'ZORBLAT 4471 REF 99', 40), row(d(3, 3), 'CORNER GROCER', 10)])];
    const r = poolStatements(files);
    expect(r.unplacedNames).toEqual(['zorblat ref']);
    expect(r.unplacedNames.join(' ')).not.toMatch(/\d/);
    expect(card(r, 'Other (one-off spending)')!.sources).toHaveLength(1);
    const placed = poolStatements(files, { categories: { 'zorblat ref': 'leisure' } });
    expect(placed.unplacedNames).toEqual([]);
    expect(card(placed, 'Leisure (one-off spending)')!.sources).toHaveLength(1);
  });
});

describe('what a card says about its files', () => {
  const pdf = (extra: Partial<StatementFile>): StatementFile => ({ name: 'march.pdf', source: 'pdf', rows: [row(d(3, 2), 'GROCER', 2310.55, { kind: 'purchase' }), row(d(3, 20), 'PAYMENT', -500, { kind: 'payment' })], ...extra });

  it('a completely read PDF whose rows miss its printed purchases by more than $1 marks its cards with the difference', () => {
    const off = poolStatements([pdf({ printedPurchases: 2410.55 })]);
    expect(off.cards[0]!.notes).toEqual(['The rows read from march.pdf add up to $100.00 less than the total purchases it prints.']);
    expect(poolStatements([pdf({ printedPurchases: 2311.05 })]).cards[0]!.notes).toEqual([]);
  });

  it('an incomplete PDF names the pages not read on every card with one of its rows, and its total is not checked', () => {
    const r = poolStatements([pdf({ pagesNotRead: '11 to 20', printedPurchases: 9999 }), csv('other.csv', [row(d(3, 5), 'HILL CAFE', 5)])]);
    expect(card(r, 'Grocer')!.notes).toEqual(['Pages 11 to 20 of march.pdf were not read, so this may be too low.']);
    expect(card(r, 'Dining out (one-off spending)')!.notes).toEqual([]);
  });
});

describe('existingLineFor', () => {
  const line = (over: Partial<BudgetLine>): BudgetLine => ({ id: 'b1', category: 'groceries', label: 'Groceries', amount: 9600, frequency: 'yearly', essential: true, deductible: false, start: null, end: null, scope: 'follows-me', ...over });

  it('a proposed line matching an existing one in the same category gives that line and the amount in its own frequency', () => {
    expect(existingLineFor(line({ id: 'p', label: 'groceries', amount: 850, frequency: 'monthly' }), [line({})])).toEqual({ index: 0, amount: 10200 });
    expect(existingLineFor(line({ id: 'p', label: 'Corner Grocer', amount: 100, frequency: 'monthly' }), [line({}), line({ id: 'b2', label: 'Corner grocer #2', amount: 900, frequency: 'yearly' })])).toEqual({ index: 1, amount: 1200 });
    // the rest of a category matches the line an earlier upload added for it, in that line's frequency
    expect(existingLineFor(line({ id: 'p', label: 'Groceries (one-off spending)', amount: 1200, frequency: 'yearly' }), [line({}), line({ id: 'b2', label: 'Groceries (one-off spending)', frequency: 'monthly', amount: 50 })])).toEqual({ index: 1, amount: 100 });
  });

  it("the rest of a category is not the household's own line for that category", () => {
    expect(existingLineFor(line({ id: 'p', label: 'Groceries (one-off spending)', amount: 120, frequency: 'yearly' }), [line({ frequency: 'monthly', amount: 1400 })])).toBeNull();
  });

  it('a different category or label is no match', () => {
    expect(existingLineFor(line({ label: 'Groceries', category: 'dining' }), [line({})])).toBeNull();
    expect(existingLineFor(line({ label: 'Corner Grocer' }), [line({})])).toBeNull();
  });
});

describe('review round 1', () => {
  const shared = Array.from({ length: 5 }, (_, i) => row(d(3, i + 1), 'GROCER', 84.1));

  it('two files known to be different accounts are never merged through a third that overlaps both', () => {
    const r = poolStatements([ofx('one.ofx', 'A', shared), ofx('two.ofx', 'B', shared), csv('card.csv', shared)]);
    expect(r.accounts.length).toBe(2);
    expect(r.accounts.find((a) => a.files.includes('one.ofx'))!.files).not.toContain('two.ofx');
    // the CSV joins one of them; the other account's five charges are counted as well
    expect(r.cards.flatMap((c) => c.sources).reduce((t, x) => t + x.amount, 0)).toBeCloseTo(841, 6);
  });

  it('Count them separately holds when a third file overlaps both', () => {
    const files = [csv('a.csv', shared), csv('b.csv', shared), csv('c.csv', shared)];
    expect(poolStatements(files).accounts.length).toBe(1);
    const r = poolStatements(files, { separate: [['a.csv', 'b.csv']] });
    const of = (name: string) => r.accounts.findIndex((a) => a.files.includes(name));
    expect(of('a.csv')).not.toBe(of('b.csv'));
  });

  it("a refund comes off its merchant's own single charge", () => {
    const r = poolStatements([csv('a.csv', [row(d(3, 1), 'SHOE SHOP', 1000), row(d(3, 9), 'SHOE SHOP', -20)])]);
    expect(r.cards).toHaveLength(1);
    expect(r.cards[0]).toMatchObject({ kind: 'single', line: { amount: 980, frequency: 'yearly' } });
    expect(r.cards[0]!.sources).toHaveLength(2);
  });

  it('a description that is only digits is never offered for the names call', () => {
    const r = poolStatements([csv('a.csv', [row(d(3, 2), '2026-03-02 84.10', 84.1), row(d(3, 3), 'ZORBLAT', 5)])]);
    expect(r.unplacedNames).toEqual(['zorblat']);
    expect(r.cards.flatMap((c) => c.sources)).toHaveLength(2);
  });
});

describe('review round 2', () => {
  it("a refund whose description adds 'return' to the merchant's name lowers that merchant", () => {
    const r = poolStatements([csv('a.csv', [row(d(3, 2), 'CORNER GROCER 114', 84.1), row(d(3, 9), 'CORNER GROCER 114 RETURN', -12.5), row(d(3, 12), 'UNKNOWN SENDER REFUND', -40)])]);
    expect(total(r)).toBeCloseTo((84.1 - 12.5) * 12, 6);
    // money in that matches no merchant is still left out, and counted
    expect(r.leftOut.moneyIn).toBe(1);
  });

  it("refunds that do not fit a merchant's single charges put all its rows in the category line", () => {
    const r = poolStatements([csv('a.csv', [row(d(3, 1), 'SHOE SHOP', 1000), row(d(3, 2), 'SHOE SHOP', 999.99), row(d(3, 3), 'SHOE SHOP', -1200)])]);
    expect(r.cards.every((c) => c.kind === 'category')).toBe(true);
    expect(r.cards.flatMap((c) => c.sources).reduce((s, x) => s + x.amount, 0)).toBeCloseTo(799.99, 6);
  });

  it('two rows of one account with different bank ids are two charges; the same id, or an equal row from a file without ids, is one', () => {
    const one = (id: string) => row(d(3, 2), 'GROCER', 50, { id });
    expect(poolStatements([ofx('0.ofx', 'A', [one('X1')]), ofx('1.ofx', 'A', [one('X2')])]).leftOut.duplicates).toBe(0);
    expect(poolStatements([ofx('0.ofx', 'A', [one('X1')]), ofx('1.ofx', 'A', [one('X1')])]).leftOut.duplicates).toBe(1);
  });
});

describe('file order (#18)', () => {
  const orders = <T>(xs: readonly T[]): T[][] => (xs.length <= 1 ? [[...xs]] : xs.flatMap((x, i) => orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest])));
  const grocer = (extra: Partial<StatementRow> = {}) => row(d(3, 2), 'GROCER', 50, extra);
  const sum = (r: PoolResult) => r.cards.flatMap((c) => c.sources).reduce((s, x) => s + x.amount, 0);
  const a = ofx('a.ofx', 'A', [grocer({ id: 'X1' })]);
  const b = ofx('b.ofx', 'A', [grocer({ id: 'X2' })]);
  const c = ofx('c.ofx', 'A', [grocer(), grocer()]);
  const dd = ofx('d.ofx', 'A', [grocer()]);

  it('two id rows and a file holding both rows without ids are $100 in every order; so is one id-less row with the two id rows', () => {
    for (const files of orders([a, b, c])) {
      const r = poolStatements(files);
      expect(sum(r)).toBe(100);
      expect(r.leftOut.duplicates).toBe(2);
    }
    for (const files of orders([dd, a, b])) {
      const r = poolStatements(files);
      expect(sum(r)).toBe(100);
      expect(r.leftOut.duplicates).toBe(1);
    }
  });

  it('no file order changes the total kept or the duplicates', () => {
    const rows = cardYear();
    const sets: StatementFile[][] = [
      [a, b, c],
      [ofx('mixed.ofx', 'A', [grocer({ id: 'X1' }), grocer()]), a],
      [csv('card.csv', rows), ofx('card.ofx', 'CARD-9', rows.map((r, i) => ({ ...r, id: `F${i}` })))],
      [ofx('twice.ofx', 'A', [grocer(), grocer()]), ofx('once.ofx', 'A', [grocer()])],
    ];
    for (const set of sets) {
      const results = orders(set).map((files) => poolStatements(files));
      for (const r of results) {
        expect(total(r)).toBeCloseTo(total(results[0]!), 6);
        expect(r.leftOut.duplicates).toBe(results[0]!.leftOut.duplicates);
      }
    }
    const pair = orders(sets[2]!).map((files) => poolStatements(files));
    for (const r of pair) {
      expect(r.leftOut.duplicates).toBe(27);
      expect(r.rowsRead - r.leftOut.duplicates).toBe(27);
    }
    for (const files of orders(sets[3]!)) {
      const r = poolStatements(files);
      expect(r.rowsRead - r.leftOut.duplicates).toBe(2);
      expect(r.leftOut.duplicates).toBe(1);
    }
  });

  it('an id row and an equal row with no id in the same file are two charges', () => {
    const mixed = ofx('mixed.ofx', 'A', [grocer({ id: 'X1' }), grocer()]);
    const alone = poolStatements([mixed]);
    expect(sum(alone)).toBe(100);
    expect(alone.leftOut.duplicates).toBe(0);
    for (const files of orders([mixed, a])) {
      const r = poolStatements(files);
      expect(sum(r)).toBe(100);
      expect(r.leftOut.duplicates).toBe(1);
    }
  });
});

describe('an id under two descriptions (#18, review round 1)', () => {
  it('an id-less row equal to either description is the same charge, in every order', () => {
    const row = (id: string | undefined, description: string): StatementRow => ({ date: '2026-03-02', description, amount: 50, ...(id === undefined ? {} : { id }) });
    const f = (name: string, rows: StatementRow[]) => ofx(name, 'A', rows);
    const a = f('a', [row('X1', 'GROCER')]);
    const b = f('b', [row('X1', 'GROCER STORE')]);
    const c = f('c', [row(undefined, 'GROCER')]);
    const orders = [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]];
    for (const files of orders) {
      const r = poolStatements(files);
      expect(r.leftOut.duplicates, files.map((x) => x.name).join('')).toBe(2);
    }
  });
});

describe('one id stands for one id-less row per file (#18, push review)', () => {
  it('an id under two descriptions cancels one of two id-less rows in a file, not both', () => {
    const row = (id: string | undefined, description: string): StatementRow => ({ date: '2026-03-02', description, amount: 50, ...(id === undefined ? {} : { id }) });
    const a = ofx('a', 'A', [row('X1', 'GROCER')]);
    const b = ofx('b', 'A', [row('X1', 'GROCER STORE')]);
    const c = ofx('c', 'A', [row(undefined, 'GROCER'), row(undefined, 'GROCER STORE')]);
    for (const files of [[a, b, c], [c, b, a], [b, c, a]]) {
      // X1 is one charge and c's other row is a second: two kept, two duplicates
      expect(poolStatements(files).leftOut.duplicates, files.map((x) => x.name).join('')).toBe(2);
    }
  });
});


describe('an id with two descriptions is matched under the first in sort order (#18, owner ruling round 2)', () => {
  it('the count is the same in every order, and the accepted limit counts one charge over the minimum', () => {
    const row = (id: string | undefined, description: string): StatementRow => ({ date: '2026-03-02', description, amount: 50, ...(id === undefined ? {} : { id }) });
    const a = ofx('a', 'A', [row('X1', 'GROCER')]);
    const b = ofx('b', 'A', [row('X1', 'GROCER STORE')]);
    const c = ofx('c', 'A', [row(undefined, 'GROCER'), row(undefined, 'GROCER STORE')]);
    const d = ofx('d', 'A', [row(undefined, 'GROCER'), row(undefined, 'GROCER')]);
    const orders = [[a, b, c, d], [d, c, b, a], [b, d, a, c], [c, a, d, b]];
    // X1 is matched under GROCER: c keeps GROCER STORE, d keeps one GROCER. Three charges; two would suffice.
    for (const files of orders) expect(poolStatements(files).leftOut.duplicates, files.map((x) => x.name).join('')).toBe(3);
  });
});
