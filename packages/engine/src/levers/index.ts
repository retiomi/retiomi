// Lever catalogue (D5 "Levers ranked by size", Decisions 36 and 38, criteria 32, 32a, 32b, 33). A catalogue
// entry declares what it needs from the plan (applies), its standard move (apply, a pure plan -> plan function),
// descriptive labels (reversibility, effort) and optional extras shown beside its size. Every row the panel shows
// is the difference between two engine runs with only that entry changed (pricing.ts); marks come from banded and
// Monte Carlo re-pricing (marks.ts); tiers follow from the marks alone (tiers.ts). Nothing here scores or ranks by
// judgement, and no entry is ever hard-coded in the panel: pricing walks the registry in catalogue/index.ts.

import type { Pack, Resolver, ReturnsFile } from '@planner/packs';
import type { BandRates, ForecastBand, Person, Plan } from '../model.js';
import { usPlan, type HealthSegment } from '../modules/us/index.js';
import type { LeverGroup, Projection } from '../output.js';
import { compareYearMonth } from '../time.js';

export interface LeverContext {
  packs: Record<string, Pack>;
  resolver: Resolver;
  band: ForecastBand;
  startYear: number;
  /** The scenario's own lean run; entries read figures from it (the conversion window, equity at an age). */
  baseline: Projection;
}

export type Reversibility = 'reversible' | 'one-time' | 'irreversible';
export type Effort = 'one-decision' | 'some-admin' | 'life-change';

/** What a household decision binds (Decision 38): pricing drops the rows a decision of that kind covers. */
export interface LeverBinding {
  kind: 'relocation' | 'no-income-tax-probe' | 'spending-cut' | 'one-time' | 'healthcare-tier' | 'supplemental';
  /** The plan entity ids this row is about (a relocation, a one-time expense). */
  entityIds?: string[];
}

export interface LeverEntry {
  id: string;
  group: LeverGroup;
  label: string;
  description: string;
  reversibility: Reversibility;
  effort: Effort;
  /** Why this entry applies to the plan, or null when the entity it needs is absent. */
  applies(plan: Plan, ctx: LeverContext): string | null;
  /** The standard move. Pure: returns a new plan and never touches the input. */
  apply(plan: Plan, ctx: LeverContext): Plan;
  /** Extra figures for the row (e.g. the carried unrealised gain), from the two paired runs. */
  extras?(before: Projection, after: Projection, plan: Plan, applied: Plan): Record<string, number>;
  /** Per-account, per-year rates replacing the band's (a glide path); drives both the lean run and Monte Carlo. */
  rates?(plan: Plan, ctx: LeverContext): (accountId: string, year: number) => BandRates;
  /**
   * The lever cuts both ways (it trades mean against deviation): Monte Carlo runs for it by default so its
   * chance-of-success change is shown, and without paths its certainty is a bet, never sure.
   */
  monteCarlo?: boolean;
  /** Rows in the same group are alternatives; the combined do-first run takes only the largest of them. */
  exclusiveGroup?: string;
  binding?: LeverBinding;
  /** Set when the engine cannot price the move yet; pricing lists the entry under `unpriced` with this reason. */
  unpriced?: string;
}

export interface CatalogueModule {
  /** Zero or more entries for this plan (one per entity for per-relocation, per-person and per-expense levers). */
  entries(plan: Plan, ctx: LeverContext): LeverEntry[];
}

export class LeverError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LeverError';
  }
}

// ---- helpers shared by catalogue entries -------------------------------------------------------------------

export function clonePlan(plan: Plan): Plan {
  return structuredClone(plan);
}

/** Whether any segment of this coverage runs in or after the start year. */
export function coverageAhead(plan: Plan, startYear: number, coverage: HealthSegment['coverage']): boolean {
  return usPlan(plan).coverage.segments.some((s) => {
    if (s.coverage !== coverage) return false;
    const p = plan.household.people.find((x) => x.id === s.personId);
    return p !== undefined && p.birth.year + s.toAge >= startYear;
  });
}

export function olderPerson(plan: Plan): Person {
  const people = plan.household.people;
  if (people.length === 0) throw new LeverError('household.people is empty');
  return people.reduce((a, b) => (compareYearMonth(a.birth, b.birth) <= 0 ? a : b));
}


export function firstAccount(plan: Plan, treatment: Plan['accounts'][number]['taxTreatment']): Plan['accounts'][number] | undefined {
  return plan.accounts.find((a) => a.taxTreatment === treatment);
}

/** Where released money lands: the first taxable account, else cash. */
export function landingAccountId(plan: Plan): string {
  const a = firstAccount(plan, 'taxable') ?? firstAccount(plan, 'cash');
  if (!a) throw new LeverError('plan has no taxable or cash account to receive money');
  return a.id;
}

/** Annual budget in today's dollars (every line, before location and inflation). */
export function annualBudget(plan: Plan): number {
  return plan.budget.reduce((s, l) => s + (l.frequency === 'monthly' ? l.amount * 12 : l.amount), 0);
}

/** Linear interpolation of the pack's return presets at an equity share (clamped to 0..100, extrapolated beyond the table). */
export function presetRatesAt(returns: ReturnsFile, equitySharePct: number): { nominalMeanPct: number; deviationPct: number } {
  const pts = [...returns.presets].sort((a, b) => a.equitySharePct - b.equitySharePct);
  if (pts.length === 0) throw new LeverError('returns.presets is empty; the equity-share levers need at least two presets');
  if (pts.length === 1) return { nominalMeanPct: pts[0]!.nominalMeanPct, deviationPct: pts[0]!.deviationPct };
  const share = Math.min(100, Math.max(0, equitySharePct));
  let lo = pts[0]!;
  let hi = pts[pts.length - 1]!;
  for (let i = 0; i < pts.length - 1; i++) {
    if (share >= pts[i]!.equitySharePct && share <= pts[i + 1]!.equitySharePct) {
      lo = pts[i]!;
      hi = pts[i + 1]!;
      break;
    }
  }
  if (share > hi.equitySharePct) {
    lo = pts[pts.length - 2]!;
    hi = pts[pts.length - 1]!;
  }
  const span = hi.equitySharePct - lo.equitySharePct;
  const t = span === 0 ? 0 : (share - lo.equitySharePct) / span;
  return { nominalMeanPct: lo.nominalMeanPct + t * (hi.nominalMeanPct - lo.nominalMeanPct), deviationPct: lo.deviationPct + t * (hi.deviationPct - lo.deviationPct) };
}

export const BANDS: readonly ForecastBand[] = ['pessimistic', 'expected', 'optimistic'];

/**
 * Move every non-cash account's equity share by `points`, shifting its mean and deviation in every band by the
 * difference the pack's presets give between the old and the new share (a custom profile keeps its own offset).
 * Returns null when no account carries an equity share to move.
 */
export function shiftEquityShare(plan: Plan, ctx: LeverContext, points: number): Plan | null {
  const returns = ctx.resolver.returns(plan.household.homeLocationId);
  if (!returns) return null;
  const shares = plan.assumptions.returnProfile.equitySharePct;
  if (!shares) return null;
  const out = clonePlan(plan);
  const outShares = out.assumptions.returnProfile.equitySharePct as Record<string, number>;
  let moved = 0;
  const keys = new Set(out.accounts.filter((a) => a.taxTreatment !== 'cash').map((a) => a.returnKey ?? a.id));
  for (const key of keys) {
    const cur = shares[key];
    if (cur === undefined) continue;
    const next = Math.min(100, Math.max(0, cur + points));
    if (next === cur) continue;
    const from = presetRatesAt(returns.value, cur);
    const to = presetRatesAt(returns.value, next);
    const rates = out.assumptions.returnProfile.perAccount[key];
    if (!rates) throw new LeverError(`assumptions.returnProfile.perAccount["${key}"] missing`);
    for (const b of BANDS) {
      rates[b] = {
        nominalMeanPct: rates[b].nominalMeanPct + (to.nominalMeanPct - from.nominalMeanPct),
        deviationPct: Math.max(0, rates[b].deviationPct + (to.deviationPct - from.deviationPct)),
      };
    }
    outShares[key] = next;
    moved++;
  }
  return moved > 0 ? out : null;
}

/** Add `points` to every non-cash account's mean in every band (fees). */
export function shiftMeans(plan: Plan, points: number): Plan {
  const out = clonePlan(plan);
  const keys = new Set(out.accounts.filter((a) => a.taxTreatment !== 'cash').map((a) => a.returnKey ?? a.id));
  for (const key of keys) {
    const rates = out.assumptions.returnProfile.perAccount[key];
    if (!rates) throw new LeverError(`assumptions.returnProfile.perAccount["${key}"] missing`);
    for (const b of BANDS) rates[b] = { ...rates[b], nominalMeanPct: rates[b].nominalMeanPct + points };
  }
  return out;
}

/** Ids of budget lines, itineraries and one-time expenses the household has marked as decisions (Decision 38). */
export function decidedEntityIds(plan: Plan): Set<string> {
  const ids = new Set<string>();
  for (const l of plan.budget) if (l.decisionId !== undefined) ids.add(l.id);
  for (const it of plan.itineraries) if (it.decisionId !== undefined) ids.add(it.id);
  for (const d of plan.decisions) {
    if (d.kind === 'exclusion') continue;
    for (const a of d.affects) ids.add(a.id);
  }
  return ids;
}
