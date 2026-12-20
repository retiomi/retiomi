// Decision 71: the eight contract households on the shipped packs. Each must project under all three bands and Monte
// Carlo without throwing, hold the hand-checked facts below, and reproduce its pinned yearly figures to the cent
// (contract-households.snap.json). A code change that moves a pinned figure is a behaviour change: Decisions 64 and
// 67 promise none through the platform refactor. A pack refresh legitimately moves them; regenerate the file with
// UPDATE_CONTRACT=1 and say in the commit which pack table moved them. A missing file fails; it is never recreated
// silently.
//
// What is pinned, per household: readable yearly figures for every band (for diagnosis), a digest of the whole
// projection for every band (every month, year, tax and healthcare row, attribution, milestones, conversion report,
// provenance and warnings, numbers to the cent), and the full Monte Carlo result on a fixed seed.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { shippedPacks } from './fixtures/shipped.js';
import { CONTRACT_HOUSEHOLDS, contractHousehold, runMonteCarlo, runProjection, type MonteCarloResult, type Plan, type Projection } from '../src/index.js';

const SNAP = fileURLToPath(new URL('./contract-households.snap.json', import.meta.url));
// A fixed day, so a table's expiry never moves the pinned figures; refresh it with the figures.
const packs = shippedPacks('2026-11-12');
const startYear = 2026;

const cents = (n: number) => Math.round(n * 100) / 100;
const BANDS = ['pessimistic', 'expected', 'optimistic'] as const;
type Band = (typeof BANDS)[number];

/** Every number to the cent and every object's keys sorted, so the digest depends on values, not on key order. */
function canonical(v: unknown): unknown {
  if (typeof v === 'number') return Number.isFinite(v) ? cents(v) : String(v);
  if (Array.isArray(v) || ArrayBuffer.isView(v)) return Array.from(v as ArrayLike<unknown>, canonical);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]));
  return v;
}
// Decision 102 added the estate after tax to the headline. Those keys are left out of the pin, so the snapshot taken
// before them still holds byte for byte: every figure that existed is unchanged to the cent.
const ADDED_HEADLINE_KEYS = new Set(['estateAfterTaxFuture', 'estateAfterTaxToday', 'heirsTaxRatePct']);
// Decision 103 added the marketplace income test to each marketplace year's row, left out the same way.
const withoutAdded = (p: Projection): Projection => ({
  ...p,
  headline: Object.fromEntries(Object.entries(p.headline).filter(([k]) => !ADDED_HEADLINE_KEYS.has(k))) as Projection['headline'],
  years: p.years.map(({ marketplaceIncomeTest: _added, ...y }) => y),
});
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');

function pinnedMonteCarlo(mc: MonteCarloResult) {
  return canonical({ successRatePct: mc.successRatePct, failing: mc.failing, endingWealthPercentiles: mc.endingWealthPercentiles, netWorthBandsByYear: mc.netWorthBandsByYear });
}

function pinned(p: Projection) {
  return {
    headline: Object.fromEntries(Object.entries(p.headline).filter(([, v]) => typeof v === 'number').map(([k, v]) => [k, cents(v as number)])),
    years: p.years.map((y) => ({
      year: y.year,
      income: cents(y.income),
      benefits: cents(y.benefits),
      expenses: cents(y.expenses),
      healthcare: cents(y.healthcare),
      taxes: cents(y.taxes.total),
      stateTax: cents(y.taxes.stateTax),
      penalties: cents(y.taxes.penalties),
      withdrawals: cents(y.withdrawals),
      rmd: cents(y.rmd),
      liquidEnd: cents(y.liquidEnd),
      netWorthEnd: cents(y.netWorthEnd),
      balancesEnd: Object.fromEntries(Object.entries(y.balancesEnd).map(([k, v]) => [k, cents(v)])),
    })),
  };
}

function project(plan: Plan, band: Band = 'expected') {
  return runProjection(plan, packs, { band, startYear });
}

function pinHousehold(plan: () => Plan) {
  const bands = Object.fromEntries(BANDS.map((band) => {
    const p = withoutAdded(project(plan(), band));
    return [band, { digest: digest(p), ...pinned(p) }];
  }));
  return { bands, monteCarlo: pinnedMonteCarlo(runMonteCarlo(plan(), packs, { band: 'expected', paths: 100, seed: 7, startYear })) };
}

const actual = Object.fromEntries(CONTRACT_HOUSEHOLDS.map((h) => [h.id, pinHousehold(h.plan)]));

describe('contract households (Decision 71)', () => {
  it('there are eight, with distinct ids, and each plan call returns a fresh copy', () => {
    expect(CONTRACT_HOUSEHOLDS).toHaveLength(8);
    expect(new Set(CONTRACT_HOUSEHOLDS.map((h) => h.id)).size).toBe(8);
    const a = contractHousehold('early-retiree')!;
    a.accounts[0]!.balance = 1;
    expect(contractHousehold('early-retiree')!.accounts[0]!.balance).toBe(2_000_000);
    expect(contractHousehold('nope')).toBeUndefined();
  });

  for (const h of CONTRACT_HOUSEHOLDS) {
    it(`${h.id}: projects under every band and Monte Carlo`, () => {
      for (const band of ['pessimistic', 'expected', 'optimistic'] as const) {
        const p = project(h.plan(), band);
        expect(Number.isFinite(p.headline.netWorthAtLongevityToday)).toBe(true);
        expect(p.years.length).toBeGreaterThan(20);
      }
      const mc = runMonteCarlo(h.plan(), packs, { band: 'expected', paths: 100, seed: 7, startYear });
      expect(mc.paths).toBe(100);
    }, 60_000);
  }

  it('hand-checked facts', () => {
    const run = (id: string) => project(contractHousehold(id)!);
    const at = (p: Projection, y: number) => p.years.find((r) => r.year === y)!;
    // Moving states: California taxes the year before the move; Nevada levies none once the move year is past.
    const moving = run('moving-states');
    expect(at(moving, 2027).taxes.stateTax).toBeGreaterThan(0);
    for (const r of moving.years.filter((r) => r.year >= 2029)) expect(r.taxes.stateTax).toBe(0);
    // Florida, Texas and Tennessee levy no individual income tax in any year.
    for (const id of ['claiming-ages', 'sell-the-home', 'medicare-single', 'with-pension', 'spend-to-zero']) {
      for (const r of run(id).years) expect(r.taxes.stateTax).toBe(0);
    }
    // Early retiree, born 1981-04, claims at 67: no benefit before 2048, a benefit in 2049.
    const early = run('early-retiree');
    for (const r of early.years.filter((r) => r.year < 2048)) expect(r.benefits).toBe(0);
    expect(at(early, 2049).benefits).toBeGreaterThan(0);
    // Claiming ages: Person 2 (born 1966-01) claims at 62, so benefits start in 2028; nothing in 2027 after work stops.
    const claiming = run('claiming-ages');
    expect(at(claiming, 2027).benefits).toBe(0);
    expect(at(claiming, 2028).benefits).toBeGreaterThan(0);
    // Medicare single, born 1956-10: required distributions start at 73, in 2029, and not before.
    const single = run('medicare-single');
    expect(at(single, 2028).rmd).toBe(0);
    expect(at(single, 2029).rmd).toBeGreaterThan(0);
    // With pension: $48k a year from 2028 with no cost-of-living rise, so 2029 income is at least the pension.
    const pension = run('with-pension');
    expect(at(pension, 2029).income).toBeGreaterThanOrEqual(48_000);
    // Conversion window: $60k converted each year 2032-2036 and recognised as income that year; none in 2031 or 2037.
    const conv = run('conversion-window');
    for (const y of [2032, 2033, 2034, 2035, 2036]) {
      expect(at(conv, y).conversions).toBe(60_000);
      expect(at(conv, y).taxes.recognised.conversions).toBe(60_000);
    }
    expect(at(conv, 2031).conversions).toBe(0);
    expect(at(conv, 2037).conversions).toBe(0);
    // Sell the home: home equity is gone after the 2031 sale.
    const sell = run('sell-the-home');
    expect(at(sell, 2030).homeEquityEnd).toBeGreaterThan(1_000_000);
    expect(at(sell, 2032).homeEquityEnd).toBe(0);
    // Additional Medicare Tax (#21): $380k of joint wages in 2026 pays 0.9% of the wages over $250k; 2028 has no wages.
    expect(at(moving, 2026).wages).toBeGreaterThan(250_000);
    expect(at(moving, 2026).taxes.additionalMedicareTax).toBeCloseTo(0.009 * (at(moving, 2026).wages - 250_000), 6);
    expect(at(moving, 2028).wages).toBe(0);
    expect(at(moving, 2028).taxes.additionalMedicareTax).toBe(0);
  });

  it('no year is committed with a credit, or as Medicaid, at an income that does not earn it (Decision 92)', () => {
    let marketplaceRows = 0;
    for (const h of CONTRACT_HOUSEHOLDS) {
      for (const band of BANDS) {
        const p = runProjection(h.plan(), packs, { band, startYear });
        for (const row of p.healthcare.filter((x) => x.cliff)) {
          marketplaceRows++;
          const magi = p.years.find((y) => y.year === row.year)!.magi;
          if (row.credit > 0) expect(magi, `${h.id} ${band} ${row.year}`).toBeGreaterThanOrEqual(row.cliff!.floorIncome!);
          if (row.medicaid) expect(magi, `${h.id} ${band} ${row.year}`).toBeLessThan(row.cliff!.floorIncome!);
        }
      }
    }
    expect(marketplaceRows).toBeGreaterThan(100);
  });

  it('every pinned figure is reproduced to the cent', () => {
    if (process.env['UPDATE_CONTRACT'] === '1') writeFileSync(SNAP, JSON.stringify(actual, null, 1) + '\n');
    if (!existsSync(SNAP)) throw new Error('contract-households.snap.json is missing; it is never recreated silently. Restore it, or regenerate it with UPDATE_CONTRACT=1 and say why in the commit.');
    const expected = JSON.parse(readFileSync(SNAP, 'utf8'));
    expect(actual).toEqual(expected);
  });
});
