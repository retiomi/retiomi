// Decision 86: pension detail. A set yearly rise from the start, a taxable share for payments that return money
// paid in after tax, and the plan's own lump-sum offer priced by the election lever. A pension without them
// projects as before (the contract households pin that).
import { describe, expect, it } from 'vitest';
import { shippedPacks } from './fixtures/shipped.js';
import { CONTRACT_HOUSEHOLDS, runProjection, streamGrowth, taxableShare, type Plan } from '../src/index.js';
import { lumpSum, module as election } from '../src/levers/catalogue/income-and-insurance/pension-election.js';

const packs = shippedPacks('2026-11-07');
const startYear = 2026;
const plan = (): Plan => CONTRACT_HOUSEHOLDS.find((h) => h.id === 'with-pension')!.plan();
const run = (p: Plan) => runProjection(p, packs, { band: 'expected', startYear });
const pensionOf = (p: Plan) => p.income.find((s) => s.id === 'pension-1')!;
const at = (p: Plan, y: number) => run(p).years.find((r) => r.year === y)!;

describe('pension detail (Decision 86)', () => {
  it('a set yearly rise: the first year as given, then up by the percent each January', () => {
    const p = plan();
    pensionOf(p).colaFixedPct = 2;
    const proj = run(p);
    const y = (yr: number) => proj.years.find((r) => r.year === yr)!.incomeBySource.pension;
    expect(y(2028)).toBeCloseTo(48_000, 6);
    expect(y(2029)).toBeCloseTo(48_960, 6);
    expect(y(2030)).toBeCloseTo(49_939.2, 6);
    // it wins over a category, and has no effect on a work stream
    expect(streamGrowth({ ...pensionOf(p), colaCategory: 'general' }, 2030, () => 9)).toBeCloseTo(1.0404, 9);
    expect(streamGrowth({ ...p.income[0]!, colaFixedPct: 2, colaCategory: 'none' }, 2030, () => 9)).toBe(1);
  });

  it('a taxable share: only that part of each payment is taxed, and the cash received is unchanged', () => {
    const full = plan();
    const part = plan();
    pensionOf(part).taxablePct = 60;
    const a = at(full, 2028);
    const b = at(part, 2028);
    expect(b.incomeBySource.pension).toBeCloseTo(a.incomeBySource.pension, 6);
    // 40% of the payments leave income; lower income also raises the marketplace credit, so the cash (and its
    // interest) moves a little: within 2% of the share
    expect((a.taxes.agi - b.taxes.agi) / (48_000 * 0.4)).toBeGreaterThan(0.98);
    expect((a.taxes.agi - b.taxes.agi) / (48_000 * 0.4)).toBeLessThan(1.02);
    expect(b.taxes.total).toBeLessThan(a.taxes.total);
    expect(taxableShare({ ...pensionOf(part), taxable: false })).toBe(0);
    expect(taxableShare({ ...p0(), kind: 'work', taxablePct: 10 })).toBe(1);
  });

  it('the election lever prices the plan\'s own offer, kept at its stated dollars, and an estimate only without one', () => {
    const p = plan();
    expect(lumpSum(pensionOf(p))).toBeCloseTo(48_000 / 0.06, 6);
    pensionOf(p).lumpSumOffer = 650_000;
    const entry = election.entries(p, { startYear } as never).find((e) => e.id === 'income.pension-election:pension-1')!;
    expect(entry.description).toContain("the plan's lump-sum offer of 650,000");
    const after = entry.apply(p, { startYear } as never);
    const lump = after.income.find((s) => s.id === 'pension-1:lump-sum')!;
    expect(lump).toMatchObject({ kind: 'windfall', amountPerYear: 650_000, colaCategory: 'none', taxable: false });
    expect(after.income.some((s) => s.id === 'pension-1')).toBe(false);
  });
});

function p0() {
  return pensionOf(plan());
}
