// Bounded conversion comparison (Decisions 34 and 35): the fill-to-bracket helper once per federal bracket, each
// schedule priced by a full projection beside the plan with no new conversions. Not a search: the rows are the
// one-rule schedules, the rankings are by dollar effect, and no row is called anything.

import { describe, expect, it } from 'vitest';
import { compareConversionSchedules, fillToBracket, runProjection, toToday, type ConversionScheduleRow } from '../src/index.js';
import { fixtureHousehold, noHealthcare } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

const packs = fixturePacks();
const opts = { fromYear: 2028, toYear: 2036, band: 'expected' as const, startYear: 2026 };
const priced = (r: ConversionScheduleRow) => (r.priced ? r : (() => { throw new Error(`row ${r.bracketTopPct} is unpriced: ${r.reason}`); })());

describe('compareConversionSchedules', () => {
  it('defaults to every bounded federal bracket, in bracket order, with the baseline equal to a plain run', () => {
    const plan = fixtureHousehold();
    const c = compareConversionSchedules(plan, packs, opts);
    expect(c.rows.map((r) => r.bracketTopPct)).toEqual([10, 12, 22, 24, 32, 35]);
    const plain = runProjection(plan, packs, { band: 'expected', startYear: 2026 });
    expect(c.baseline.lifetimeTaxes).toBe(plain.headline.lifetimeTaxes);
    expect(c.baseline.netWorthAtLongevityToday).toBe(plain.headline.netWorthAtLongevityToday);
    expect(c.baseline.netWorthAtLongevityFuture).toBe(plain.headline.netWorthAtLongevityFuture);
    expect(c.baseline.lifetimeRmd).toBe(plain.conversions.lifetimeRmd);
    expect(c.baseline.lifetimeSurcharges).toBe(plain.conversions.lifetimeSurcharges);
    expect(c.baseline.depletionYear).toBe(plain.headline.depletionYear);
    expect(c.baseline.totalConverted).toBe(0);
    expect(c.baseline.years).toBe(0);
    expect(c.longevityYear).toBe(plain.headline.longevityYear);
    // today's-dollar sums deflate year by year with the run's own deflators, as the dashboard does
    expect(c.baseline.lifetimeTaxesToday).toBeCloseTo(plain.years.reduce((s, y) => s + toToday(y.taxes.total, y.deflator), 0), 6);
    expect(c.baseline.lifetimeRmdToday).toBeCloseTo(plain.years.reduce((s, y) => s + toToday(y.rmd, y.deflator), 0), 6);
    expect(c.baseline.lifetimeRmd).toBeGreaterThan(0);
    expect(c.baseline.lifetimeTaxesToday).toBeLessThan(c.baseline.lifetimeTaxes);
  });

  it('prices each schedule as the projection of the plan with that schedule applied, with deltas against the baseline', () => {
    const plan = fixtureHousehold();
    const c = compareConversionSchedules(plan, packs, opts);
    const row24 = priced(c.rows[3]!);
    expect(row24.bracketTopPct).toBe(24);
    const card = fillToBracket(plan, packs, { ...opts, bracketTopPct: 24 });
    const p = runProjection({ ...plan, transfers: card.generatedTransfers }, packs, { band: 'expected', startYear: 2026 });
    expect(row24.outcome.lifetimeTaxes).toBe(p.headline.lifetimeTaxes);
    expect(row24.outcome.netWorthAtLongevityToday).toBe(p.headline.netWorthAtLongevityToday);
    expect(row24.outcome.lifetimeRmd).toBe(p.conversions.lifetimeRmd);
    expect(row24.outcome.lifetimeSurcharges).toBe(p.conversions.lifetimeSurcharges);
    expect(row24.outcome.totalConverted).toBeCloseTo(card.totalConverted, 6);
    expect(row24.outcome.years).toBe(card.years.length);
    expect(row24.outcome.federalTaxOnConversions).toBeCloseTo(card.years.reduce((s, y) => s + y.federalTax, 0), 6);
    expect(row24.outcome.stateTaxOnConversions).toBeCloseTo(card.years.reduce((s, y) => s + y.stateTax, 0), 6);
    expect(row24.outcome.premiumEffect).toBeCloseTo(p.conversions.years.reduce((s, y) => s + y.premiumEffect, 0), 6);
    expect(row24.delta.lifetimeTaxes).toBeCloseTo(row24.outcome.lifetimeTaxes - c.baseline.lifetimeTaxes, 6);
    expect(row24.delta.netWorthAtLongevityToday).toBeCloseTo(row24.outcome.netWorthAtLongevityToday - c.baseline.netWorthAtLongevityToday, 6);
    expect(row24.delta.lifetimeRmd).toBeLessThan(0); // converting shrinks the tax-deferred balance the distributions are drawn from
    expect(row24.delta.totalConverted).toBeCloseTo(row24.outcome.totalConverted, 6);
    expect(row24.delta).not.toHaveProperty('depletionYear');
  });

  it('a higher bracket converts at least as much as a lower one while the source balance lasts', () => {
    // on the fixture as shipped the 32% and 35% schedules empty both accounts early, so less growth is converted in
    // total; with a source that cannot run out the totals rise with the bracket
    const plan = fixtureHousehold();
    plan.accounts = plan.accounts.map((a) => (a.id === 'ira-1' ? { ...a, balance: 30_000_000 } : a));
    const c = compareConversionSchedules(plan, packs, opts);
    const totals = c.rows.filter((r) => r.priced).map((r) => priced(r).outcome.totalConverted);
    expect(totals.length).toBe(5); // the 10% top is below other income in every year
    for (let i = 1; i < totals.length; i++) expect(totals[i]!).toBeGreaterThan(totals[i - 1]!);
    const years = c.rows.filter((r) => r.priced).map((r) => priced(r).outcome.years);
    for (let i = 1; i < years.length; i++) expect(years[i]!).toBeGreaterThanOrEqual(years[i - 1]!);
  });

  it('rankings follow the figures and name no row', () => {
    const c = compareConversionSchedules(noHealthcare(fixtureHousehold()), packs, opts);
    const pricedIdx = c.rows.map((r, i) => (r.priced ? i : -1)).filter((i) => i >= 0);
    expect([...c.rankedByEstate].sort((a, b) => a - b)).toEqual(pricedIdx);
    expect([...c.rankedByLifetimeTaxes].sort((a, b) => a - b)).toEqual(pricedIdx);
    const estate = (i: number) => priced(c.rows[i]!).outcome.netWorthAtLongevityToday;
    const taxes = (i: number) => priced(c.rows[i]!).outcome.lifetimeTaxes;
    for (let k = 1; k < c.rankedByEstate.length; k++) expect(estate(c.rankedByEstate[k - 1]!)).toBeGreaterThanOrEqual(estate(c.rankedByEstate[k]!));
    for (let k = 1; k < c.rankedByLifetimeTaxes.length; k++) expect(taxes(c.rankedByLifetimeTaxes[k - 1]!)).toBeLessThanOrEqual(taxes(c.rankedByLifetimeTaxes[k]!));
    expect(JSON.stringify(c)).not.toMatch(/recommend|best|optimal/i);
  });

  it('records a bracket the helper cannot price as unpriced with its sentence, and rethrows anything else', () => {
    const plan = noHealthcare(fixtureHousehold());
    const c = compareConversionSchedules(plan, packs, { ...opts, bracketTopPcts: [23, 24, 37] });
    expect(c.rows.map((r) => r.priced)).toEqual([false, true, false]);
    expect((c.rows[0] as { reason: string }).reason).toMatch(/no 23% bracket/);
    expect((c.rows[2] as { reason: string }).reason).toMatch(/top bracket/);
    expect(c.rankedByEstate).toEqual([1]);
    expect(c.rankedByLifetimeTaxes).toEqual([1]);
    // a bracket other income already exceeds in every year converts nothing: unpriced, saying so
    const low = compareConversionSchedules(plan, packs, { ...opts, fromYear: 2028, toYear: 2028, bracketTopPcts: [10] });
    expect(low.rows[0]!.priced).toBe(false);
    expect((low.rows[0] as { reason: string }).reason).toMatch(/nothing to convert.*10% bracket.*2028/);
    // problems with the years or the accounts are about the comparison, not a bracket
    expect(() => compareConversionSchedules(plan, packs, { ...opts, toYear: 2027 })).toThrow(/before fromYear/);
    expect(() => compareConversionSchedules(plan, packs, { ...opts, fromAccountId: 'nope' })).toThrow(/"nope"/);
    expect(() => compareConversionSchedules(plan, packs, { ...opts, bracketTopPcts: [] })).toThrow(/no brackets/);
  });

  it('never stacks on an earlier fill-to-bracket schedule and is deterministic', () => {
    const plan = noHealthcare(fixtureHousehold());
    const card = fillToBracket(plan, packs, { ...opts, bracketTopPct: 24 });
    const fresh = compareConversionSchedules(plan, packs, { ...opts, bracketTopPcts: [22, 24] });
    const withSchedule = compareConversionSchedules({ ...plan, transfers: card.generatedTransfers }, packs, { ...opts, bracketTopPcts: [22, 24] });
    expect(withSchedule).toEqual(fresh);
    expect(compareConversionSchedules(plan, packs, { ...opts, bracketTopPcts: [22, 24] })).toEqual(fresh);
  });
});
