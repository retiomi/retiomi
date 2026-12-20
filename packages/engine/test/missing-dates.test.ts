// Issue 112: a date the projection reads that is missing is named with a PlanError before the monthly loop, never left
// to surface as "Cannot read properties of undefined (reading 'year')".
import { describe, expect, it } from 'vitest';
import { shippedPacks } from './fixtures/shipped.js';
import { CONTRACT_HOUSEHOLDS, PlanError, runProjection, sensitivity, type Plan } from '../src/index.js';

const packs = shippedPacks('2026-11-07');
const base = (): Plan => CONTRACT_HOUSEHOLDS.find((h) => h.id === 'early-retiree')!.plan();
const home = { id: 'condo', label: 'Condo', locationId: 'us/wa', value: 500_000, isPrimaryHome: false, propertyTaxAnnual: 5_000, insuranceAnnual: 1_500, maintenancePctOfValue: 1, appreciationCategory: 'housing' };

const cases: [string, (p: Plan) => void][] = [
  ['realEstate.condo.plannedPurchase.when', (p) => void (p.realEstate = [{ ...home, plannedPurchase: { fromAccountId: 'cash' } } as never])],
  ['realEstate.condo.plannedSale.when', (p) => void (p.realEstate = [{ ...home, plannedSale: { sellingCostPct: 6 } } as never])],
  ['household.relocations.r.when', (p) => void (p.household.relocations = [{ id: 'r', homeLocationId: 'us/wa', taxResidence: 'us-wa' } as never])],
  ['oneTime.o.when', (p) => void (p.oneTime = [{ id: 'o', label: 'Roof', amount: 1000, category: 'other' } as never])],
  ['transfers.t.when', (p) => void (p.transfers = [{ id: 't', kind: 'transfer', fromAccountId: 'cash', toAccountId: 'brokerage', amount: 10 } as never])],
  ['debts.d.lumpSum.when', (p) => void (p.debts = [{ id: 'd', label: 'Car', kind: 'auto', balance: 1000, ratePct: 5, paymentMonthly: 100, lumpSum: { amount: 500 } } as never])],
  ['accounts.brokerage.contributions[0].to', (p) => void (p.accounts[0]!.contributions = [{ from: { year: 2026, month: 1 }, amountPerYear: 1000, inflates: false } as never])],
  ['income.work-1.to', (p) => void ((p.income[0] as { to?: unknown }).to = { year: 2030 })],
];

// an income with no end at all has always run as open-ended; refusing it would break saved plans (review of PR #115)
it('an income with no `to` still projects, as an open end', () => {
  const p = base();
  delete (p.income[0] as { to?: unknown }).to;
  expect(() => runProjection(p, packs, { band: 'expected', startYear: 2026 })).not.toThrow();
  expect(() => sensitivity(p, packs, { band: 'expected', startYear: 2026 })).not.toThrow();
});

describe('a missing date is named with a PlanError (issue 112)', () => {
  for (const [path, mutate] of cases) {
    it(path, () => {
      const p = base();
      mutate(p);
      let caught: unknown;
      try {
        runProjection(p, packs, { band: 'expected', startYear: 2026 });
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(PlanError);
      expect((caught as Error).message).toContain(`${path} is missing`);
    });
  }
});
