// Issue 120: a mortgage with a balance but no payment made every year's tax NaN, and one with no rate was priced at 0%.
// The projection names the missing field with a PlanError instead.
import { describe, expect, it } from 'vitest';
import { shippedPacks } from './fixtures/shipped.js';
import { CONTRACT_HOUSEHOLDS, PlanError, runProjection, type Plan } from '../src/index.js';

const packs = shippedPacks('2026-11-07');
const condo = { id: 'condo', label: 'Condo', locationId: 'us/wa', value: 500_000, isPrimaryHome: false, propertyTaxAnnual: 5_000, insuranceAnnual: 1_500, maintenancePctOfValue: 1, appreciationCategory: 'housing' };
const withMortgage = (mortgage?: Record<string, unknown>): Plan => {
  const p = CONTRACT_HOUSEHOLDS.find((h) => h.id === 'early-retiree')!.plan();
  p.realEstate = [{ ...condo, ...(mortgage === undefined ? {} : { mortgage }) } as never];
  return p;
};
const run = (p: Plan) => runProjection(p, packs, { band: 'expected', startYear: 2026 });
const caught = (p: Plan): unknown => {
  try {
    run(p);
  } catch (e) {
    return e;
  }
  return undefined;
};

describe('a mortgage the projection cannot price is named (issue 120)', () => {
  it('a balance with a rate but no payment names mortgage.paymentMonthly', () => {
    const e = caught(withMortgage({ balance: 300_000, ratePct: 6 }));
    expect(e).toBeInstanceOf(PlanError);
    expect((e as Error).message).toContain('realEstate.condo.mortgage.paymentMonthly');
  });

  it('a balance alone names the missing fields, never NaN', () => {
    const e = caught(withMortgage({ balance: 300_000 }));
    expect(e).toBeInstanceOf(PlanError);
    expect((e as Error).message).toMatch(/realEstate\.condo\.mortgage\.(ratePct|paymentMonthly)/);
  });

  it('a balance with a payment but no rate names mortgage.ratePct', () => {
    const e = caught(withMortgage({ balance: 300_000, paymentMonthly: 2_000 }));
    expect(e).toBeInstanceOf(PlanError);
    expect((e as Error).message).toContain('realEstate.condo.mortgage.ratePct');
  });

  it('an empty mortgage and one with no balance project as no mortgage', () => {
    const none = run(withMortgage()).years.at(-1)!.netWorthEnd;
    for (const m of [{}, { ratePct: 6 }, { paymentMonthly: 2_000 }, { balance: 0 }]) {
      const out = run(withMortgage(m));
      expect(out.years.at(-1)!.netWorthEnd).toBe(none);
      expect(out.warnings.some((w) => w.includes('NaN'))).toBe(false);
    }
  });

  // push review of c55b52f: a planned purchase must not carry a mortgage at all, so that is what the error says
  it('a planned purchase with a half-filled mortgage gets the planned-purchase error, not a missing rate', () => {
    const p = withMortgage({ balance: 300_000 });
    (p.realEstate[0] as unknown as Record<string, unknown>).plannedPurchase = { when: { year: 2030, month: 6 }, fromAccountId: 'cash' };
    const e = caught(p);
    expect(e).toBeInstanceOf(PlanError);
    expect((e as Error).message).toContain('plannedPurchase.loan');
  });

  it('a complete mortgage projects with no NaN', () => {
    const out = run(withMortgage({ balance: 300_000, ratePct: 6, paymentMonthly: 2_000 }));
    expect(out.warnings.some((w) => w.includes('NaN'))).toBe(false);
    expect(Number.isFinite(out.years.at(-1)!.netWorthEnd)).toBe(true);
  });
});
