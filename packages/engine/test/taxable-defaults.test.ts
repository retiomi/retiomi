// A taxable account with no details (the assistant added it, or the household switched an account to taxable) still
// projects: the details read as zero, so a sale is all gain. That is the reading the coverage map states for it.

import { describe, expect, it } from 'vitest';
import { runProjection, type Plan } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

const run = (plan: Plan) => runProjection(plan, fixturePacks(), { band: 'expected', startYear: 2026 });

describe('taxable account details left out', () => {
  it('projects, and matches an account whose details are all given as zero', () => {
    const base = fixtureHousehold();
    const taxable = base.accounts.findIndex((a) => a.taxTreatment === 'taxable');
    expect(taxable).toBeGreaterThanOrEqual(0);
    const zero = structuredClone(base);
    zero.accounts[taxable]!.taxable = { costBasis: 0, turnoverPct: 0, dividendYieldPct: 0, qualifiedSharePct: 0 };
    const none = structuredClone(base);
    delete none.accounts[taxable]!.taxable;
    const partial = structuredClone(base);
    partial.accounts[taxable]!.taxable = { costBasis: 0 } as never;
    const a = run(zero);
    expect(run(none).years.at(-1)).toEqual(a.years.at(-1));
    expect(run(partial).years.at(-1)).toEqual(a.years.at(-1));
  });
});
