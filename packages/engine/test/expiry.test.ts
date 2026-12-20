// Decision 62 through the engine: an expired table is read from the next pack up the chain still in date, and when no
// pack has one in date the projection stops and names the table.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyExpiry } from '@planner/packs';
import { loadPackDir } from '@planner/packs/node';
import { runProjection, usPlan } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';

const ROOT = fileURLToPath(new URL('../../../packs/', import.meta.url));
const at = (now: string) => loadPackDir(ROOT, { now }).packs;

describe('expired tables in a projection (Decision 62)', () => {
  it('a San Jose marketplace year falls back to the national average once California\'s marketplace table expires', () => {
    const plan = fixtureHousehold();
    plan.household.homeLocationId = 'us/ca/san-jose';
    for (const p of plan.household.people) p.retirement = { year: 2027, month: 1 };
    for (const s of usPlan(plan).coverage.segments) if (s.fromAge >= 65) s.medigapPremiumOverrideMonthly = 200;
    const mp = (packs: ReturnType<typeof at>) => runProjection(plan, packs, { band: 'expected', startYear: 2026 }).healthcare.find((h) => h.coverage === 'marketplace')!;
    const packs = at('2026-11-12');
    expect(mp(packs).basis.some((b) => b.packId === 'us/ca')).toBe(true);
    // California's marketplace table and the national one now end on the same day, so no calendar day has one
    // expired and the other in date: expire California's healthcare file alone, as of a day after its last day.
    const { healthcare: caHealthcare, ...caRest } = packs['us/ca']!;
    expect(applyExpiry('us/ca', packs['us/ca']!, '2028-02-15').pack.healthcare).toBeUndefined();
    expect(caHealthcare).toBeDefined();
    const caExpired = { ...packs, 'us/ca': caRest };
    const young = structuredClone(plan);
    for (const p of young.household.people) p.longevityAge = 64;
    const row = runProjection(young, caExpired, { band: 'expected', startYear: 2027 }).healthcare.find((h) => h.coverage === 'marketplace')!;
    expect(row.basis.some((b) => b.packId === 'us' && b.path.includes('us-statewide'))).toBe(true);
  });

  it('stops and names the table when no pack carries Medicare in date', () => {
    const plan = fixtureHousehold();
    expect(() => runProjection(plan, at('2027-02-15'), { band: 'expected', startYear: 2027 })).toThrow(/healthcare\.medicare/);
  });
});
