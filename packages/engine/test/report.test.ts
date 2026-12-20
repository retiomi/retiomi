// Decision 73: the report figures. The money flow balances in every year and over the whole plan, its net equals what
// the liquid accounts gained or lost beyond growth, the employer match and the household's own contributions, and every
// other report adds up to the projection's own totals.
import { describe, expect, it } from 'vitest';
import { shippedPacks } from './fixtures/shipped.js';
import { buildReport, CONTRACT_HOUSEHOLDS, contractHousehold, lifetimeFigures, runProjection, sumRecord, type MoneyFlow } from '../src/index.js';

const packs = shippedPacks('2026-11-07');
const sum = (xs: readonly { value: number }[]) => xs.reduce((s, x) => s + x.value, 0);
const sumF = (xs: readonly { future: number }[]) => xs.reduce((s, x) => s + x.future, 0);

function balanced(f: MoneyFlow) {
  expect(Math.abs(sum(f.sources) - sum(f.uses))).toBeLessThan(0.01);
  expect(Math.abs(sumF(f.sources) - sumF(f.uses))).toBeLessThan(0.01);
  expect(Math.abs(f.total - sum(f.sources))).toBeLessThan(0.01);
  for (const p of [...f.sources, ...f.uses]) expect(p.value).toBeGreaterThanOrEqual(0);
  // the same parts in the same order every year, and never both directions at once
  expect(f.sources.map((p) => p.key)).toEqual(['work', 'socialInsurance', 'pension', 'annuity', 'rental', 'passive', 'windfall', 'other', 'homeSale', 'fromSavings']);
  expect(f.uses.map((p) => p.key)).toEqual(['living', 'housing', 'healthcare', 'travel', 'other', 'debtPayments', 'oneTime', 'homePurchase', 'incomeTax', 'capitalGainsTax', 'otherFederalTax', 'stateTax', 'contributions', 'toSavings']);
  const from = f.sources.find((p) => p.key === 'fromSavings')!.value;
  const to = f.uses.find((p) => p.key === 'toSavings')!.value;
  expect(from > 0 && to > 0).toBe(false);
}

describe.each(CONTRACT_HOUSEHOLDS.map((h) => [h.id, h] as const))('report for %s', (id) => {
  const plan = contractHousehold(id)!;
  const p = runProjection(plan, packs, { band: 'expected', startYear: 2026 });
  const r = buildReport(plan, p);

  it('balances the money flow in every year and over the whole plan', () => {
    expect(r.flows.byYear).toHaveLength(p.years.length);
    r.flows.byYear.forEach(balanced);
    balanced(r.flows.lifetime);
  });

  it('nets to what the liquid accounts gained or lost beyond growth, the match and own contributions', () => {
    p.years.forEach((y, i) => {
      const a = p.attribution.byYear[i]!;
      const net = r.table[i]!.future.savedOrDrawn;
      const liquidChange = y.liquidEnd - y.liquidStart;
      expect(Math.abs(liquidChange - (net + y.contributionsOwn + sumRecord(a.growthByAccount) + a.contributions))).toBeLessThan(1);
    });
  });

  it('splits income by source without losing any', () => {
    for (const y of p.years) expect(Math.abs(sumRecord(y.incomeBySource) - y.income)).toBeLessThan(0.01);
  });

  it('builds the spending tree to the lifetime spending figure', () => {
    const life = lifetimeFigures(p).spending;
    expect(Math.abs(r.spending.lifetime.value - life.today)).toBeLessThan(1);
    expect(Math.abs(r.spending.lifetime.future - life.future)).toBeLessThan(1);
    for (const g of r.spending.lifetime.children ?? []) expect(Math.abs(g.value - sum(g.children ?? []))).toBeLessThan(0.01);
  });

  it('stacks net worth and taxes to their totals', () => {
    r.years.forEach((_, i) => {
      expect(Math.abs(r.netWorth.series.reduce((s, x) => s + x.values[i]!, 0) - r.netWorth.total[i]!)).toBeLessThan(1);
      expect(Math.abs(r.taxes.series.reduce((s, x) => s + x.values[i]!, 0) - r.taxes.total[i]!)).toBeLessThan(0.01);
      expect(Math.abs(r.table[i]!.today.netWorthEnd - r.netWorth.total[i]!)).toBeLessThan(0.01);
    });
  });
});

describe('report deflators', () => {
  it('reads the lived deflator when asked and keeps future dollars the same', () => {
    const plan = contractHousehold(CONTRACT_HOUSEHOLDS[1]!.id)!;
    const p = runProjection(plan, packs, { band: 'expected', startYear: 2026 });
    const g = buildReport(plan, p, 'general');
    const l = buildReport(plan, p, 'lived');
    expect(l.table.map((t) => t.future)).toEqual(g.table.map((t) => t.future));
    const last = p.years.length - 1;
    expect(l.table[last]!.today.netWorthEnd).toBeCloseTo(p.years[last]!.netWorthEnd / p.years[last]!.livedDeflator, 6);
  });
});
