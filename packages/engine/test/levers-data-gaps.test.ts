// A pack table one lever needs is a data gap, not a plan error (Decision 40, criterion 32): the plan-tier lever asks
// the packs for the tiers it prices before pricing them, following the plan's relocations, and any HealthcareRuleError
// or PackValueMissingError that still escapes one lever's paired run lands that lever in `unpriced` with the reason
// while the rest of the panel prices.

import { PackValueMissingError, type Pack } from '@planner/packs';
import { describe, expect, it } from 'vitest';
import { CATALOGUE, createLeverContext, priceLevers, type CatalogueModule, type Plan, usPlan } from '../src/index.js';
import { tierAvailable } from '../src/levers/catalogue/healthcare-and-care/plan-tier.js';
import { fixtureHousehold } from './fixtures/household.js';
import { fixturePacks } from './fixtures/packs.js';

const opts = { band: 'expected' as const, startYear: 2026 };

/** The fixture packs with every bronze and gold marketplace plan removed: a silver-only data gap. */
function silverOnlyPacks(): Record<string, Pack> {
  const packs = fixturePacks();
  const ca = packs['us/ca']!;
  const marketplace = ca.healthcare?.marketplace;
  if (!marketplace) throw new Error('fixture us/ca has no marketplace table');
  marketplace.plans = marketplace.plans.filter((p) => p.metal === 'silver');
  return packs;
}

function tierEntries(plan: Plan, packs: Record<string, Pack>) {
  const ctx = createLeverContext(plan, packs, opts);
  return { ctx, entries: CATALOGUE['healthcare-and-care/plan-tier']!.entries(plan, ctx) };
}

describe('plan-tier lever checks the packs carry the tier', () => {
  it('with bronze and gold plans in the pack both tiers apply', () => {
    const plan = fixtureHousehold();
    const { ctx, entries } = tierEntries(plan, fixturePacks());
    expect(entries.map((e) => e.id)).toEqual(['health.tier:bronze', 'health.tier:gold']);
    for (const e of entries) expect(e.applies(plan, ctx)).not.toBeNull();
  });

  it('on a silver-only pack neither bronze nor gold applies, the panel prices without throwing and lists no tier row', () => {
    const packs = silverOnlyPacks();
    const plan = fixtureHousehold();
    const { ctx, entries } = tierEntries(plan, packs);
    for (const e of entries) expect(e.applies(plan, ctx)).toBeNull();
    expect(tierAvailable(plan, ctx, 'silver')).toBe(true);
    expect(tierAvailable(plan, ctx, 'bronze')).toBe(false);
    const r = priceLevers(plan, packs, { ...opts, mcPaths: 0 });
    expect(r.choices.map((c) => c.leverId).filter((id) => id.startsWith('health.tier:'))).toEqual([]);
    expect(r.unpriced.map((u) => u.leverId).filter((id) => id.startsWith('health.tier:'))).toEqual([]);
    expect(r.choices.length).toBeGreaterThan(10);
  }, 60_000);

  it('follows the plan\'s relocations: a move before 65 into a rating area without gold removes the gold row', () => {
    const packs = fixturePacks();
    const plan = fixtureHousehold();
    const { ctx: before } = tierEntries(plan, packs);
    expect(tierAvailable(plan, before, 'gold')).toBe(true);
    // the fixture "cheaptown" sits in rating area us-ca-9, which carries one silver plan only
    plan.household.relocations.push({ id: 'move-1', when: { year: 2028, month: 6 }, homeLocationId: 'us/ca/cheaptown', taxResidence: 'us-ca' });
    const { ctx, entries } = tierEntries(plan, packs);
    expect(tierAvailable(plan, ctx, 'gold')).toBe(false);
    expect(tierAvailable(plan, ctx, 'silver')).toBe(true);
    for (const e of entries) expect(e.applies(plan, ctx)).toBeNull();
    // a segment pinned to the home location by locationId keeps its own rating area and still applies
    const pinned = fixtureHousehold();
    pinned.household.relocations = plan.household.relocations;
    for (const s of usPlan(pinned).coverage.segments) if (s.coverage === 'marketplace') s.locationId = 'us/ca/fremont';
    const p = tierEntries(pinned, packs);
    expect(tierAvailable(pinned, p.ctx, 'gold')).toBe(true);
  });

  it('a segment past the start year or no marketplace segment yields no tier rows', () => {
    const plan = fixtureHousehold();
    usPlan(plan).coverage.segments = usPlan(plan).coverage.segments.filter((s) => s.coverage !== 'marketplace');
    const { ctx, entries } = tierEntries(plan, fixturePacks());
    expect(entries).toEqual([]);
    expect(tierAvailable(plan, ctx, 'gold')).toBe(false);
  });
});

/** Registers a catalogue module for one test and removes it after, whatever happens. */
function withModule<T>(key: string, module: CatalogueModule, fn: () => T): T {
  if (CATALOGUE[key]) throw new Error(`${key} is already registered`);
  CATALOGUE[key] = module;
  try {
    return fn();
  } finally {
    delete CATALOGUE[key];
  }
}

describe('a data-gap error inside one lever lands that lever in unpriced', () => {
  it('HealthcareRuleError from a lever that prices a tier the pack lacks: that row is unpriced with the reason, the others price', () => {
    const packs = silverOnlyPacks();
    const plan = fixtureHousehold();
    const r = withModule(
      'test/forces-gold',
      {
        entries: () => [
          {
            id: 'test.forces-gold',
            group: 'healthcare-and-care',
            label: 'test',
            description: 'prices gold without asking the pack',
            reversibility: 'reversible',
            effort: 'one-decision',
            applies: () => 'always',
            apply: (p) => {
              const out = structuredClone(p);
              for (const s of usPlan(out).coverage.segments) if (s.coverage === 'marketplace') s.tier = 'gold';
              return out;
            },
          },
        ],
      },
      () => priceLevers(plan, packs, { ...opts, mcPaths: 0 }),
    );
    const gap = r.unpriced.find((u) => u.leverId === 'test.forces-gold');
    expect(gap).toBeDefined();
    expect(gap!.reason).toMatch(/healthcare\.marketplace\.plans: no gold plan in rating area "us-ca-8"/);
    expect(r.choices.map((c) => c.leverId)).not.toContain('test.forces-gold');
    expect(r.choices.map((c) => c.leverId)).toEqual(expect.arrayContaining(['portfolio.fees', 'portfolio.equity-up', 'taxes.conversion-schedule']));
  }, 60_000);

  it('PackValueMissingError raised while a lever\'s run reads the packs lands in unpriced too', () => {
    const packs = fixturePacks();
    const plan = fixtureHousehold();
    const r = withModule(
      'test/missing-table',
      {
        entries: () => [
          {
            id: 'test.missing-table',
            group: 'portfolio',
            label: 'test',
            description: 'reads a table the packs do not carry',
            reversibility: 'reversible',
            effort: 'one-decision',
            applies: () => 'always',
            apply: (p) => p,
            rates: () => () => {
              throw new PackValueMissingError('us/ca/fremont', 'returns.presets[glide]', ['us/ca/fremont', 'us/ca', 'us']);
            },
          },
        ],
      },
      () => priceLevers(plan, packs, { ...opts, mcPaths: 0 }),
    );
    expect(r.unpriced).toContainEqual({ leverId: 'test.missing-table', reason: expect.stringContaining('returns.presets[glide]') });
    expect(r.choices.length).toBeGreaterThan(10);
  }, 60_000);

  it('any other error still fails the call', () => {
    const plan = fixtureHousehold();
    expect(() =>
      withModule(
        'test/plan-error',
        {
          entries: () => [
            {
              id: 'test.plan-error',
              group: 'portfolio',
              label: 'test',
              description: 'a plan error',
              reversibility: 'reversible',
              effort: 'one-decision',
              applies: () => 'always',
              apply: () => {
                throw new TypeError('catalogue bug');
              },
            },
          ],
        },
        () => priceLevers(plan, fixturePacks(), { ...opts, mcPaths: 0 }),
      ),
    ).toThrow('catalogue bug');
  }, 60_000);
});
