// Criterion 29a (engine half): naming the 24% bracket for 2028-2036 on the fixture gives taxable income at the
// bracket top within a dollar each year a conversion is made, the card shows federal and state tax per year with the
// state from that year's residence, and a hand-built schedule matches.

import { describe, expect, it } from 'vitest';
import { bracketTax, fillToBracket, runProjection, type Transfer } from '../src/index.js';
import { fixtureHousehold, flatAccount, floorHousehold, noHealthcare } from './fixtures/household.js';
import { FEDERAL_2026, STATE_CA_2026, fixturePacks, notExpandedPacks } from './fixtures/packs.js';

const packs = fixturePacks();
const opts = { fromYear: 2028, toYear: 2036, bracketTopPct: 24, band: 'expected' as const, startYear: 2026 };

describe('fill-to-bracket (criterion 29a)', () => {
  it('fills taxable income to the 24% top within a dollar in every conversion year, with federal and state tax per year', () => {
    const plan = fixtureHousehold();
    const card = fillToBracket(plan, packs, opts);
    expect(card.bracketTopPct).toBe(24);
    // 2028 still has wages above the top, so the schedule starts in 2029 and runs to 2036; the first account is
    // emptied during 2033 and the fill spills into the second
    expect(card.years.map((y) => y.year)).toEqual([2029, 2030, 2031, 2032, 2033, 2034, 2035, 2036]);
    const final = runProjection({ ...plan, transfers: card.generatedTransfers }, packs, { band: 'expected', startYear: 2026 });
    for (const y of card.years) {
      const top = 400_000 * Math.pow(1.03, y.year - 2026); // fixture federal 24% bracket, indexed by general inflation
      expect(y.bracketTop).toBeCloseTo(top, 6);
      const row = final.years.find((r) => r.year === y.year)!;
      expect(Math.abs(y.taxableIncomeAfter - top)).toBeLessThan(1);
      expect(Math.abs(row.taxes.taxableIncome - top)).toBeLessThan(1);
      expect(row.taxes.recognised.conversions).toBeCloseTo(y.amount, 6);
      expect(y.amount).toBeGreaterThan(0);
      expect(y.stateJurisdiction).toBe('us-ca');
      expect(y.federalTax).toBeGreaterThan(0);
      expect(y.stateTax).toBeGreaterThan(0);
      // state tax on the conversion by hand from the fixture state table
      const index = Math.pow(1.03, y.year - 2026);
      const stTaxable = (agi: number) => Math.max(0, agi - 11_000 * index);
      const caTax = bracketTax(stTaxable(row.taxes.agi), STATE_CA_2026.brackets.marriedJoint, index) - bracketTax(stTaxable(row.taxes.agi - y.amount), STATE_CA_2026.brackets.marriedJoint, index);
      expect(y.stateTax).toBeCloseTo(caTax, 4);
      // federal: the conversion fills ordinary income up through the 24% band; the marginal rate stays at or below 24%
      // for the ordinary part (gains on top may shift between gains brackets)
      expect(y.federalTax).toBeLessThanOrEqual(y.amount * 0.24 + y.amount * 0.05);
      expect(y.federalTax).toBeGreaterThanOrEqual(y.amount * 0.12);
    }
    // the years the helper skipped exceed the top on their own
    const y2028 = final.years.find((r) => r.year === 2028)!;
    expect(y2028.taxes.taxableIncome).toBeGreaterThan(400_000 * 1.03 * 1.03);
    expect(y2028.conversions).toBe(0);
    expect(card.totalConverted).toBeCloseTo(card.years.reduce((s, y) => s + y.amount, 0), 6);
    expect(card.transfers.map((t) => t.amount)).toEqual(card.years.map((y) => y.amount));
    // ira-1 (the larger) is drawn first; ira-2 only once ira-1 is empty
    expect(card.generatedTransfers.filter((t) => t.when.year === 2029).map((t) => t.fromAccountId)).toEqual(['ira-1']);
    expect(card.generatedTransfers.filter((t) => t.when.year === 2033).map((t) => t.fromAccountId)).toEqual(['ira-1', 'ira-2']);
    expect(final.months.find((m) => m.year === 2033 && m.month === 1)!.balancesEnd['ira-1']).toBeCloseTo(0, 6);
    expect(card.generatedTransfers.filter((t) => t.when.year === 2036).map((t) => t.fromAccountId)).toEqual(['ira-2']);
    for (const t of card.generatedTransfers) {
      expect(t.kind).toBe('conversion');
      expect(['ira-1', 'ira-2']).toContain(t.fromAccountId);
      expect(t.toAccountId).toBe('roth-1');
      expect(t.generatedBy).toEqual({ helper: 'fill-to-bracket', bracketTopPct: 24 });
      expect(t.when.month).toBe(1);
    }
    expect(card.totalConverted).toBeGreaterThan(1_000_000);
  });

  it('matches a hand-built sequential schedule', () => {
    const plan = noHealthcare(fixtureHousehold());
    const card = fillToBracket(plan, packs, { ...opts, taxFromAccountId: 'roth-1' });
    // by hand: year by year, the gap between the top and taxable income with the earlier conversions in place;
    // with the tax paid from the tax-free account nothing else is recognised, so one pass is exact
    const hand: { year: number; amount: number }[] = [];
    const transfers: Transfer[] = [];
    for (let year = 2028; year <= 2036; year++) {
      const p = runProjection({ ...plan, transfers }, packs, { band: 'expected', startYear: 2026, lean: true });
      const row = p.years.find((r) => r.year === year)!;
      const prior = p.years.find((r) => r.year === year - 1)!;
      const top = (FEDERAL_2026.brackets.marriedJoint.find((b) => b.rate === 24)!.upTo as number) * Math.pow(1.03, year - 2026);
      const gap = top - row.taxes.taxableIncome;
      if (gap <= 0) continue;
      let left = gap;
      for (const id of ['ira-1', 'ira-2']) {
        const take = Math.min(left, prior.balancesEnd[id]!);
        if (take <= 0) continue;
        transfers.push({ id: `hand-${year}-${id}`, kind: 'conversion', fromAccountId: id, toAccountId: 'roth-1', amount: take, when: { year, month: 1 }, taxFromAccountId: 'roth-1' });
        left -= take;
      }
      if (gap - left > 0) hand.push({ year, amount: gap - left });
    }
    expect(card.years.length).toBe(hand.length);
    card.years.forEach((y, i) => {
      expect(y.year).toBe(hand[i]!.year);
      expect(Math.abs(y.amount - hand[i]!.amount)).toBeLessThan(1);
    });
  });

  it('uses the state of each year\'s residence and re-running replaces an earlier schedule', () => {
    const plan = noHealthcare(fixtureHousehold());
    plan.household.relocations = [{ id: 'move', when: { year: 2032, month: 1 }, homeLocationId: 'us/nv', taxResidence: 'us-nv' }];
    const card = fillToBracket(plan, packs, opts);
    expect(card.years.some((y) => y.year >= 2032)).toBe(true);
    for (const y of card.years) {
      expect(y.stateJurisdiction).toBe(y.year >= 2032 ? 'us-nv' : 'us-ca');
      if (y.year >= 2032) expect(y.stateTax).toBe(0);
      else expect(y.stateTax).toBeGreaterThan(0);
    }
    // a plan already carrying a fill-to-bracket schedule gets it replaced, not doubled
    const again = fillToBracket({ ...plan, transfers: card.generatedTransfers }, packs, opts);
    expect(again.years.map((y) => y.amount)).toEqual(card.years.map((y) => y.amount));
    // the conversion window for this plan flags the zero-state-tax years
    const p = runProjection({ ...plan, transfers: card.generatedTransfers }, packs, { band: 'expected', startYear: 2026, lean: true });
    expect(p.conversions.window!.zeroStateTaxYears).toEqual([2032, 2033, 2034, 2035, 2036, 2037]);
  });

  it('caps at the source balance and fails loudly on a missing bracket or account', () => {
    const plan = noHealthcare(fixtureHousehold());
    plan.accounts = plan.accounts.map((a) => (a.id === 'ira-1' ? { ...a, balance: 50_000 } : a));
    const card = fillToBracket(plan, packs, { ...opts, fromAccountId: 'ira-1', taxFromAccountId: 'roth-1' });
    expect(card.years.length).toBe(1);
    expect(card.years[0]!.year).toBe(2029);
    expect(card.years[0]!.amount).toBeCloseTo(50_000 * Math.pow(1.075, 3), 2);
    expect(() => fillToBracket(plan, packs, { ...opts, bracketTopPct: 23 })).toThrow(/no 23% bracket/);
    expect(() => fillToBracket(plan, packs, { ...opts, bracketTopPct: 37 })).toThrow(/top bracket/);
    expect(() => fillToBracket(plan, packs, { ...opts, fromAccountId: 'nope' })).toThrow(/"nope"/);
    expect(() => fillToBracket(plan, packs, { ...opts, fromAccountId: 'brokerage' })).toThrow(/not taxDeferred/);
    expect(() => fillToBracket(plan, packs, { ...opts, toAccountId: 'cash' })).toThrow(/not taxFree/);
    expect(() => fillToBracket(plan, packs, { ...opts, taxFromAccountId: 'nope' })).toThrow(/"nope"/);
    expect(() => fillToBracket(plan, packs, { ...opts, toYear: 2027 })).toThrow(/before fromYear/);
  });
});

describe('fill-to-bracket card: limit and replaced conversions (Decision 103)', () => {
  it('lists the helper-made conversions accepting it replaces, never a typed one, and records the limit only when there is one', () => {
    const plan = fixtureHousehold();
    const first = fillToBracket(plan, packs, opts);
    const typed: Transfer = { id: 'typed', kind: 'conversion', fromAccountId: first.generatedTransfers[0]!.fromAccountId, toAccountId: first.generatedTransfers[0]!.toAccountId, amount: 5_000, when: { year: 2030, month: 1 } };
    const held = { ...plan, transfers: [...plan.transfers, typed, ...first.generatedTransfers] };
    const again = fillToBracket(held, packs, { ...opts, bracketTopPct: 22 });
    expect(again.replaces).toEqual(first.generatedTransfers.map((t) => ({ id: t.id, when: t.when, fromAccountId: t.fromAccountId, amount: t.amount })));
    expect(again.replaces.some((r) => r.id === 'typed')).toBe(false);
    expect(first.replaces).toEqual([]);
    expect(first.limit).toBeUndefined();
    for (const t of first.generatedTransfers) expect(t.generatedBy).toEqual({ helper: 'fill-to-bracket', bracketTopPct: 24 });
    const limited = fillToBracket(plan, packs, { ...opts, limit: 'medicare' });
    expect(limited.limit).toBe('medicare');
    expect(limited.generatedTransfers.length).toBeGreaterThan(0);
    for (const t of limited.generatedTransfers) {
      expect(t.generatedBy).toEqual({ helper: 'fill-to-bracket', bracketTopPct: 24, limit: 'medicare' });
      expect(t.id).toMatch(/^fill-24-medicare-/);
    }
  });
});

describe('fill-to-bracket beside the climb of the income ceiling (Decision 107)', () => {
  const floorPacks = notExpandedPacks();
  const run = { band: 'expected' as const, startYear: 2026 };
  const window = { fromYear: 2026, toYear: 2030, bracketTopPct: 24, ...run };
  const climbed = (p: ReturnType<typeof runProjection>, year: number) => p.years.find((y) => y.year === year)!.strategy!.incomeCeiling!.climb;

  it('on a baseline whose years climb, the helper conversion replaces the climb, is made in full and is not reported short, with and without a limit', () => {
    const plan = floorHousehold();
    const baseline = runProjection(plan, floorPacks, run);
    expect(climbed(baseline, 2026)!.converted).toBeGreaterThan(0);
    for (const limit of [undefined, 'marketplace'] as const) {
      // a schedule the helper judged short would throw here
      const card = fillToBracket(plan, floorPacks, { ...window, ...(limit ? { limit } : {}) });
      expect(card.years.map((y) => y.year)).toEqual([2026, 2027, 2028, 2029, 2030]);
      const final = runProjection({ ...plan, transfers: card.generatedTransfers }, floorPacks, run);
      for (const y of card.years) {
        const row = final.years.find((r) => r.year === y.year)!;
        const policyPart = row.strategy!.incomeCeiling!.climb?.converted ?? 0;
        expect(row.conversions - policyPart).toBeCloseTo(y.amount, 2);
        // more than the climb moved alone, so the year no longer needs lifting
        expect(y.amount).toBeGreaterThan(climbed(baseline, y.year)!.converted);
        expect(policyPart).toBe(0);
        // no more than the room the committed year leaves under the ceiling
        expect(row.magi).toBeLessThanOrEqual(row.strategy!.incomeCeiling!.ceiling + 1);
      }
    }
  });

  it('in a year that holds a plan conversion and a climb, the card tax is the plan share by amount of the year conversion tax, to the cent', () => {
    // the helper converts all of a small account, which is not enough to reach the line; the climb lifts the rest of
    // the way from the other account
    const plan = floorHousehold({ accounts: [flatAccount('ira-small', 'taxDeferred', 4_000), flatAccount('ira', 'taxDeferred', 500_000), flatAccount('roth', 'taxFree', 100_000), flatAccount('cash', 'cash', 300_000)] });
    const card = fillToBracket(plan, floorPacks, { ...window, toYear: 2026, fromAccountId: 'ira-small' });
    expect(card.years).toHaveLength(1);
    const final = runProjection({ ...plan, transfers: card.generatedTransfers }, floorPacks, run);
    const y = card.years.find((c) => c.year === 2026)!;
    const policyPart = climbed(final, 2026)!.converted;
    expect(y.amount).toBeCloseTo(4_000, 2);
    expect(policyPart).toBeGreaterThan(0);
    const reports = final.conversions.years.filter((r) => r.year === 2026);
    const plans = reports.filter((r) => !r.byPolicy);
    const policys = reports.filter((r) => r.byPolicy);
    expect(plans.reduce((s, r) => s + r.amount, 0)).toBeCloseTo(y.amount, 2);
    expect(policys.reduce((s, r) => s + r.amount, 0)).toBeCloseTo(policyPart, 2);
    const all = (key: 'federalTax' | 'stateTax') => reports.reduce((s, r) => s + r[key], 0);
    const share = y.amount / (y.amount + policyPart);
    expect(all('federalTax')).toBeGreaterThan(0);
    expect(y.federalTax).toBeCloseTo(plans.reduce((s, r) => s + r.federalTax, 0), 2);
    expect(y.federalTax).toBeCloseTo(all('federalTax') * share, 2);
    expect(y.stateTax).toBeCloseTo(all('stateTax') * share, 2);
    expect(y.federalTax).toBeLessThan(all('federalTax'));
  });

  it('on a year whose baseline climbs, the amount stays within the room that year left under the ceiling', () => {
    const plan = floorHousehold();
    const o = { startYear: 2026, band: 'expected' as const };
    const year = runProjection(plan, notExpandedPacks(), o).years[0]!;
    const ceiling = year.strategy!.incomeCeiling!;
    expect(ceiling.climb!.reached).toBe(true);
    const card = fillToBracket(plan, notExpandedPacks(), { ...o, fromYear: 2026, toYear: 2026, bracketTopPct: 24 });
    expect(card.years[0]!.amount).toBeGreaterThan(0);
    expect(card.years[0]!.amount).toBeLessThanOrEqual(ceiling.ceiling - year.magi + 0.01);
  });
});
