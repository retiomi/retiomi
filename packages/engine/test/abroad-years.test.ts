// Years abroad without changing tax residence: a residence-calendar pattern for the years away and an international
// health segment priced from the household's own premium, where the pack chain has no table for that coverage.
import { describe, expect, it } from 'vitest';
import { runProjection, usPlan } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';
import { shippedPacks } from './fixtures/shipped.js';

const packs = shippedPacks('2026-11-08');

function abroad(premium?: number) {
  const plan = fixtureHousehold();
  const p0 = plan.household.people[0]!;
  usPlan(plan).coverage.segments = usPlan(plan).coverage.segments.filter((s) => s.personId !== p0.id);
  usPlan(plan).coverage.segments.push({ personId: p0.id, fromAge: 0, toAge: 120, coverage: 'private-intl', ...(premium === undefined ? {} : { premiumOverrideMonthly: premium }) });
  return plan;
}

describe('international cover priced from the household figure', () => {
  it('uses premiumOverrideMonthly when the pack chain has no private-intl table, and says the figure is theirs', () => {
    const r = runProjection(abroad(300), packs, { band: 'expected', startYear: 2026 });
    const p0 = abroad(300).household.people[0]!.id;
    const row = r.healthcare.find((h) => h.year === 2026 && h.personId === p0)!;
    expect(row.netPremium).toBeCloseTo(3600, 0);
    expect(row.basis.some((b) => b.level === 'override')).toBe(true);
    expect(row.basis.some((b) => b.path.startsWith('healthcare.privateIntl'))).toBe(false);
  });

  it('still names the missing table when the household gave no figure', () => {
    expect(() => runProjection(abroad(), packs, { band: 'expected', startYear: 2026 })).toThrow(/healthcare\.privateIntl/);
  });
});
