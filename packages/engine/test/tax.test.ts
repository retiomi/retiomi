// Criterion 13a: dividend and turnover tax against a worksheet, and the asset-location pair (same holding in a
// tax-deferred account) reduces the tax by the worksheet amount and leaves total return unchanged. Criterion 13, the
// tax calculation on its own, is tested in @planner/tax.

import { describe, expect, it } from 'vitest';
import { bracketTax, runProjection, type Plan } from '../src/index.js';
import { simpleHousehold } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

const packs = fixturePacks();

describe('dividend and turnover tax (criterion 13a)', () => {
  function holder(treatment: 'taxable' | 'taxDeferred'): Plan {
    const plan = simpleHousehold(99);
    plan.accounts = [
      treatment === 'taxable'
        ? { id: 'fund', label: 'fund', ownerId: 'person-1', taxTreatment: 'taxable', balance: 1_000_000, returnKey: 'seven', taxable: { costBasis: 600_000, turnoverPct: 10, dividendYieldPct: 2, qualifiedSharePct: 100 }, contributions: [] }
        : { id: 'fund', label: 'fund', ownerId: 'person-1', taxTreatment: 'taxDeferred', balance: 1_000_000, returnKey: 'seven', contributions: [] },
      { id: 'cash', label: 'cash', ownerId: 'person-1', taxTreatment: 'cash', balance: 500_000, returnKey: 'zero', contributions: [] },
    ];
    plan.assumptions.returnProfile.perAccount['seven'] = { pessimistic: { nominalMeanPct: 7, deviationPct: 10 }, expected: { nominalMeanPct: 7, deviationPct: 10 }, optimistic: { nominalMeanPct: 7, deviationPct: 10 } };
    return plan;
  }

  it('matches the worksheet within $50 and the asset-location pair differs by exactly that tax with equal total return', () => {
    // Worksheet, year 2026: monthly total return g; dividend each month = balance x 2%/12 reinvested (basis up);
    // December sells 10% realising gain x (1 - basis/balance).
    const g = Math.pow(1.07, 1 / 12) - 1;
    let bal = 1_000_000;
    let basis = 600_000;
    let dividends = 0;
    let growth = 0;
    for (let m = 1; m <= 12; m++) {
      const d = (bal * 0.02) / 12;
      dividends += d;
      basis += d;
      growth += bal * g;
      bal *= 1 + g;
    }
    const sold = bal * 0.1;
    const gain = sold * (1 - basis / bal);
    // Single filer: 60,000 pension; preference income = dividends + gain
    const pref = dividends + gain;
    const taxable = 60_000 + pref - 15_000;
    const ordinaryTaxable = taxable - pref; // 45,000
    const fedOrdinary = 12_000 * 0.1 + (ordinaryTaxable - 12_000) * 0.12;
    const fedGains = Math.max(0, taxable - 48_000) * 0.15; // zero band to 48,000 then 15%
    const caSingle: [number | null, number][] = [[10_000, 1], [25_000, 2], [40_000, 4], [55_000, 6], [70_000, 8], [350_000, 9.3], [null, 12.3]];
    const ca = (income: number) => bracketTax(income, caSingle.map(([upTo, rate]) => ({ upTo, rate })), 1);
    const worksheetTaxable = fedOrdinary + fedGains + ca(60_000 + pref - 5_500);
    const worksheetDeferred = fedOrdinary + ca(60_000 - 5_500);

    const a = runProjection(holder('taxable'), packs, { band: 'expected', startYear: 2026 });
    const b = runProjection(holder('taxDeferred'), packs, { band: 'expected', startYear: 2026 });
    const ya = a.years[0]!;
    const yb = b.years[0]!;
    expect(ya.taxes.recognised.dividends).toBeCloseTo(dividends, 4);
    expect(ya.taxes.recognised.realisedGains).toBeCloseTo(gain, 4);
    expect(Math.abs(ya.taxes.total - worksheetTaxable)).toBeLessThan(50);
    expect(ya.taxes.total).toBeCloseTo(worksheetTaxable, 4);
    expect(yb.taxes.total).toBeCloseTo(worksheetDeferred, 4);
    expect(ya.taxes.total - yb.taxes.total).toBeCloseTo(worksheetTaxable - worksheetDeferred, 4);
    // total return is the same holding in either wrapper
    expect(ya.growth['fund']).toBeCloseTo(growth, 4);
    expect(yb.growth['fund']).toBeCloseTo(growth, 4);
    expect(ya.balancesEnd['fund']).toBeCloseTo(yb.balancesEnd['fund']!, 4);
  });
});
