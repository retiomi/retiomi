// Criterion 29 (commutative sweep half): with equal marginal rates at conversion and at withdrawal, converted and
// unconverted scenarios end within rounding of each other after tax at every return rate from 4% to 12%; with a lower
// rate at conversion the converted scenario ends ahead by an amount that grows with the return.
// The engine pays a year's tax in December, so money converted in January grows for a year before its tax leaves the
// account. That timing gap is the engine's convention, not the commutative rule, so the sweep sets the conversion
// year's return to zero through the yearly-return hook and a separate test pins the gap to its closed form.

import { describe, expect, it } from 'vitest';
import { COUNTRY_MODULES, runProjection, usModule, type Plan, emptyUsPlan } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';
import { FLAT_FEDERAL_PCT, FLAT_STATE_PCT, flatPacks } from './fixtures/packs.js';

const packs = flatPacks();
const X = 400_000;
const START = 2026;

/** One retired person in the flat-tax country, spending from zero-growth cash so nothing else is ever sold. */
function sweepHousehold(home: 'flatland/taxed' | 'flatland/free', converted: boolean): Plan {
  const base = fixtureHousehold();
  const residence = home === 'flatland/taxed' ? 'flat-taxed' : 'flat-free';
  return {
    ...base,
    id: converted ? 'sweep-converted' : 'sweep-unconverted',
    household: {
      people: [{ id: 'person-1', label: 'person-1', birth: { year: 1966, month: 1 }, retirement: { year: 2025, month: 12 }, longevityAge: 74 }],
      homeLocationId: home,
      taxResidence: residence,
      relocations: [],
    },
    accounts: [
      { id: 'ira', label: 'ira', ownerId: 'person-1', taxTreatment: 'taxDeferred', balance: 1_000_000, returnKey: 'equity', contributions: [] },
      { id: 'roth', label: 'roth', ownerId: 'person-1', taxTreatment: 'taxFree', balance: 0, returnKey: 'equity', contributions: [] },
      { id: 'cash', label: 'cash', ownerId: 'person-1', taxTreatment: 'cash', balance: 1_000_000, returnKey: 'zero', contributions: [] },
    ],
    realEstate: [],
    income: [],
    budget: [{ id: 'living', category: 'other', label: 'living', amount: 4_000, frequency: 'monthly', essential: true, deductible: false, start: null, end: null, scope: 'everywhere' }],
    modules: { us: emptyUsPlan('single') },
    transfers: converted ? [{ id: 'conv', kind: 'conversion', fromAccountId: 'ira', toAccountId: 'roth', amount: X, when: { year: START, month: 1 }, taxFromAccountId: 'roth' }] : [],
    assumptions: {
      ...base.assumptions,
      returnProfile: {
        preset: 'custom',
        perAccount: {
          equity: { pessimistic: { nominalMeanPct: 7, deviationPct: 0 }, expected: { nominalMeanPct: 7, deviationPct: 0 }, optimistic: { nominalMeanPct: 7, deviationPct: 0 } },
          zero: { pessimistic: { nominalMeanPct: 0, deviationPct: 0 }, expected: { nominalMeanPct: 0, deviationPct: 0 }, optimistic: { nominalMeanPct: 0, deviationPct: 0 } },
        },
      },
    },
  };
}

const years = 15; // 2026..2040
// flatland is a fixture country with flat tax tables run under the US module's rules.
const countryModules = { ...COUNTRY_MODULES, flatland: usModule };
const run = (plan: Plan, r: number, firstYearZero: boolean) =>
  runProjection(plan, packs, {
    countryModules,
    band: 'expected',
    startYear: START,
    lean: true,
    yearlyReturnPct: (id, year) => (id === 'cash' ? 0 : firstYearZero && year === START ? 0 : r),
  });

/** Ending liquid wealth after the tax still owed on the tax-deferred balance at the stated withdrawal rate. */
function afterTax(p: ReturnType<typeof runProjection>, withdrawalRatePct: number): number {
  const last = p.years[p.years.length - 1]!;
  return last.liquidEnd - (last.balancesEnd['ira'] as number) * (withdrawalRatePct / 100);
}

describe('conversion commutative rule (criterion 29, sweep half)', () => {
  const rates = [4, 5, 6, 7, 8, 9, 10, 11, 12];

  it('equal marginal rates: converted and unconverted end within rounding of each other after tax at every return', () => {
    const t = FLAT_FEDERAL_PCT + FLAT_STATE_PCT;
    for (const r of rates) {
      const a = run(sweepHousehold('flatland/taxed', false), r, true);
      const b = run(sweepHousehold('flatland/taxed', true), r, true);
      // the conversion was taxed at exactly the flat federal plus state rate
      const conv = b.years[0]!;
      expect(conv.taxes.recognised.conversions).toBe(X);
      expect(conv.taxes.total).toBeCloseTo((X * t) / 100, 6);
      expect(b.conversions.years[0]!.marginalRatePct).toBeCloseTo(t, 6);
      expect(a.years[0]!.taxes.total).toBe(0);
      expect(Math.abs(afterTax(a, t) - afterTax(b, t))).toBeLessThan(0.01);
      // and the gross figures differ by exactly the tax paid, grown
      expect(a.years[years - 1]!.liquidEnd - b.years[years - 1]!.liquidEnd).toBeCloseTo(((X * t) / 100) * Math.pow(1 + r / 100, years - 1), 4);
    }
  });

  it('a lower rate at conversion leaves the converted scenario ahead by an amount that grows with the return', () => {
    let previous = 0;
    for (const r of rates) {
      const mover = (converted: boolean): Plan => {
        const p = sweepHousehold('flatland/free', converted);
        p.household.relocations = [{ id: 'move', when: { year: START + 1, month: 1 }, homeLocationId: 'flatland/taxed', taxResidence: 'flat-taxed' }];
        return p;
      };
      const a = run(mover(false), r, true);
      const b = run(mover(true), r, true);
      expect(b.years[0]!.taxes.total).toBeCloseTo((X * FLAT_FEDERAL_PCT) / 100, 6);
      expect(b.years[0]!.taxes.stateTax).toBe(0);
      expect(b.years[0]!.taxResidence).toBe('flat-free');
      expect(b.years[1]!.taxResidence).toBe('flat-taxed');
      const withdrawalRate = FLAT_FEDERAL_PCT + FLAT_STATE_PCT;
      const gap = afterTax(b, withdrawalRate) - afterTax(a, withdrawalRate);
      // the rate difference on the converted amount, grown at the return from the conversion year on
      expect(gap).toBeCloseTo(((X * FLAT_STATE_PCT) / 100) * Math.pow(1 + r / 100, years - 1), 4);
      expect(gap).toBeGreaterThan(previous);
      previous = gap;
    }
  });

  it('with the conversion year growing too, the only gap is the December tax payment: tax x r x (1 + r)^(n - 1)', () => {
    const t = FLAT_FEDERAL_PCT + FLAT_STATE_PCT;
    for (const r of rates) {
      const a = run(sweepHousehold('flatland/taxed', false), r, false);
      const b = run(sweepHousehold('flatland/taxed', true), r, false);
      const gap = afterTax(b, t) - afterTax(a, t);
      expect(gap).toBeCloseTo(((X * t) / 100) * (r / 100) * Math.pow(1 + r / 100, years - 1), 4);
    }
  });
});
