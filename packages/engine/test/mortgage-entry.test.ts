// A mortgage given as "$300k left at 2.5%, 22 years to go": the monthly payment follows the words (issue 42).

import { describe, expect, it } from 'vitest';
import { loanPayment, resolveMortgageEntries, type Plan } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';

function withMortgage(m: Record<string, unknown>): Plan {
  const plan = fixtureHousehold();
  plan.realEstate[0]!.mortgage = m as never;
  return plan;
}

describe('mortgage entries (issue 42)', () => {
  it('derives the payment from the balance, the rate and the years left', () => {
    const r = resolveMortgageEntries(withMortgage({ balance: 300_000, ratePct: 2.5, termYearsLeft: 22 })).realEstate[0]!;
    expect(r.mortgage!.paymentMonthly).toBeCloseTo(1478.52, 2);
    expect(r.mortgage!.paymentMonthly).toBe(loanPayment(300_000, 2.5, 22));
  });
  it('follows a later balance or rate, and pays nothing on a cleared balance', () => {
    expect(resolveMortgageEntries(withMortgage({ balance: 150_000, ratePct: 2.5, termYearsLeft: 22, paymentMonthly: 1468.11 })).realEstate[0]!.mortgage!.paymentMonthly).toBeCloseTo(739.26, 2);
    expect(resolveMortgageEntries(withMortgage({ balance: 0, ratePct: 2.5, termYearsLeft: 22 })).realEstate[0]!.mortgage!.paymentMonthly).toBe(0);
    expect(resolveMortgageEntries(withMortgage({ balance: 120_000, ratePct: 0, termYearsLeft: 10 })).realEstate[0]!.mortgage!.paymentMonthly).toBe(1000);
  });
  it('keeps a stated payment when no years left are given, and returns the same plan when nothing changes', () => {
    const plan = withMortgage({ balance: 300_000, ratePct: 2.5, paymentMonthly: 2_000 });
    expect(resolveMortgageEntries(plan)).toBe(plan);
    const done = resolveMortgageEntries(withMortgage({ balance: 300_000, ratePct: 2.5, termYearsLeft: 22 }));
    expect(resolveMortgageEntries(done)).toBe(done);
  });
});
