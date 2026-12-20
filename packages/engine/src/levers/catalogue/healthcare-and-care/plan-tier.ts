// Plan tier for the pre-65 marketplace years: bronze, silver and gold rows for the tiers the plan does not use.
// A tier is a row only when the pack carries at least one plan of that tier in the household's rating area for every
// marketplace year ahead (following the plan's relocations): a pack that carries silver plans only in an area is a
// data gap, not a plan error. A decided healthcare path (Decision 38) removes these rows.

import type { MetalTier } from '@planner/packs';
import { clonePlan, type CatalogueModule, type LeverContext, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';
import { homeAt } from '../../../calendar.js';
import { marketplaceFor, tierOffered, usPlan } from '../../../modules/us/index.js';
import { marketplaceYearsAhead } from './income-under-credit.js';

export const TIERS: readonly MetalTier[] = ['bronze', 'silver', 'gold'];

export function currentTiers(plan: Plan): Set<MetalTier | 'unset'> {
  return new Set(usPlan(plan).coverage.segments.filter((s) => s.coverage === 'marketplace').map((s) => s.tier ?? 'unset'));
}

/** The home locations in force during `year`: the one at its start and any relocation landing inside it. */
function homesDuring(plan: Plan, year: number): string[] {
  const homes = new Set<string>();
  let home = plan.household.homeLocationId;
  const moves = [...plan.household.relocations].sort((a, b) => a.when.year - b.when.year || a.when.month - b.when.month);
  for (const m of moves) {
    if (m.when.year < year) home = m.homeLocationId;
  }
  homes.add(home);
  for (const m of moves) if (m.when.year === year) homes.add(m.homeLocationId);
  return [...homes];
}

/** Every (location, year) pair a marketplace segment covers from the start year on. */
export function marketplaceLocationYears(plan: Plan, startYear: number): { locationId: string; year: number }[] {
  const out: { locationId: string; year: number }[] = [];
  for (const s of usPlan(plan).coverage.segments) {
    if (s.coverage !== 'marketplace') continue;
    const p = plan.household.people.find((x) => x.id === s.personId);
    if (!p) continue;
    const from = Math.max(startYear, p.birth.year + s.fromAge);
    const to = p.birth.year + s.toAge;
    for (let year = from; year <= to; year++) {
      const locations = s.locationId !== undefined ? [s.locationId] : homesDuring(plan, year);
      for (const locationId of locations) out.push({ locationId, year });
    }
  }
  return out;
}

/** Whether the packs carry a plan of `tier` in the rating area of every marketplace location-year ahead. */
export function tierAvailable(plan: Plan, ctx: LeverContext, tier: MetalTier): boolean {
  const pairs = marketplaceLocationYears(plan, ctx.startYear);
  if (pairs.length === 0) return false;
  for (const { locationId, year } of pairs) {
    // the engine's own lookup (statewide area and chain included), so a row is offered exactly where it can be priced
    let found: ReturnType<typeof marketplaceFor>;
    try {
      found = marketplaceFor(ctx.resolver, locationId);
    } catch {
      return false;
    }
    if (!tierOffered(found.res.value, found.area.id, year, tier)) return false;
  }
  return true;
}

export const module: CatalogueModule = {
  entries: (plan, ctx) => {
    if (!marketplaceYearsAhead(plan, ctx.startYear)) return [];
    const current = currentTiers(plan);
    return TIERS.filter((t) => !(current.size === 1 && current.has(t))).map(
      (tier): LeverEntry => ({
        id: `health.tier:${tier}`,
        group: 'healthcare-and-care',
        label: `Marketplace ${tier} plan`,
        description: `Every pre-65 marketplace segment uses the ${tier} tier (benchmark-priced within the tier).`,
        reversibility: 'reversible',
        effort: 'one-decision',
        binding: { kind: 'healthcare-tier' },
        exclusiveGroup: 'plan-tier',
        applies: (p, c) => {
          if (!marketplaceYearsAhead(p, c.startYear)) return null;
          if (!tierAvailable(p, c, tier)) return null;
          return `marketplace years lie ahead and the packs carry ${tier} plans for them`;
        },
        apply: (p) => {
          const out = clonePlan(p);
          for (const s of usPlan(out).coverage.segments) {
            if (s.coverage !== 'marketplace') continue;
            s.tier = tier;
            delete s.planId;
          }
          return out;
        },
      }),
    );
  },
};

const ALL_TIERS: readonly MetalTier[] = ['bronze', 'silver', 'gold', 'platinum'];

/**
 * Each marketplace segment whose tier the packs do not price at one of that segment's own location-years ahead, as
 * "gold for p1 in us/ca/fremont (priced there: silver)": a projection of the plan would stop at it. A segment naming a
 * plan id is skipped (its own lookup reports it), and so is a location whose marketplace cannot be read or that prices
 * no tier at all that year, so a pack that is not loaded never names a segment.
 */
export function unpricedMarketplaceSegments(plan: Plan, ctx: Pick<LeverContext, 'resolver' | 'startYear'>): string[] {
  const out = new Set<string>();
  const areas = new Map<string, ReturnType<typeof marketplaceFor> | null>();
  const area = (locationId: string) => {
    if (!areas.has(locationId)) {
      try {
        areas.set(locationId, marketplaceFor(ctx.resolver, locationId));
      } catch {
        areas.set(locationId, null);
      }
    }
    return areas.get(locationId)!;
  };
  for (const s of usPlan(plan).coverage.segments) {
    if (s.coverage !== 'marketplace' || s.planId !== undefined) continue;
    const person = plan.household.people.find((x) => x.id === s.personId);
    if (!person) continue;
    const tier = s.tier ?? 'silver';
    for (let year = Math.max(ctx.startYear, person.birth.year + s.fromAge); year <= person.birth.year + s.toAge; year++) {
      // the homes the engine prices this year: the home of each of its months
      const homes = s.locationId !== undefined ? [s.locationId] : [...new Set(Array.from({ length: 12 }, (_, m) => homeAt(plan.household, { year, month: m + 1 }).homeLocationId))];
      for (const locationId of homes) {
        const found = area(locationId);
        if (!found) continue;
        const priced = ALL_TIERS.filter((t) => tierOffered(found.res.value, found.area.id, year, t));
        if (priced.length > 0 && !priced.includes(tier)) out.add(`${tier} for ${s.personId} in ${locationId} (priced there: ${priced.join(', ')})`);
      }
    }
  }
  return [...out];
}
