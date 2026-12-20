// D4 "paste a statement": a parser for common pasted formats, a keyword categoriser and a roll-up into proposed
// BudgetLine[]. Three synthetic statements (CSV, tab-separated, free text) with generic merchant names only.

import { describe, expect, it } from 'vitest';
import { parseStatementText, parseStatementTextDetailed, categorise, rollUp, budgetFromText } from '../src/index.js';

const CSV = `Date,Description,Amount
2026-01-03,CORNER MARKET #112,-84.20
2026-01-09,BLUE CAFE,-12.50
2026-01-15,RIVER ELECTRIC CO,-140.00
2026-01-20,PAYMENT - THANK YOU,1200.00
2026-02-02,CORNER MARKET #112,-91.10
2026-02-11,RIVER ELECTRIC CO,-135.00
2026-02-18,STREAMFLIX SUBSCRIPTION,-15.99
2026-03-04,CORNER MARKET #112,-78.00
2026-03-12,RIVER ELECTRIC CO,-150.00
2026-03-19,STREAMFLIX SUBSCRIPTION,-15.99
2026-03-25,HARBOR HOTEL,-420.00
`;

const TSV = `01/05/2026\tCorner Market 112\t(84.20)
01/22/2026\tTown Pharmacy\t(31.00)
02/06/2026\tCorner Market 112\t(91.10)
02/14/2026\tHome Insurance Mutual\t(210.00)
02/28/2026\tPrevious balance\t1,043.11
03/03/2026\tCorner Market 112\t(78.00)
03/15/2026\tAUTOPAY PAYMENT RECEIVED\t(1,043.11)
`;

const FREE = `Jan 4 2026 Corner Market 112 $84.20
Jan 10 2026 Blue Cafe $9.75
Feb 3 2026 Corner Market 112 $91.10
Feb 20 2026 Sky Airline $380.00
Mar 2 2026 Corner Market 112 $78.00
Mar 9 2026 Blue Cafe $11.25
Mar 31 2026 New balance $654.30
`;

describe('parseStatementText', () => {
  it('parses CSV with a header, flips bank-style negatives to positive spending and drops the payment line', () => {
    const raw = parseStatementText(CSV);
    expect(raw).toHaveLength(10);
    expect(raw[0]).toMatchObject({ date: '2026-01-03', description: 'CORNER MARKET #112', amount: 84.2 });
    expect(raw.some((r) => /THANK YOU/i.test(r.description))).toBe(false);
    for (const r of raw) expect(r.amount).toBeGreaterThan(0);
  });

  it('text with a header row is read by column name: the balance is never the amount (Decision 93)', () => {
    const raw = parseStatementText('Date,Description,Amount,Balance\n2026-03-02,GROCER,-84.10,2915.90\n2026-03-09,CAFE,-4.50,2911.40\n2026-03-10,PAYMENT - THANK YOU,500.00,3411.40');
    expect(raw.map((r) => [r.description, r.amount, r.line])).toEqual([['GROCER', 84.1, 2], ['CAFE', 4.5, 3]]);
  });

  it('text with a header the column reader refuses proposes nothing and says why (Decision 93)', () => {
    const out = parseStatementTextDetailed('Date,Description,Amount,Original Amount\n2026-03-02,GROCER,84.10,90.00');
    expect(out.lines).toHaveLength(0);
    expect(out.skipped.map((s) => s.reason)).toEqual(['header', 'columns unclear: two columns could each be the amount (Amount, Original Amount)']);
  });

  it('text with no header row is still read line by line', () => {
    expect(parseStatementText('2026-03-02,GROCER,84.10')).toHaveLength(1);
  });

  it('parses tab-separated lines with parentheses negatives and US dates, ignoring balance and payment lines', () => {
    const raw = parseStatementText(TSV);
    expect(raw.map((r) => r.description)).toEqual(['Corner Market 112', 'Town Pharmacy', 'Corner Market 112', 'Home Insurance Mutual', 'Corner Market 112']);
    expect(raw[0]).toMatchObject({ date: '2026-01-05', amount: 84.2 });
    expect(raw[3]?.amount).toBe(210);
  });

  it('parses free text with month-name dates and dollar signs', () => {
    const raw = parseStatementText(FREE);
    expect(raw).toHaveLength(6);
    expect(raw[0]).toMatchObject({ date: '2026-01-04', description: 'Corner Market 112', amount: 84.2 });
    expect(raw[3]).toMatchObject({ date: '2026-02-20', description: 'Sky Airline', amount: 380 });
  });

  it('skips lines with no amount and reports them', () => {
    const raw = parseStatementText('hello there\n2026-01-01 Corner Market 12.00\n');
    expect(raw).toHaveLength(1);
    expect(raw[0]?.line).toBe(2);
  });

  it('fails loudly on empty input', () => {
    expect(() => parseStatementText('   \n')).toThrow(/empty/);
  });
});

describe('categorise', () => {
  it('maps generic keywords to categories and leaves the rest as other', () => {
    const lines = categorise(parseStatementText(CSV));
    const cat = (d: string) => lines.find((l) => l.description.startsWith(d))?.category;
    expect(cat('CORNER MARKET')).toBe('groceries');
    expect(cat('BLUE CAFE')).toBe('dining');
    expect(cat('RIVER ELECTRIC')).toBe('utilities');
    expect(cat('STREAMFLIX')).toBe('subscriptions');
    expect(cat('HARBOR HOTEL')).toBe('travel');
    const tsv = categorise(parseStatementText(TSV));
    expect(tsv.find((l) => /Pharmacy/.test(l.description))?.category).toBe('healthcare');
    expect(tsv.find((l) => /Insurance/.test(l.description))?.category).toBe('insurance');
    expect(categorise(parseStatementText(FREE)).find((l) => /Airline/.test(l.description))?.category).toBe('travel');
    expect(categorise([{ date: '2026-01-01', description: 'Mystery Shop', amount: 5, raw: '', line: 1 }])[0]?.category).toBe('other');
  });

  it('accepts caller rules that take precedence', () => {
    const out = categorise([{ date: '2026-01-01', description: 'Corner Market', amount: 5, raw: '', line: 1 }], [{ category: 'gifts', keywords: ['corner market'] }]);
    expect(out[0]?.category).toBe('gifts');
    expect(out[0]?.matchedKeyword).toBe('corner market');
  });
});

describe('rollUp', () => {
  it('detects a merchant seen in three distinct months as a monthly line and rolls the rest into yearly lines by category', () => {
    const lines = rollUp(categorise(parseStatementText(CSV)), 3);
    const market = lines.find((l) => /corner market/i.test(l.label));
    expect(market?.frequency).toBe('monthly');
    expect(market?.amount).toBeCloseTo((84.2 + 91.1 + 78) / 3, 6);
    expect(market?.category).toBe('groceries');
    expect(market?.scope).toBe('follows-me');
    expect(market?.essential).toBe(true);
    const electric = lines.find((l) => /river electric/i.test(l.label));
    expect(electric?.frequency).toBe('monthly');
    expect(electric?.scope).toBe('home');
    // Streamflix: two months only -> not recurring; rolled into the subscriptions yearly line.
    const subs = lines.find((l) => l.category === 'subscriptions');
    expect(subs?.frequency).toBe('yearly');
    expect(subs?.amount).toBeCloseTo((15.99 * 2) * (12 / 3), 6);
    expect(subs?.scope).toBe('everywhere');
    const travel = lines.find((l) => l.category === 'travel');
    expect(travel?.frequency).toBe('yearly');
    expect(travel?.amount).toBeCloseTo(420 * 4, 6);
    expect(travel?.essential).toBe(false);
    for (const l of lines) {
      expect(l.id).toMatch(/^roll-/);
      expect(l.start).toBeNull();
      expect(l.deductible).toBe(false);
    }
  });

  it('collapses the same charge seen on two cards', () => {
    const a = categorise(parseStatementText(CSV));
    const b = categorise(parseStatementText(TSV));
    const lines = rollUp([...a, ...b], 3);
    const market = lines.find((l) => /corner market/i.test(l.label));
    // CSV dates 03/02/04 and TSV dates 05/06/03 differ, so nothing collapses here; the single merchant line sums both cards.
    expect(market?.amount).toBeCloseTo((84.2 + 91.1 + 78 + 84.2 + 91.1 + 78) / 3, 6);
    const dup = rollUp([...a, ...a], 3);
    const marketDup = dup.find((l) => /corner market/i.test(l.label));
    expect(marketDup?.amount).toBeCloseTo((84.2 + 91.1 + 78) / 3, 6);
  });

  it('normalises store numbers and case so the same merchant groups across statements', () => {
    const lines = rollUp(categorise([...parseStatementText(CSV), ...parseStatementText(FREE)]), 3);
    expect(lines.filter((l) => /corner market/i.test(l.label))).toHaveLength(1);
  });

  it('rejects months < 1', () => {
    expect(() => rollUp([], 0)).toThrow(/months/);
  });
});

describe('budgetFromText', () => {
  it('runs parse -> categorise -> rollUp and returns proposals with the months covered', () => {
    const out = budgetFromText(FREE);
    expect(out.monthsCovered).toBe(3);
    expect(out.lines.find((l) => /corner market/i.test(l.label))?.frequency).toBe('monthly');
    expect(out.skipped.some((s) => /New balance/.test(s.raw))).toBe(true);
    expect(out.lines.find((l) => l.category === 'travel')?.amount).toBeCloseTo(380 * 4, 6);
  });
});

describe('budgetFromText: uncategorised lines and sources', () => {
  const MIXED = `2026-01-03,CORNER MARKET #112,-84.20
2026-01-09,MYSTERY SHOP,-40.00
2026-02-02,CORNER MARKET #112,-91.10
2026-02-11,RIVER ELECTRIC CO,-135.00
2026-03-04,CORNER MARKET #112,-78.00
2026-03-12,RIVER ELECTRIC CO,-150.00
2026-03-19,PAYMENT - THANK YOU,500.00
`;

  it('keeps lines no keyword placed out of the roll-up and lists them for the household to name', () => {
    const out = budgetFromText(MIXED);
    expect(out.uncategorised.map((l) => [l.description, l.amount])).toEqual([['MYSTERY SHOP', 40]]);
    expect(out.lines.some((l) => l.category === 'other')).toBe(false);
    expect(out.lines.map((l) => l.category).sort()).toEqual(['groceries', 'utilities']);
    // the proposed list still carries every parsed line, the unplaced one as "other"
    expect(out.proposed).toHaveLength(6);
    expect(out.proposed.find((l) => l.description === 'MYSTERY SHOP')?.category).toBe('other');
  });

  it('names the raw lines that fed each rolled-up line', () => {
    const out = budgetFromText(MIXED);
    expect(out.groups.map((g) => g.line)).toEqual(out.lines);
    const market = out.groups.find((g) => /corner market/i.test(g.line.label));
    expect(market?.sources.map((s) => s.line)).toEqual([1, 3, 5]);
    expect(market?.sources.every((s) => s.raw.includes('CORNER MARKET'))).toBe(true);
    // two months only: the electric lines roll into the utilities yearly line, which names both of them
    const utilities = out.groups.find((g) => g.line.category === 'utilities');
    expect(utilities?.line.label).toBe('Utilities (one-off spending)');
    expect(utilities?.line.frequency).toBe('yearly');
    expect(utilities?.sources.map((s) => s.line)).toEqual([4, 6]);
  });

  it('a caller rule that places a line as "other" on purpose keeps it in the roll-up', () => {
    const out = budgetFromText(MIXED, { rules: [{ category: 'other', keywords: ['mystery'] }] });
    expect(out.uncategorised).toHaveLength(0);
    expect(out.lines.some((l) => l.category === 'other')).toBe(true);
  });

  it('a statement of only ignored lines yields no cards and no uncategorised lines', () => {
    const out = budgetFromText('2026-01-20,PAYMENT - THANK YOU,1200.00\n2026-01-31,NEW BALANCE,650.00\n');
    expect(out.lines).toEqual([]);
    expect(out.uncategorised).toEqual([]);
    expect(out.skipped).toHaveLength(2);
  });
});
