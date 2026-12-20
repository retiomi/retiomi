// Criterion 1: the engine reproduces a hand-built ledger within 1% per year, over 10 and 40 years.
// The ledger below is the spreadsheet: every cell is an explicit formula over the fixture's inputs.

import { describe, expect, it } from 'vitest';
import { runProjection } from '../src/index.js';
import { simpleHousehold } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

interface LedgerYear {
  year: number;
  expenses: number;
  tax: number;
  savings: number; // taxable + cash at year end
}

function bracketTax(taxable: number, brackets: [number | null, number][], index: number): number {
  let tax = 0;
  let lower = 0;
  for (const [upTo, rate] of brackets) {
    const upper = upTo === null ? Infinity : upTo * index;
    if (taxable <= lower) break;
    tax += (Math.min(taxable, upper) - lower) * (rate / 100);
    lower = upper;
  }
  return tax;
}

// Fixture tables for a single filer (half of the married-joint figures in fixtures/packs.ts).
const FED_SINGLE: [number | null, number][] = [[12_000, 10], [48_000, 12], [100_000, 22], [200_000, 24], [250_000, 32], [375_000, 35], [null, 37]];
const CG_SINGLE: [number | null, number][] = [[48_000, 0], [300_000, 15], [null, 20]];
const CA_SINGLE: [number | null, number][] = [[10_000, 1], [25_000, 2], [40_000, 4], [55_000, 6], [70_000, 8], [350_000, 9.3], [420_000, 10.3], [700_000, 11.3], [null, 12.3]];

/** Federal plus state tax for the simple household: 60,000 ordinary pension plus long-term gains, single filer. */
function taxFor(gains: number, index: number, senior: boolean): number {
  const ordinary = 60_000;
  const agi = ordinary + gains;
  // standard deduction plus the 65+ addition (2,000 single), both indexed after the 2026 table year
  const deduction = (15_000 + (senior ? 2_000 : 0)) * index;
  const taxable = Math.max(0, agi - deduction);
  const pref = Math.min(taxable, gains);
  const ordinaryTaxable = taxable - pref;
  const federal = bracketTax(ordinaryTaxable, FED_SINGLE, index) + (bracketTax(taxable, CG_SINGLE, index) - bracketTax(ordinaryTaxable, CG_SINGLE, index));
  const state = bracketTax(Math.max(0, agi - 5_500 * index), CA_SINGLE, index);
  return federal + state;
}

function handLedger(startYear: number, years: number): LedgerYear[] {
  const monthlyGrowth = Math.pow(1.06, 1 / 12) - 1;
  let bal = 1_000_000;
  let basis = 200_000;
  let cash = 0;
  const out: LedgerYear[] = [];
  for (let k = 0; k < years; k++) {
    const year = startYear + k;
    const infl = Math.pow(1.03, k);
    const monthlyExpense = 4_000 * infl;
    let gains = 0;
    let expenses = 0;
    for (let m = 1; m <= 12; m++) {
      cash += 60_000 / 12;
      cash -= monthlyExpense;
      expenses += monthlyExpense;
      if (cash < 0) {
        const w = -cash;
        gains += w * (1 - basis / bal);
        basis -= w * (basis / bal);
        bal -= w;
        cash = 0;
      }
      bal *= 1 + monthlyGrowth;
    }
    // December: the tax bill is paid from cash; what cash cannot cover is sold from the account, and that sale is
    // itself a gain of the year, so iterate until the bill is exact (to a millionth of a dollar: the engine settles to
    // the exact amount since issue 62, so a reference that stops at half a cent is the less accurate of the two).
    const index = Math.pow(1.03, k); // brackets indexed after the 2026 table year
    const senior = year - 1966 >= 65; // born 1966-01: 65 in 2031
    let tax = taxFor(gains, index, senior);
    for (let i = 0; i < 100; i++) {
      const need = Math.max(0, tax - cash);
      const extraGain = need * (1 - basis / bal);
      const next = taxFor(gains + extraGain, index, senior);
      if (Math.abs(next - tax) < 1e-6) {
        tax = next;
        break;
      }
      tax = next;
    }
    cash -= tax;
    if (cash < 0) {
      const w = -cash;
      basis -= w * (basis / bal);
      bal -= w;
      cash = 0;
    }
    out.push({ year, expenses, tax, savings: bal + cash });
  }
  return out;
}

function check(years: number, longevityAge: number): void {
  const plan = simpleHousehold(longevityAge);
  const p = runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 });
  const hand = handLedger(2026, years);
  expect(p.years.length).toBe(years);
  for (let k = 0; k < years; k++) {
    const e = p.years[k]!;
    const h = hand[k]!;
    expect(e.year).toBe(h.year);
    const savings = e.balancesEnd['taxable']! + e.balancesEnd['cash']!;
    expect(Math.abs(savings - h.savings) / h.savings).toBeLessThan(0.01);
    expect(Math.abs(e.expenses - h.expenses) / h.expenses).toBeLessThan(0.01);
    if (h.tax > 100) expect(Math.abs(e.taxes.total - h.tax) / h.tax).toBeLessThan(0.01);
    else expect(Math.abs(e.taxes.total - h.tax)).toBeLessThan(1);
  }
  // The hand ledger and the engine implement the same rules, so they should in fact agree far tighter than 1%.
  const last = p.years[years - 1]!;
  expect(last.balancesEnd['taxable']! + last.balancesEnd['cash']!).toBeCloseTo(hand[years - 1]!.savings, 2);
}

describe('golden ledger (criterion 1)', () => {
  it('matches the hand-built 10-year ledger within 1% per year', () => {
    check(10, 69);
  });
  it('matches the hand-built 40-year ledger within 1% per year', () => {
    check(40, 99);
  });
});
