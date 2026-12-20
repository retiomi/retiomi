// Criterion 32 (engine half): beliefs and choices as two lists sorted by absolute effect; the return band first among
// beliefs; equity share and fees above the conversion schedule; the equity-share row carries a chance-of-success
// delta; the turnover row shows the carried unrealised gain; every row equals its own paired run.
// Criterion 32b (engine half): marks and tiers for the fee, equity-share and conversion rows; the combined do-first
// run is one run and less than the sum; an exclusion decision removes its lever and lists it.
// Criterion 33 (engine half): a decided relocation removes the probe and other relocation rows while the conversion
// lever is still priced inside the move; a decided itinerary stays out of every spending-cut row.

import { describe, expect, it } from 'vitest';
import { CATALOGUE, createLeverContext, priceLevers, runProjection, type PricedLevers } from '../src/index.js';
import { fixtureHousehold, noHealthcare } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

const packs = fixturePacks();
const opts = { band: 'expected' as const, startYear: 2026 };

function sortedByAbs(rows: { effectOnNetWorthAtLongevity: number }[]): boolean {
  for (let i = 1; i < rows.length; i++) if (Math.abs(rows[i - 1]!.effectOnNetWorthAtLongevity) < Math.abs(rows[i]!.effectOnNetWorthAtLongevity)) return false;
  return true;
}

function row(result: PricedLevers, id: string) {
  const r = result.choices.find((c) => c.leverId === id);
  if (!r) throw new Error(`row ${id} missing; have ${result.choices.map((c) => c.leverId).join(', ')}`);
  return r;
}

describe('levers panel (criterion 32)', () => {
  it('two lists sorted by absolute effect, return band first among beliefs, equity and fees above the conversion, extra columns present', () => {
    const t0 = performance.now();
    const r = priceLevers(fixtureHousehold(), packs, opts);
    const ms = performance.now() - t0;
    console.log(`priceLevers (default Monte Carlo on the levers that cut both ways): ${ms.toFixed(0)} ms, ${r.timing.projectionRuns} projection runs, ${r.timing.monteCarloPaths} Monte Carlo paths`);
    expect(r.beliefs.length).toBeGreaterThanOrEqual(5);
    expect(r.choices.length).toBeGreaterThanOrEqual(20);
    expect(sortedByAbs(r.beliefs)).toBe(true);
    expect(sortedByAbs(r.choices)).toBe(true);
    expect(r.beliefs.every((b) => b.kind === 'belief')).toBe(true);
    expect(r.choices.every((c) => c.kind === 'choice' && c.marks !== undefined && c.tier !== undefined)).toBe(true);
    expect(r.beliefs[0]!.leverId).toMatch(/^belief\.return-band:/);
    expect(r.beliefs.map((b) => b.leverId)).toEqual(expect.arrayContaining(['belief.return-band:pessimistic', 'belief.return-band:optimistic', 'belief.inflation-preset:lived', 'belief.deflator:lived', 'belief.longevity:+5', 'belief.longevity:-5']));
    const rank = (id: string): number => r.choices.findIndex((c) => c.leverId === id);
    expect(rank('portfolio.equity-up')).toBeLessThan(rank('taxes.conversion-schedule'));
    expect(rank('portfolio.fees')).toBeLessThan(rank('taxes.conversion-schedule'));
    // the spending rows: for this household the discretionary budget is small against its savings, so the 20% cut
    // ranks below the conversion schedule; the ordering is the engine's answer and is asserted as such
    expect(rank('spending.cut-20')).toBeGreaterThan(rank('portfolio.fees'));
    expect(row(r, 'portfolio.equity-up').chanceOfSuccessDelta).not.toBeNull();
    expect(row(r, 'portfolio.equity-down').chanceOfSuccessDelta).not.toBeNull();
    expect(row(r, 'portfolio.fees').chanceOfSuccessDelta).toBeNull();
    expect(row(r, 'taxes.turnover').extras?.['carriedUnrealisedGain']).toBeGreaterThan(0);
    expect(row(r, 'taxes.conversion-schedule').extras?.['totalConverted']).toBeGreaterThan(1_000_000);
    expect(r.beliefs.every((b) => b.effectSharePct === (b.effectOnNetWorthAtLongevity / Math.abs(r.baselineNetWorthAtLongevityToday)) * 100)).toBe(true);
    expect(r.unpriced.map((u) => u.leverId)).toEqual(['taxes.charitable-from-deferred']);
    expect(r.excluded).toEqual([]);
  }, 60_000);

  it('every choice row equals the difference between two engine runs with only that item changed', () => {
    const plan = fixtureHousehold();
    const t0 = performance.now();
    const r = priceLevers(plan, packs, { ...opts, mcPaths: 0 });
    const ms = performance.now() - t0;
    expect(r.timing.monteCarloPaths).toBe(0);
    const ctx = createLeverContext(plan, packs, opts);
    const base = ctx.baseline.headline.netWorthAtLongevityToday;
    expect(base).toBe(r.baselineNetWorthAtLongevityToday);
    let checked = 0;
    for (const module of Object.values(CATALOGUE)) {
      for (const entry of module.entries(plan, ctx)) {
        if (entry.applies(plan, ctx) === null || entry.unpriced !== undefined) continue;
        const applied = entry.apply(plan, ctx);
        const hook = entry.rates ? entry.rates(plan, ctx) : undefined;
        const after = runProjection(applied, packs, hook ? { ...opts, lean: true, yearlyReturnPct: (id, y) => hook(id, y).nominalMeanPct } : { ...opts, lean: true });
        expect(row(r, entry.id).effectOnNetWorthAtLongevity).toBeCloseTo(after.headline.netWorthAtLongevityToday - base, 4);
        checked++;
      }
    }
    expect(checked).toBe(r.choices.length);
    // pricing is pure: the plan is untouched
    expect(plan).toEqual(fixtureHousehold());
    // beliefs are paired runs too
    const pess = runProjection(plan, packs, { band: 'pessimistic', startYear: 2026, lean: true }).headline.netWorthAtLongevityToday;
    expect(r.beliefs.find((b) => b.leverId === 'belief.return-band:pessimistic')!.effectOnNetWorthAtLongevity).toBeCloseTo(pess - base, 4);
    console.log(`priceLevers without Monte Carlo: ${ms.toFixed(0)} ms, ${r.timing.projectionRuns} projection runs`);
    // A gross-regression guard, not a target: the hosted CI runner takes 2.0 to 2.6 s where a laptop takes under 1 s,
    // and criterion 32 sets no time (issue 15).
    expect(ms).toBeLessThan(10000);
  });
});

describe('lever marks and tiers (criterion 32b)', () => {
  it('fees: sure, reversible, one decision, payoff year one, do first; equity share: bet with a downside, in bets; conversion: irreversible, payoff after the RMD age', () => {
    const r = priceLevers(fixtureHousehold(), packs, opts);
    const fees = row(r, 'portfolio.fees');
    expect(fees.marks).toMatchObject({ certainty: 'sure', reversibility: 'reversible', effort: 'one-decision', payoffYear: 2026 });
    expect(fees.tier).toBe('do-first');
    expect(fees.effectOnNetWorthAtLongevity).toBeGreaterThan(0);
    const eq = row(r, 'portfolio.equity-up');
    expect(eq.marks!.certainty).toBe('bet');
    expect(eq.marks!.downside).toBeLessThan(0);
    expect(eq.tier).toBe('bets');
    const conv = row(r, 'taxes.conversion-schedule');
    expect(conv.marks!.reversibility).toBe('irreversible');
    expect(conv.marks!.payoffYear).not.toBeNull();
    expect(conv.marks!.payoffYear!).toBeGreaterThan(1969 + 75); // person-1 (born 1969) starts required distributions at 75
    expect(conv.tier).toBe('trade-offs');
    // no composite score anywhere on a row
    for (const c of r.choices) expect(Object.keys(c)).not.toContain('score');
  }, 60_000);

  it('the combined row is one run with every do-first lever applied and is less than the sum of those rows', () => {
    const plan = fixtureHousehold();
    const r = priceLevers(plan, packs, { ...opts, mcPaths: 0 });
    // alternatives in one exclusive group (the two spending cuts, the supplemental letters, the plan tiers, the
    // retirement-date moves) enter the combination once, by their largest row
    const ctx0 = createLeverContext(plan, packs, opts);
    const all = Object.values(CATALOGUE).flatMap((m) => m.entries(plan, ctx0));
    const seen = new Set<string>();
    const doFirst = r.choices.filter((c) => {
      if (c.tier !== 'do-first') return false;
      const g = all.find((e) => e.id === c.leverId)!.exclusiveGroup;
      if (g === undefined) return true;
      if (seen.has(g)) return false;
      seen.add(g);
      return true;
    });
    expect(doFirst.length).toBeGreaterThanOrEqual(3);
    expect(doFirst.map((c) => c.leverId)).toContain('portfolio.fees');
    expect(doFirst.map((c) => c.leverId)).toContain('spending.cut-20');
    expect(doFirst.map((c) => c.leverId)).not.toContain('spending.cut-10');
    expect(r.choices.find((c) => c.leverId === 'spending.cut-10')!.tier).toBe('do-first');
    // without paths a lever that trades mean against deviation is a bet, never do-first
    expect(r.choices.find((c) => c.leverId === 'portfolio.equity-up')!.tier).toBe('bets');
    expect(r.combinedDoFirst).not.toBeNull();
    const sum = doFirst.reduce((s, c) => s + c.effectOnNetWorthAtLongevity, 0);
    expect(r.combinedDoFirst!.sumOfRows).toBeCloseTo(sum, 4);
    expect(r.combinedDoFirst!.effectOnNetWorthAtLongevity).toBeLessThan(sum);
    expect(r.combinedDoFirst!.effectOnNetWorthAtLongevity).toBeGreaterThan(0);
    // recompute: apply the do-first levers in row order to one plan and run once
    const ctx = createLeverContext(plan, packs, opts);
    let combined = plan;
    for (const c of doFirst) {
      const entry = Object.values(CATALOGUE).flatMap((m) => m.entries(plan, ctx)).find((e) => e.id === c.leverId)!;
      combined = entry.apply(combined, ctx);
    }
    const after = runProjection(combined, packs, { ...opts, lean: true });
    expect(r.combinedDoFirst!.effectOnNetWorthAtLongevity).toBeCloseTo(after.headline.netWorthAtLongevityToday - ctx.baseline.headline.netWorthAtLongevityToday, 4);
    // tiers follow the marks: bets are the bet-certainty rows, do-first rows are sure and reversible or one-time with a gain
    for (const c of r.choices) {
      if (c.tier === 'bets') expect(c.marks!.certainty).toBe('bet');
      if (c.tier === 'do-first') {
        expect(c.marks!.certainty).toBe('sure');
        expect(['reversible', 'one-time']).toContain(c.marks!.reversibility);
        expect(c.effectOnNetWorthAtLongevity).toBeGreaterThan(0);
      }
    }
  });

  it('an exclusion decision removes the lever and lists it under excluded', () => {
    const plan = fixtureHousehold();
    plan.decisions.push({ id: 'dec-fees', kind: 'exclusion', statement: 'we keep our adviser', affects: [], madeOn: '2026-01-15', leverId: 'portfolio.fees' });
    const r = priceLevers(plan, packs, { ...opts, mcPaths: 0 });
    expect(r.choices.some((c) => c.leverId === 'portfolio.fees')).toBe(false);
    expect(r.excluded).toEqual([{ leverId: 'portfolio.fees', decisionId: 'dec-fees' }]);
    expect(r.combinedDoFirst!.effectOnNetWorthAtLongevity).toBeGreaterThan(0);
  });

  it('marks without Monte Carlo use the bands: downside is the pessimistic-band effect and certainty needs all three signs to agree', () => {
    const plan = fixtureHousehold();
    const r = priceLevers(plan, packs, { ...opts, mcPaths: 0 });
    const fees = row(r, 'portfolio.fees');
    const pessBase = runProjection(plan, packs, { band: 'pessimistic', startYear: 2026, lean: true }).headline.netWorthAtLongevityToday;
    const ctx = createLeverContext(plan, packs, opts);
    const entry = CATALOGUE['portfolio/fees']!.entries(plan, ctx)[0]!;
    const pessAfter = runProjection(entry.apply(plan, ctx), packs, { band: 'pessimistic', startYear: 2026, lean: true }).headline.netWorthAtLongevityToday;
    expect(fees.marks!.downside).toBeCloseTo(pessAfter - pessBase, 4);
    expect(fees.chanceOfSuccessDelta).toBeNull();
    // the claim-age rows flip sign between bands for this household, so they are bets even without paths
    expect(row(r, 'income.claim-age:person-1:62').marks!.certainty).toBe('bet');
    // with Monte Carlo on every row the equity row gets paths and the fee row stays sure
    const mc = priceLevers(plan, packs, { ...opts, mcPaths: 50 });
    expect(mc.timing.monteCarloPaths).toBe(50 * (mc.choices.length + 1));
    expect(mc.choices.every((c) => c.chanceOfSuccessDelta !== null)).toBe(true);
    expect(row(mc, 'portfolio.fees').marks!.certainty).toBe('sure');
  }, 60_000);
});

describe('decisions bind the levers (criterion 33, engine half)', () => {
  it('a decided relocation removes the probe and every relocation row while the conversion lever is priced inside the move', () => {
    const plan = noHealthcare(fixtureHousehold());
    plan.household.relocations = [
      { id: 'move-nv', when: { year: 2027, month: 1 }, homeLocationId: 'us/nv', taxResidence: 'us-nv', label: 'move to the zero-tax region' },
      { id: 'move-cheap', when: { year: 2040, month: 1 }, homeLocationId: 'us/ca/cheaptown', taxResidence: 'us-ca', label: 'later move' },
    ];
    // without a decision both relocations have rows and the probe is absent (the zero-tax residence is already on file)
    const free = priceLevers(plan, packs, { ...opts, mcPaths: 0 });
    expect(free.choices.some((c) => c.leverId === 'housing.relocation:move-nv')).toBe(true);
    expect(free.choices.some((c) => c.leverId === 'housing.relocation:move-cheap')).toBe(true);
    expect(free.choices.some((c) => c.leverId === 'housing.no-income-tax-probe')).toBe(false);
    // a row about an entity names it, so the app can read goals against it; rows about no entity carry no ids
    expect(row(free, 'housing.relocation:move-nv').entityIds).toEqual(['move-nv']);
    expect(row(free, 'portfolio.fees').entityIds).toBeUndefined();
    // the probe appears for the fixture household as it stands (no zero-tax residence yet)
    const plain = priceLevers(noHealthcare(fixtureHousehold()), packs, { ...opts, mcPaths: 0 });
    expect(plain.choices.some((c) => c.leverId === 'housing.no-income-tax-probe')).toBe(true);
    // decide the move
    plan.decisions.push({ id: 'dec-nv', kind: 'location', statement: 'we move to the zero-tax region in 2027, nowhere else', affects: [{ entity: 'relocation', id: 'move-nv' }], madeOn: '2026-02-01' });
    const bound = priceLevers(plan, packs, { ...opts, mcPaths: 0 });
    expect(bound.choices.some((c) => c.leverId.startsWith('housing.relocation:'))).toBe(false);
    expect(bound.choices.some((c) => c.leverId === 'housing.no-income-tax-probe')).toBe(false);
    const conv = row(bound, 'taxes.conversion-schedule');
    expect(conv.applicableBecause).toMatch(/zero-state-tax years/);
    expect(conv.extras?.['totalConverted']).toBeGreaterThan(0);
    const ctx = createLeverContext(plan, packs, opts);
    expect(ctx.baseline.conversions.window!.zeroStateTaxYears.length).toBeGreaterThan(0);
    // everything else is still priced
    expect(bound.choices.some((c) => c.leverId === 'portfolio.fees')).toBe(true);
    expect(bound.choices.some((c) => c.leverId === 'spending.cut-10')).toBe(true);
  });

  it('a decided itinerary stays out of every spending-cut row while its cost stays in the ledger', () => {
    const plan = fixtureHousehold();
    plan.itineraries.push({ id: 'asia', label: 'six months in Asia', legs: [{ locationId: 'us/ca/cheaptown', nights: 180, lodgingPerNight: 90, dailySpend: { groceries: 20, dining: 40, leisure: 25 }, transportToNext: 4_000 }], recurrence: 'annual', firstYear: 2030, lastYear: null });
    plan.calendar.patterns.push({ id: 'asia-years', fromYear: 2030, toYear: null, segments: [{ startMonth: 1, endMonth: 6, locationId: 'us/ca/cheaptown', housing: 'itinerary', itineraryId: 'asia' }] });
    const ctx = createLeverContext(plan, packs, opts);
    expect(ctx.baseline.headline.lifetimeTravel).toBeGreaterThan(0);
    // undecided: the cuts scale the legs
    const cut = CATALOGUE['spending/cut-20']!.entries(plan, ctx)[0]!;
    expect(cut.apply(plan, ctx).itineraries[0]!.legs[0]!.lodgingPerNight).toBeCloseTo(72, 10);
    // decided: the legs are untouched by every spending-cut row, and the ledger still carries the trip
    plan.decisions.push({ id: 'dec-asia', kind: 'lifestyle', statement: 'we keep the six months in Asia', affects: [{ entity: 'itinerary', id: 'asia' }], madeOn: '2026-02-01' });
    const ctx2 = createLeverContext(plan, packs, opts);
    for (const file of ['spending/cut-10', 'spending/cut-20', 'spending/shape', 'spending/guardrails']) {
      for (const entry of CATALOGUE[file]!.entries(plan, ctx2)) {
        const applied = entry.apply(plan, ctx2);
        expect(applied.itineraries).toEqual(plan.itineraries);
        expect(applied.calendar).toEqual(plan.calendar);
      }
    }
    expect(ctx2.baseline.headline.lifetimeTravel).toBeCloseTo(ctx.baseline.headline.lifetimeTravel, 6);
    const r = priceLevers(plan, packs, { ...opts, mcPaths: 0 });
    expect(r.choices.some((c) => c.leverId === 'spending.cut-20')).toBe(true);
    // a decided budget line is likewise left alone by the cuts
    const plan2 = fixtureHousehold();
    plan2.budget.find((l) => l.id === 'dining')!.decisionId = 'dec-dining';
    plan2.decisions.push({ id: 'dec-dining', kind: 'lifestyle', statement: 'we eat out', affects: [{ entity: 'budget', id: 'dining' }], madeOn: '2026-02-01' });
    const ctx3 = createLeverContext(plan2, packs, opts);
    const cut10 = CATALOGUE['spending/cut-10']!.entries(plan2, ctx3)[0]!.apply(plan2, ctx3);
    expect(cut10.budget.find((l) => l.id === 'dining')!.amount).toBe(900);
    expect(cut10.budget.find((l) => l.id === 'leisure')!.amount).toBeCloseTo(720, 10);
    // a decided one-time expense has no defer or drop row; a healthcare decision removes tier and supplemental rows
    const plan3 = fixtureHousehold();
    plan3.oneTime.push({ id: 'boat', label: 'boat', amount: 80_000, when: { year: 2031, month: 6 }, category: 'leisure' });
    const open = priceLevers(plan3, packs, { ...opts, mcPaths: 0 });
    expect(open.choices.some((c) => c.leverId === 'spending.one-time-defer:boat')).toBe(true);
    expect(open.choices.some((c) => c.leverId === 'health.tier:bronze')).toBe(true);
    plan3.decisions.push({ id: 'dec-boat', kind: 'lifestyle', statement: 'we buy the boat', affects: [{ entity: 'oneTime', id: 'boat' }], madeOn: '2026-02-01' });
    plan3.decisions.push({ id: 'dec-health', kind: 'healthcare', statement: 'silver then letter G', affects: [], madeOn: '2026-02-01' });
    const closed = priceLevers(plan3, packs, { ...opts, mcPaths: 0 });
    expect(closed.choices.some((c) => c.leverId.startsWith('spending.one-time-'))).toBe(false);
    expect(closed.choices.some((c) => c.leverId.startsWith('health.tier:') || c.leverId.startsWith('health.supplemental:'))).toBe(false);
  });
});
