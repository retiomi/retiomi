// Decision 101 in the projection: the fixture household's two salaries ($250,000 and $180,000) pay payroll tax per person
// on the shipped 2026 row, counted in the year's federal tax, its surcharges, and the report's "other federal tax".
import { describe, expect, it } from 'vitest';
import { buildReport, runProjection } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';
import { shippedPacks } from './fixtures/shipped.js';

const packs = shippedPacks('2026-11-22');
const p = runProjection(fixtureHousehold(), packs, { band: 'expected', startYear: 2026 });
const y = p.years.find((r) => r.year === 2026)!;

describe('payroll tax in the projection (Decision 101)', () => {
  it('2026 charges 6.2% x (184,500 + 180,000) + 1.45% x 430,000 = 28,834', () => {
    expect(y.taxes.payrollTax).toBeCloseTo(28_834, 2);
  });

  it('is part of the year total and its surcharges', () => {
    const t = y.taxes;
    expect(t.total).toBeCloseTo(t.ordinaryTax + t.capitalGainsTax + t.surtax + t.additionalMedicareTax + t.payrollTax + t.selfEmploymentTax + t.penalties + t.stateTax, 6);
    const a = p.attribution.byYear.find((b) => b.year === 2026)!;
    expect(a.taxes.surcharges).toBeCloseTo(t.surtax + t.additionalMedicareTax + t.payrollTax + t.selfEmploymentTax, 6);
    expect(a.taxes.surcharges).toBeGreaterThanOrEqual(t.payrollTax);
  });

  it('is in the report\'s "other federal tax"', () => {
    const r = buildReport(fixtureHousehold(), p);
    const other = r.taxes.series.find((s) => s.key === 'otherFederalTax')!.values[0]!;
    const t = y.taxes;
    expect(other * y.deflator).toBeCloseTo(t.surtax + t.additionalMedicareTax + t.payrollTax + t.selfEmploymentTax + t.penalties, 2);
  });
});
