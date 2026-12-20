// Criterion 29 (transfer half): a 300,000 conversion raises that year's taxable income by 300,000, draws the tax
// from the chosen account and changes the pre-65 premium credit. Criterion 31 (engine half): the same schedule
// in California and after a zero-state-tax relocation differs by exactly the California tax; the window report
// lists the zero-state-tax years.

import { describe, expect, it } from 'vitest';
import { bracketTax, runProjection, type Plan, type Transfer } from '../src/index.js';
import { fixtureHousehold, lowIncomeCouple, noHealthcare } from './fixtures/household.js';
import { STATE_CA_2026, fixturePacks } from './fixtures/packs.js';

const packs = fixturePacks();

function conversion(year: number, amount: number, taxFrom?: string): Transfer {
  const t: Transfer = { id: `conv-${year}`, kind: 'conversion', fromAccountId: 'ira-1', toAccountId: 'roth-1', amount, when: { year, month: 3 } };
  if (taxFrom) t.taxFromAccountId = taxFrom;
  return t;
}

describe('conversion as transfer (criterion 29)', () => {
  it('raises taxable income by exactly the converted amount and moves the money between the accounts', () => {
    const base = noHealthcare(fixtureHousehold());
    const conv: Plan = { ...base, transfers: [conversion(2031, 300_000, 'roth-1')] };
    const a = runProjection(base, packs, { band: 'expected', startYear: 2026 });
    const b = runProjection(conv, packs, { band: 'expected', startYear: 2026 });
    const ya = a.years.find((y) => y.year === 2031)!;
    const yb = b.years.find((y) => y.year === 2031)!;
    // tax paid from the tax-free account, so nothing else is recognised: the difference is exactly 300,000
    expect(yb.taxes.taxableIncome - ya.taxes.taxableIncome).toBeCloseTo(300_000, 6);
    expect(yb.taxes.recognised.conversions).toBe(300_000);
    expect(yb.conversions).toBe(300_000);
    // the money moved
    const mar = (p: typeof a) => p.months.find((m) => m.year === 2031 && m.month === 3)!;
    expect(mar(a).balancesEnd['ira-1']! - mar(b).balancesEnd['ira-1']!).toBeCloseTo(300_000 * Math.pow(1.075, 1 / 12), 4);
    expect(mar(b).balancesEnd['roth-1']! - mar(a).balancesEnd['roth-1']!).toBeCloseTo(300_000 * Math.pow(1.075, 1 / 12), 4);
    // the tax came out of the chosen account at year end (the year row and the December row both show it)
    const extraTax = yb.taxes.total - ya.taxes.total;
    expect(extraTax).toBeGreaterThan(60_000);
    const rothDiff = yb.balancesEnd['roth-1']! - ya.balancesEnd['roth-1']!;
    expect(rothDiff).toBeCloseTo(300_000 * Math.pow(1.075, 10 / 12) - extraTax, 2);
    const dec = (p: typeof a) => p.months.find((m) => m.year === 2031 && m.month === 12)!;
    expect(dec(b).balancesEnd['roth-1']).toBeCloseTo(yb.balancesEnd['roth-1']!, 6);
    expect(dec(b).withdrawals.taxFree - dec(a).withdrawals.taxFree).toBeCloseTo(extraTax, 2);
    expect(yb.balancesEnd['brokerage']).toBeCloseTo(ya.balancesEnd['brokerage']!, 6);
    expect(yb.balancesEnd['cash']).toBeCloseTo(ya.balancesEnd['cash']!, 6);
    // report
    expect(b.conversions.years.length).toBe(1);
    const r = b.conversions.years[0]!;
    expect(r.year).toBe(2031);
    expect(r.amount).toBe(300_000);
    expect(r.paidFromAccountId).toBe('roth-1');
    expect(r.federalTax + r.stateTax).toBeCloseTo(extraTax, 2);
    expect(r.marginalRatePct).toBeGreaterThan(30);
    expect(r.stateJurisdiction).toBe('us-ca');
    // years other than 2031 recognise no conversion
    expect(b.years.filter((y) => y.conversions > 0).length).toBe(1);
  });

  it('draws the tax from the default taxable account when none is chosen, realising its gain', () => {
    const base = noHealthcare(fixtureHousehold());
    const conv: Plan = { ...base, transfers: [conversion(2031, 300_000)] };
    const a = runProjection(base, packs, { band: 'expected', startYear: 2026 });
    const b = runProjection(conv, packs, { band: 'expected', startYear: 2026 });
    const ya = a.years.find((y) => y.year === 2031)!;
    const yb = b.years.find((y) => y.year === 2031)!;
    expect(b.conversions.years[0]!.paidFromAccountId).toBe('brokerage');
    const extraGain = yb.taxes.recognised.realisedGains - ya.taxes.recognised.realisedGains;
    expect(extraGain).toBeGreaterThan(0);
    expect(yb.taxes.taxableIncome - ya.taxes.taxableIncome).toBeCloseTo(300_000 + extraGain, 4);
    expect(ya.balancesEnd['brokerage']! - yb.balancesEnd['brokerage']!).toBeGreaterThan(60_000);
    expect(yb.balancesEnd['roth-1']! - ya.balancesEnd['roth-1']!).toBeCloseTo(300_000 * Math.pow(1.075, 10 / 12), 2);
  });

  it('changes that year\'s pre-65 premium credit', () => {
    const base = lowIncomeCouple();
    const conv: Plan = { ...base, transfers: [conversion(2031, 300_000, 'roth-1')] };
    const a = runProjection(base, packs, { band: 'expected', startYear: 2026 });
    const b = runProjection(conv, packs, { band: 'expected', startYear: 2026 });
    const credit = (p: typeof a, year: number) => p.healthcare.filter((h) => h.year === year).reduce((s, h) => s + h.credit, 0);
    const net = (p: typeof a, year: number) => p.healthcare.filter((h) => h.year === year).reduce((s, h) => s + h.netPremium, 0);
    expect(credit(a, 2031)).toBeGreaterThan(20_000);
    expect(credit(b, 2031)).toBeLessThan(credit(a, 2031) - 20_000);
    expect(credit(b, 2030)).toBeCloseTo(credit(a, 2030), 6);
    expect(b.conversions.years[0]!.premiumEffect).toBeCloseTo(net(b, 2031) - net(a, 2031), 2);
    expect(b.conversions.years[0]!.premiumEffect).toBeGreaterThan(20_000);
  });
});

describe('conversion by residence (criterion 31)', () => {
  it('the same schedule after a zero-state-tax relocation differs by exactly the California tax and the window lists those years', () => {
    const schedule = [2031, 2032, 2033, 2034, 2035].map((y) => conversion(y, 300_000, 'roth-1'));
    // Enough non-interest-bearing cash that no sale is ever needed for living costs, so the two scenarios'
    // recognised income differs only by the conversions' state tax (paid from the tax-free account).
    const ca: Plan = { ...noHealthcare(fixtureHousehold()), transfers: schedule };
    ca.accounts = ca.accounts.map((a) => (a.id === 'cash' ? { ...a, balance: 4_000_000, returnKey: 'zero' } : a));
    ca.assumptions.returnProfile.perAccount['zero'] = { pessimistic: { nominalMeanPct: 0, deviationPct: 0 }, expected: { nominalMeanPct: 0, deviationPct: 0 }, optimistic: { nominalMeanPct: 0, deviationPct: 0 } };
    const nv: Plan = { ...ca, household: { ...ca.household, relocations: [{ id: 'move', when: { year: 2030, month: 1 }, homeLocationId: 'us/nv', taxResidence: 'us-nv', label: 'move to the zero-tax region' }] } };
    const a = runProjection(ca, packs, { band: 'expected', startYear: 2026 });
    const b = runProjection(nv, packs, { band: 'expected', startYear: 2026 });
    expect(a.conversions.years.length).toBe(5);
    expect(b.conversions.years.length).toBe(5);
    for (let i = 0; i < 5; i++) {
      const ra = a.conversions.years[i]!;
      const rb = b.conversions.years[i]!;
      expect(rb.stateTax).toBe(0);
      expect(rb.stateJurisdiction).toBe('us-nv');
      expect(ra.stateJurisdiction).toBe('us-ca');
      // the California tax on the converted amount, from the state table of that year (indexed by general inflation)
      const ya = a.years.find((y) => y.year === ra.year)!;
      const index = Math.pow(1.03, ra.year - 2026);
      const stateTaxable = (agi: number) => Math.max(0, agi - 11_000 * index);
      const caTax = bracketTax(stateTaxable(ya.taxes.agi), STATE_CA_2026.brackets.marriedJoint, index) - bracketTax(stateTaxable(ya.taxes.agi - 300_000), STATE_CA_2026.brackets.marriedJoint, index);
      expect(ra.stateTax).toBeCloseTo(caTax, 6);
      expect(ra.stateTax).toBeGreaterThan(25_000);
      // conversion tax differs by exactly that state tax: federal parts equal because the taxable incomes match
      expect(ra.federalTax).toBeCloseTo(rb.federalTax, 2);
      expect(ra.federalTax + ra.stateTax - (rb.federalTax + rb.stateTax)).toBeCloseTo(caTax, 2);
      expect(ya.taxes.stateTax - b.years.find((y) => y.year === ra.year)!.taxes.stateTax).toBeGreaterThanOrEqual(caTax - 0.01);
    }
    // window: no wages from 2030, benefits start 2038, so 2030-2037; zero-state-tax years only after the move
    expect(a.conversions.window).toMatchObject({ fromYear: 2030, toYear: 2037, zeroStateTaxYears: [] });
    expect(b.conversions.window).toMatchObject({ fromYear: 2030, toYear: 2037 });
    expect(b.conversions.window!.zeroStateTaxYears).toEqual([2030, 2031, 2032, 2033, 2034, 2035, 2036, 2037]);
    expect(b.years.find((y) => y.year === 2029)!.taxResidence).toBe('us-ca');
    expect(b.years.find((y) => y.year === 2030)!.taxResidence).toBe('us-nv');
    expect(b.milestones.some((m) => m.kind === 'relocation' && m.year === 2030)).toBe(true);
    expect(b.milestones.some((m) => m.kind === 'conversion-window' && m.year === 2030)).toBe(true);
    expect(b.months.find((m) => m.year === 2030 && m.month === 1)!.homeLocationId).toBe('us/nv');
  });

  it('a mid-year move taxes the year in the jurisdiction lived in for most of it', () => {
    const plan: Plan = { ...noHealthcare(fixtureHousehold()) };
    plan.household.relocations = [{ id: 'move', when: { year: 2030, month: 8 }, homeLocationId: 'us/nv', taxResidence: 'us-nv' }];
    const p = runProjection(plan, packs, { band: 'expected', startYear: 2026 });
    expect(p.years.find((y) => y.year === 2030)!.taxResidence).toBe('us-ca');
    expect(p.years.find((y) => y.year === 2031)!.taxResidence).toBe('us-nv');
    plan.household.relocations = [{ id: 'move', when: { year: 2030, month: 6 }, homeLocationId: 'us/nv', taxResidence: 'us-nv' }];
    expect(runProjection(plan, packs, { band: 'expected', startYear: 2026 }).years.find((y) => y.year === 2030)!.taxResidence).toBe('us-nv');
  });
});
