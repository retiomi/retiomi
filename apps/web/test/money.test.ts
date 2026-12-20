import { describe, expect, it } from 'vitest';
import { assumptionSentence, formatMoney, formatPct, formatYears, inYearDollars, outOf100 } from '../src/format/money.js';

describe('headline wording helpers', () => {
  it('says a chance as a natural frequency that never rounds to certainty', () => {
    expect(outOf100(87.4)).toBe(87);
    expect(outOf100(99.7)).toBe(99);
    expect(outOf100(100)).toBe(100);
    expect(outOf100(0.2)).toBe(1);
    expect(outOf100(0)).toBe(0);
  });

  it('labels future dollars with their year and states the assumptions once, in words', () => {
    expect(inYearDollars(2066)).toBe('in 2066 dollars');
    const line = assumptionSentence('expected', 7.3, 3, 3, 'general');
    expect(line).toBe('Expected band: 7.3% a year return before inflation, 3.0% inflation. Future dollars are deflated at 3.0% a year (general inflation).');
    expect(assumptionSentence('pessimistic', 5, 3, 3.4, 'lived')).toContain('Pessimistic band');
  });
});

describe('money formatting', () => {
  it('rounds only at display and never shows a bare nominal figure without its label helpers', () => {
    expect(formatMoney(1234567.89)).toBe('$1,234,568');
    expect(formatMoney(-50.4)).toBe('-$50');
    expect(formatMoney(1234567, { compact: true })).toBe('$1.23M');
    expect(formatMoney(999, { compact: true })).toBe('$999');
    expect(formatMoney(2_500, { compact: true })).toBe('$2.5k');
    // whole hundreds keep their zeros: $919,595 is $920k, not $92k
    expect(formatMoney(919_595, { compact: true })).toBe('$920k');
    expect(formatMoney(100_000, { compact: true })).toBe('$100k');
    expect(formatMoney(250_000_000, { compact: true })).toBe('$250M');
    expect(formatMoney(16_608_131, { compact: true })).toBe('$16.6M');
    expect(formatMoney(120_000, { signed: true })).toBe('+$120,000');
    expect(formatMoney(Number.NaN)).toBe('n/a');
  });

  it('writes the sanity numbers', () => {
    expect(formatPct(1.7)).toBe('1.7%');
    expect(formatYears(42.35)).toBe('42 years');
    expect(formatYears(7.2)).toBe('7.2 years');
    expect(formatYears(null)).toBe('never');
  });
});
