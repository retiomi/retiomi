// Decision 92 in the app: the tax-exempt share is a field on a taxable account, and the dashboard's cliff list
// carries the line where the credit starts.
import { describe, expect, it } from 'vitest';
import type { Projection } from '@planner/engine';
import { cliffRows } from '../src/dashboard/viewmodel.js';
import { REGISTRY } from '../src/forms/registry.js';

describe('the tax-exempt share field', () => {
  const field = REGISTRY.flatMap((e) => ('fields' in e ? e.fields : [])).find((f) => f.path === 'taxable.taxExemptSharePct')!;

  it('is offered on a taxable account only', () => {
    expect(field).toBeDefined();
    expect(field.showWhen!({ taxTreatment: 'taxable' })).toBe(true);
    expect(field.showWhen!({ taxTreatment: 'taxDeferred' })).toBe(false);
  });

  it('accepts 0 to 100 and refuses anything else', () => {
    for (const ok of [0, 40, 100]) expect(field.schema.safeParse(ok).success, String(ok)).toBe(true);
    for (const bad of [-1, 140, '40']) expect(field.schema.safeParse(bad).success, String(bad)).toBe(false);
  });
});

describe('the cliff list', () => {
  const row = (cliff: Record<string, number>) => ({ year: 2027, personId: 'p1', coverage: 'marketplace', grossPremium: 0, credit: 0, netPremium: 0, outOfPocket: 0, surcharge: 0, basis: [], cliff });

  it('carries the floor when the projection reports one', () => {
    const projection = { healthcare: [row({ thresholdIncome: 84_600, distance: 60_000, projectedIncome: 24_600, floorIncome: 21_150 })] } as unknown as Projection;
    expect(cliffRows(projection)[0]!.floorIncome).toBe(21_150);
  });

  it('leaves it out when the projection has none', () => {
    const projection = { healthcare: [row({ thresholdIncome: 84_600, distance: 60_000, projectedIncome: 24_600 })] } as unknown as Projection;
    expect(cliffRows(projection)[0]).not.toHaveProperty('floorIncome');
  });
});
