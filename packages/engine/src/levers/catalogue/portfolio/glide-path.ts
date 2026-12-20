// Glide path versus a fixed mix: every non-cash account's equity share falls one point a year from the start year
// to a floor 30 points below where it is, with mean and deviation following the pack's presets each year. The core
// has no age-varying return profile, so the entry drives the lean run and Monte Carlo through the rates hook.

import { clonePlan, presetRatesAt, type CatalogueModule, type LeverContext, type LeverEntry } from '../../index.js';
import type { BandRates, Plan } from '../../../model.js';

export const GLIDE_POINTS_PER_YEAR = 1;
export const GLIDE_DROP = 30;

export function glideRates(plan: Plan, ctx: LeverContext): ((accountId: string, year: number) => BandRates) | null {
  const returns = ctx.resolver.returns(plan.household.homeLocationId);
  const shares = plan.assumptions.returnProfile.equitySharePct;
  if (!returns || !shares) return null;
  const profile = plan.assumptions.returnProfile;
  const byAccount = new Map<string, { key: string; share: number }>();
  for (const a of plan.accounts) {
    const key = a.returnKey ?? a.id;
    const share = shares[key];
    if (a.taxTreatment === 'cash' || share === undefined) continue;
    byAccount.set(a.id, { key, share });
  }
  if (byAccount.size === 0) return null;
  return (accountId, year) => {
    const info = byAccount.get(accountId);
    const a = plan.accounts.find((x) => x.id === accountId);
    if (!a) throw new Error(`glide path: "${accountId}" is not an account`);
    const base = profile.perAccount[a.returnKey ?? a.id]?.[ctx.band];
    if (!base) throw new Error(`assumptions.returnProfile.perAccount["${a.returnKey ?? a.id}"].${ctx.band} missing`);
    if (!info) return base;
    const target = Math.max(0, info.share - Math.min(GLIDE_DROP, GLIDE_POINTS_PER_YEAR * (year - ctx.startYear)));
    const from = presetRatesAt(returns.value, info.share);
    const to = presetRatesAt(returns.value, target);
    return { nominalMeanPct: base.nominalMeanPct + (to.nominalMeanPct - from.nominalMeanPct), deviationPct: Math.max(0, base.deviationPct + (to.deviationPct - from.deviationPct)) };
  };
}

export const entry: LeverEntry = {
  id: 'portfolio.glide-path',
  group: 'portfolio',
  label: 'Glide path instead of a fixed mix',
  description: 'Equity share falls one point a year to 30 points below today\'s, instead of staying fixed.',
  reversibility: 'reversible',
  effort: 'some-admin',
  monteCarlo: true,
  exclusiveGroup: 'equity-share',
  applies: (plan, ctx) => (glideRates(plan, ctx) ? 'accounts carry an equity share that can glide down' : null),
  apply: (plan) => clonePlan(plan),
  rates: (plan, ctx) => {
    const r = glideRates(plan, ctx);
    if (!r) throw new Error('glide path does not apply to this plan');
    return r;
  },
};

export const module: CatalogueModule = { entries: () => [entry] };
