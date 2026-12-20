// Preset lookups for the Assumptions form: inflation rates from the pack (lived or official) and return rates from
// the pack's reference presets by equity share. Pure data lookups over the resolver; no rate is invented here.

import type { ForecastBand, InflationProfile, Plan, ReturnProfile } from '@planner/engine';
import type { InflationCategory, Resolver } from '@planner/packs';
import type { FactChange } from '../state/types.js';
import { deepClone } from '../state/clone.js';

const CATEGORIES: readonly InflationCategory[] = ['general', 'housing', 'healthcare', 'food', 'insurance', 'utilities', 'travel', 'education', 'leisure', 'transport'];

export interface PresetResult {
  changes: FactChange[];
  /** The pack rows the values came from, for the card. */
  basis: string[];
}

export function inflationPresetChanges(plan: Plan, resolver: Resolver, preset: InflationProfile['preset']): PresetResult {
  const home = plan.household.homeLocationId;
  const current = plan.assumptions.inflationProfile;
  const changes: FactChange[] = [{ path: 'assumptions.inflationProfile.preset', label: 'inflation preset', old: current.preset, new: preset }];
  const basis: string[] = [];
  if (preset === 'custom') return { changes, basis };
  const rates: Record<InflationCategory, number> = { ...current.ratesPct };
  if (preset === 'official') {
    const official = resolver.inflationOfficial(home);
    if (!official) throw new Error(`no official inflation rate in the packs for ${home} or its parents`);
    for (const c of CATEGORIES) rates[c] = official.value;
    basis.push(`${official.basis.packId} inflation.official (${official.basis.asOf})`);
  } else {
    const lived = resolver.inflationLived(home);
    if (!lived) throw new Error(`no lived inflation preset in the packs for ${home} or its parents`);
    for (const c of CATEGORIES) {
      const v = lived.value[c];
      if (v === undefined) throw new Error(`lived inflation preset in ${lived.basis.packId} has no rate for "${c}"`);
      rates[c] = v;
    }
    basis.push(`${lived.basis.packId} inflation.livedPreset (${lived.basis.asOf})`);
  }
  changes.push({ path: 'assumptions.inflationProfile.ratesPct', label: 'inflation by category', old: current.ratesPct, new: rates });
  return { changes, basis };
}

/**
 * Reference preset: each account key's expected band comes from the pack preset whose equity share is nearest the
 * key's share. The pessimistic and optimistic bands are left as typed: the reference table carries one long-run mean
 * and deviation per mix, not a band spread, and nothing here invents one.
 */
export function returnPresetChanges(plan: Plan, resolver: Resolver, preset: ReturnProfile['preset']): PresetResult {
  const current = plan.assumptions.returnProfile;
  const changes: FactChange[] = [{ path: 'assumptions.returnProfile.preset', label: 'return preset', old: current.preset, new: preset }];
  const basis: string[] = [];
  if (preset === 'custom') return { changes, basis };
  const returns = resolver.returns(plan.household.homeLocationId);
  if (!returns) throw new Error(`no return reference table in the packs for ${plan.household.homeLocationId} or its parents`);
  const presets = returns.value.presets;
  if (presets.length === 0) throw new Error(`${returns.basis.packId} returns.presets is empty`);
  const perAccount: ReturnProfile['perAccount'] = deepClone(current.perAccount);
  for (const key of Object.keys(perAccount)) {
    const share = current.equitySharePct?.[key];
    if (share === undefined) throw new Error(`returnProfile.equitySharePct has no entry for "${key}"; set the equity share before using the reference preset`);
    const nearest = presets.reduce((best, p) => (Math.abs(p.equitySharePct - share) < Math.abs(best.equitySharePct - share) ? p : best), presets[0]!);
    const band: ForecastBand = 'expected';
    perAccount[key]![band] = { nominalMeanPct: nearest.nominalMeanPct, deviationPct: nearest.deviationPct };
    basis.push(`${returns.basis.packId} returns.presets[${nearest.id}] for "${key}" (${share}% equity)`);
  }
  changes.push({ path: 'assumptions.returnProfile.perAccount', label: 'returns per account and band', old: current.perAccount, new: perAccount });
  return { changes, basis };
}
