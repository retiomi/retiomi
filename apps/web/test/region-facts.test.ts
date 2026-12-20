// Region facts for a plan (issue 3): the home's chain, every planned move's chain, each location once.
import { describe, expect, it } from 'vitest';
import type { Pack } from '@planner/packs';
import { createResolver } from '@planner/packs';
import { exampleHousehold } from '../src/example/household.js';
import { planLocationIds, regionFactsFor } from '../src/state/region-facts.js';

function packs(): Record<string, Pack> {
  const meta = (id: string, parentId: string | null, region?: string): Pack['meta'] => ({ id, name: id, country: 'cc', ...(region ? { region } : {}), parentId, currency: 'USD', asOf: '2026-01-01', maintainers: ['fx'], licence: 'CC0-1.0' });
  return {
    cc: { meta: meta('cc', null) },
    'cc/rr': { meta: meta('cc/rr', 'cc', 'rr'), facts: { facts: [{ key: 'home:tax', why: 'region why' }] } },
    'cc/rr/city': { meta: meta('cc/rr/city', 'cc/rr', 'rr'), facts: { facts: [{ key: 'home:tax', why: 'city why' }] } },
    'cc/ss': { meta: meta('cc/ss', 'cc', 'ss'), facts: { facts: [{ key: 'estate:ltc', why: 'care why' }] } },
  };
}

const plan = (home: string, moves: string[] = []) => {
  const p = exampleHousehold();
  p.household.homeLocationId = home;
  p.household.relocations = moves.map((loc, i) => ({ id: `move-${i}`, when: { year: 2032 + i, month: 1 }, homeLocationId: loc, taxResidence: 'cc' }));
  return p;
};

describe('regionFactsFor', () => {
  it('home only: the home chain, nearest pack winning', () => {
    const r = createResolver(packs());
    expect(regionFactsFor(plan('cc/rr/city'), r)).toEqual([{ key: 'home:tax', why: 'city why', packId: 'cc/rr/city' }]);
    expect(regionFactsFor(plan('cc'), r)).toEqual([]);
  });

  it('home plus a planned move: facts from both chains apply', () => {
    const r = createResolver(packs());
    expect(regionFactsFor(plan('cc/rr/city', ['cc/ss']), r)).toEqual([
      { key: 'home:tax', why: 'city why', packId: 'cc/rr/city' },
      { key: 'estate:ltc', why: 'care why', packId: 'cc/ss' },
    ]);
  });

  it('de-duplicates: a move back home, or two moves to one place, counts once; an unset home is skipped', () => {
    const r = createResolver(packs());
    expect(planLocationIds(plan('cc/rr/city', ['cc/ss', 'cc/rr/city', 'cc/ss']))).toEqual(['cc/rr/city', 'cc/ss']);
    expect(regionFactsFor(plan('cc/rr/city', ['cc/ss', 'cc/rr/city']), r)).toHaveLength(2);
    expect(planLocationIds(plan('', ['cc/ss']))).toEqual(['cc/ss']);
  });

  it('a place no loaded pack covers switches nothing on and does not stop the places that are covered', () => {
    const r = createResolver(packs());
    expect(regionFactsFor(plan('cc/nowhere'), r)).toEqual([]);
    expect(regionFactsFor(plan('cc/nowhere', ['cc/ss']), r)).toEqual([{ key: 'estate:ltc', why: 'care why', packId: 'cc/ss' }]);
  });
});
