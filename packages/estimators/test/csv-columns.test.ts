// Decision 93 (criterion 57): a statement CSV is read by its header, never by position.

import { describe, expect, it } from 'vitest';
import { readCsvStatement } from '../src/index.js';

const ok = (text: string, flip = false) => {
  const r = readCsvStatement(text, { flip });
  if (!r.ok) throw new Error(`refused: ${r.reason}`);
  return r;
};

describe('readCsvStatement', () => {
  it('reads the amount column by name and never the balance', () => {
    const r = ok('Date,Description,Amount,Balance\n2026-03-02,GROCER,-84.10,2915.90\n2026-03-03,CAFE,-4.50,2911.40');
    expect(r.rows).toEqual([
      { date: '2026-03-02', description: 'GROCER', amount: 84.1 },
      { date: '2026-03-03', description: 'CAFE', amount: 4.5 },
    ]);
    expect(r.sign).toBeUndefined();
  });

  it('places columns by name whatever their order, and joins several description columns', () => {
    const r = ok('Balance,Amount,Memo,Payee,Posted Date,Transaction Date\n100.00,12.00,ref 9,CORNER SHOP,03/05/2026,03/04/2026');
    expect(r.rows).toEqual([{ date: '2026-03-04', description: 'CORNER SHOP ref 9', amount: 12 }]);
  });

  it('reads a debit and credit pair: debits are spending, credits are money in', () => {
    const r = ok('Date,Description,Debit,Credit\n2026-03-02,GROCER,84.10,\n2026-03-05,REFUND SHOP,,500.00');
    expect(r.rows.map((x) => x.amount)).toEqual([84.1, -500]);
  });

  it('refuses a file with no header row', () => {
    expect(readCsvStatement('2026-03-02,GROCER,84.10\n2026-03-03,CAFE,4.50')).toEqual({ ok: false, reason: 'no header row', columns: [] });
  });

  it('refuses two columns that could each be the amount, naming the columns it found', () => {
    const r = readCsvStatement('Date,Description,Amount,Original Amount\n2026-03-02,GROCER,84.10,90.00');
    expect(r).toEqual({ ok: false, reason: 'two columns could each be the amount (Amount, Original Amount)', columns: ['Date', 'Description', 'Amount', 'Original Amount'] });
  });

  it('refuses a header with no date, no description, or no amount, each with its reason', () => {
    expect(readCsvStatement('Description,Amount\nGROCER,84.10')).toMatchObject({ ok: false, reason: 'no date column' });
    expect(readCsvStatement('Date,Amount\n2026-03-02,84.10')).toMatchObject({ ok: false, reason: 'no description column' });
    expect(readCsvStatement('Date,Description,Balance\n2026-03-02,GROCER,84.10')).toMatchObject({ ok: false, reason: 'no amount column and no debit and credit pair', columns: ['Date', 'Description', 'Balance'] });
    expect(readCsvStatement('Date,Description,Amount,Debit\n2026-03-02,GROCER,84.10,84.10')).toMatchObject({ ok: false });
  });

  it('one amount column with both signs: the sign most rows have is spending, and the reading says so', () => {
    const rows = Array.from({ length: 40 }, (_, i) => `2026-03-${String((i % 28) + 1).padStart(2, '0')},SHOP ${i},-${10 + i}.00`);
    const text = ['Date,Description,Amount', ...rows, '2026-03-05,PAYROLL,3000.00', '2026-03-06,REFUND,20.00', '2026-03-07,REFUND,5.00'].join('\n');
    const r = ok(text);
    expect(r.rows.filter((x) => x.amount > 0)).toHaveLength(40);
    expect(r.sign).toEqual({ spending: 'negative', largestPositive: { description: 'PAYROLL', amount: 3000 }, largestNegative: { description: 'SHOP 39', amount: -49 } });
    const flipped = ok(text, true);
    expect(flipped.rows.filter((x) => x.amount > 0)).toHaveLength(3);
    expect(flipped.sign!.spending).toBe('positive');
  });

  it('a $100 purchase and two $20 refunds: read the other way gives $60 of spending', () => {
    const text = 'Date,Description,Amount\n2026-03-02,SHOP,100.00\n2026-03-03,SHOP,-20.00\n2026-03-04,SHOP,-20.00';
    const spend = (flip: boolean) => ok(text, flip).rows.filter((x) => x.amount > 0).reduce((s, x) => s + x.amount, 0);
    // two of three rows are negative, so that sign is read as spending first
    expect(ok(text).sign!.spending).toBe('negative');
    expect(spend(false)).toBe(40);
    expect(spend(true)).toBe(100);
  });

  it('a file of one sign is all spending and carries no sign note', () => {
    const r = ok('Date,Description,Amount\n2026-03-02,SHOP,-10.00\n2026-03-03,SHOP,-20.00');
    expect(r.rows.map((x) => x.amount)).toEqual([10, 20]);
    expect(r.sign).toBeUndefined();
  });

  it('reads quoted fields with commas and tab-separated text, and counts lines it could not read', () => {
    const r = ok('Date,Description,Amount\n2026-03-02,"SHOP, THE","1,234.50"\nnot a row at all\n');
    expect(r.rows).toEqual([{ date: '2026-03-02', description: 'SHOP, THE', amount: 1234.5 }]);
    expect(r.skipped).toBe(1);
    expect(ok('Date\tDescription\tAmount\n2026-03-02\tSHOP\t5.00').rows).toHaveLength(1);
  });
});
