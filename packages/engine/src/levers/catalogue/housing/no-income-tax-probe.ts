// Nearest no-income-tax jurisdiction probe: among the loaded packs whose tax table levies no income tax for the
// household's filing status, the one sharing the longest id prefix with the home location; the probe moves the
// household there in the first January of retirement. Applies only when such a pack is loaded (none of the
// phase-1 real packs is one; the fixture us/nv is). Healthcare segments with no location of their own stay priced
// at the current home when the target pack chain carries no table for their coverage, so the probe prices the tax
// and cost-of-living move and says so.

import { retirementYear } from '../../../time.js';
import { clonePlan, type CatalogueModule, type LeverContext, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';
import { stateLeviesIncomeTax, selectTaxYear, usPlan } from '../../../modules/us/index.js';

export function noIncomeTaxPacks(plan: Plan, ctx: LeverContext): { packId: string; jurisdiction: string }[] {
  const out: { packId: string; jurisdiction: string }[] = [];
  const general = plan.assumptions.inflationProfile.ratesPct.general;
  for (const [id, pack] of Object.entries(ctx.packs)) {
    const t = pack.taxes;
    if (!t || t.level !== 'subnational') continue;
    // Every table in force from the start year on must levy nothing: a state with a tax enacted for a later year, or
    // a capital gains excise, is not a no-income-tax state for a household that moves there at retirement (Washington).
    const from = selectTaxYear(t, ctx.startYear, general).table.year;
    const rows = t.years.filter((r) => r.year >= from);
    if (rows.every((r) => !stateLeviesIncomeTax(r, usPlan(plan).filingStatus) && r.capitalGainsExcise === undefined)) out.push({ packId: id, jurisdiction: t.jurisdiction });
  }
  return out;
}

function sharedPrefix(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

export function nearestNoIncomeTax(plan: Plan, ctx: LeverContext): { packId: string; jurisdiction: string } | null {
  const home = plan.household.homeLocationId;
  const already = new Set([plan.household.taxResidence, ...plan.household.relocations.map((r) => r.taxResidence)]);
  const candidates = noIncomeTaxPacks(plan, ctx).filter((c) => !already.has(c.jurisdiction));
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => sharedPrefix(b.packId, home) - sharedPrefix(a.packId, home) || a.packId.localeCompare(b.packId));
  return candidates[0]!;
}

export const module: CatalogueModule = {
  entries: (plan, ctx) => {
    const target = nearestNoIncomeTax(plan, ctx);
    if (!target) return [];
    const year = Math.max(ctx.startYear + 1, retirementYear(plan, ctx.startYear));
    const entry: LeverEntry = {
      id: 'housing.no-income-tax-probe',
      group: 'housing',
      label: `Probe: move to ${target.packId} (no income tax) in ${year}`,
      description: `Tax residence becomes ${target.jurisdiction} from January ${year}; the home stays where it is.`,
      reversibility: 'reversible',
      effort: 'life-change',
      binding: { kind: 'no-income-tax-probe' },
      exclusiveGroup: 'residence',
      applies: () => (year <= ctx.baseline.endYear ? `${target.packId} levies no income tax and is the nearest such pack` : null),
      apply: (p) => {
        const out = clonePlan(p);
        out.household.relocations = [...out.household.relocations, { id: 'lever:no-income-tax-probe', when: { year, month: 1 }, homeLocationId: target.packId, taxResidence: target.jurisdiction, label: `probe: ${target.packId}` }].sort((a, b) => a.when.year - b.when.year || a.when.month - b.when.month);
        const home = p.household.homeLocationId;
        for (const s of usPlan(out).coverage.segments) {
          if (s.locationId !== undefined) continue;
          const path = s.coverage === 'marketplace' ? 'healthcare.marketplace' : s.coverage === 'medicare' || s.coverage === 'medicare-advantage' ? 'healthcare.medicare' : s.coverage === 'private-intl' ? 'healthcare.privateIntl' : null;
          if (path !== null && ctx.resolver.resolve(target.packId, path) === undefined) s.locationId = home;
        }
        return out;
      },
    };
    return [entry];
  },
};
