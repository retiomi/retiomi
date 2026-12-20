// Region facts for a plan (issue 3): the facts the packs of every place the plan touches switch on. A plan is in the
// regions of its home and of every planned move, each resolved up its country, state, city chain; facts switched on by
// any of those packs apply. Pure: a lookup over the resolver, no clock, no network.

import type { Plan } from '@planner/engine';
import { UnknownLocationError, type ResolvedRegionFact, type Resolver } from '@planner/packs';

/** The home location and every relocation's location, in plan order, each once; an unset home is skipped. */
export function planLocationIds(plan: Plan): string[] {
  const ids = [plan.household.homeLocationId, ...plan.household.relocations.map((r) => r.homeLocationId)].filter((id) => id !== '');
  return [...new Set(ids)];
}

/**
 * Facts switched on for this plan, one per key, the nearest pack's why winning. A place no loaded pack covers switches
 * nothing on: the projection already refuses such a plan naming the place, and coverage must still draw for it.
 */
export function regionFactsFor(plan: Plan, resolver: Pick<Resolver, 'factsFor' | 'chain'>): ResolvedRegionFact[] {
  const known = planLocationIds(plan).filter((id) => {
    try {
      resolver.chain(id);
      return true;
    } catch (e) {
      if (e instanceof UnknownLocationError) return false;
      throw e;
    }
  });
  return resolver.factsFor(known);
}

/**
 * The homes whose place carries a typical insurance premium somewhere up its chain (issue 110), so coverage can say the
 * premium is estimated rather than counted as zero. A lookup, not money: the engine charges the figure. A place no
 * loaded pack covers has none.
 */
export function homesWithPackInsurance(plan: Plan, resolver: Pick<Resolver, 'resolve'>): string[] {
  return plan.realEstate
    .filter((r) => {
      try {
        return resolver.resolve(r.locationId, 'housing.insuranceAnnual') !== undefined;
      } catch (e) {
        if (e instanceof UnknownLocationError) return false;
        throw e;
      }
    })
    .map((r) => r.id);
}
