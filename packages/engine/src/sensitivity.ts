// Sensitivity (D5, criterion 15): after a run, the ten inputs whose +/-10% change moves net worth at longevity
// (today's dollars) most. Every candidate is a pure plan -> plan function; the effect is a paired lean run against
// the shared baseline. Dates shift by a year (retirement) or three (longevity) instead of 10%. Inflation candidates
// first materialise the scenario's effective per-category rates as a custom table (so a preset household is
// perturbed on the rates it actually runs with) and then scale one category; the general rate is also the deflator.
// Spending is perturbed by its essential and discretionary halves (Decision 25); their sum is not a separate input.

import { createResolver, type InflationCategory, type Pack } from '@planner/packs';
import { planModules, type ModuleSensitivityInput } from './country.js';
import { INFLATION_CATEGORIES, resolveInflation } from './inflation.js';
import { COUNTRY_MODULES } from './modules/index.js';
import type { ForecastBand, Plan, YearMonth } from './model.js';
import type { Sensitivity } from './output.js';
import { runProjection } from './projection.js';
import { addMonths } from './time.js';
import { clonePlan } from './levers/index.js';

export interface SensitivityOptions {
  band: ForecastBand;
  startYear: number;
  /** How many inputs to return; default 10. */
  top?: number;
}

/** One input the analysis perturbs: the module's own shape without its group (direction +1 is the "up" step, -1
 *  the "down" one; `applyPacks` gives the packs to run that step with, when the input scales a figure the location
 *  data holds). */
export type SensitivityCandidate = Omit<ModuleSensitivityInput, 'group'>;


function scale(direction: 1 | -1): number {
  return 1 + 0.1 * direction;
}

/** The rates the scenario runs with, as a custom table, so a single category can be scaled. */
export function materialiseInflation(plan: Plan, packs: Record<string, Pack>): Plan {
  const out = clonePlan(plan);
  const resolver = createResolver(packs, plan.packOverrides);
  const table = resolveInflation(plan.assumptions.inflationProfile, resolver, plan.household.homeLocationId);
  const rates = {} as Record<InflationCategory, number>;
  for (const c of INFLATION_CATEGORIES) rates[c] = table.ratesPct[c];
  out.assumptions.inflationProfile = { ...out.assumptions.inflationProfile, preset: 'custom', ratesPct: rates };
  return out;
}

export function sensitivityCandidates(plan: Plan, packs: Record<string, Pack>): SensitivityCandidate[] {
  const out: SensitivityCandidate[] = [];
  const bands: ForecastBand[] = ['pessimistic', 'expected', 'optimistic'];
  // the inputs a country module owns (coverage, benefits) are the module's to name and perturb (Decision 94)
  const moduleInputs = planModules(COUNTRY_MODULES, plan).flatMap((m) => m.plan.sensitivityInputs(plan, scale));

  out.push({
    input: 'assumptions.inflationProfile.ratesPct.general',
    label: 'general inflation (inflation profile)',
    apply: (p, d) => {
      const o = materialiseInflation(p, packs);
      o.assumptions.inflationProfile.ratesPct.general *= scale(d);
      o.assumptions.inflationProfile.benefitColaPct *= scale(d);
      return o;
    },
  });
  out.push({
    input: 'assumptions.inflationProfile.ratesPct.healthcare',
    label: 'healthcare inflation',
    apply: (p, d) => {
      const o = materialiseInflation(p, packs);
      o.assumptions.inflationProfile.ratesPct.healthcare *= scale(d);
      return o;
    },
  });
  // One candidate per return key: accounts sharing a key share one input in the plan (perAccount[key]).
  const keys = new Map<string, string[]>();
  for (const a of plan.accounts) {
    const key = a.returnKey ?? a.id;
    const list = keys.get(key) ?? [];
    list.push(a.label);
    keys.set(key, list);
  }
  for (const [key, labels] of keys) {
    out.push({
      input: `assumptions.returnProfile.perAccount.${key}.nominalMeanPct`,
      label: `return mean (${labels.join(', ')})`,
      apply: (p, d) => {
        const o = clonePlan(p);
        const src = o.assumptions.returnProfile.perAccount[key];
        if (!src) throw new Error(`assumptions.returnProfile.perAccount["${key}"] missing`);
        for (const b of bands) src[b] = { nominalMeanPct: src[b].nominalMeanPct * scale(d), deviationPct: src[b].deviationPct };
        return o;
      },
    });
  }
  const scaleLines = (o: Plan, d: 1 | -1, pick: (line: Plan['budget'][number]) => boolean): void => {
    for (const l of o.budget) if (pick(l)) l.amount *= scale(d);
  };
  if (plan.budget.some((l) => l.essential)) {
    out.push({ input: 'budget[essential].amount', label: 'essential spending', apply: (p, d) => { const o = clonePlan(p); scaleLines(o, d, (l) => l.essential); return o; } });
  }
  if (plan.budget.some((l) => !l.essential)) {
    out.push({ input: 'budget[discretionary].amount', label: 'discretionary spending', apply: (p, d) => { const o = clonePlan(p); scaleLines(o, d, (l) => !l.essential); return o; } });
  }
  for (const c of moduleInputs) if (c.group === 'coverage') out.push(c);
  out.push({
    input: 'household.people[*].retirement',
    label: 'retirement date (one year)',
    apply: (p, d) => {
      const o = clonePlan(p);
      for (const person of o.household.people) person.retirement = addMonths(person.retirement, 12 * d);
      for (const s of o.income) {
        // an absent end is open-ended, like null (issue 112)
        if (s.kind !== 'work' || s.to === null || s.to === undefined) continue;
        s.to = addMonths(s.to, 12 * d) as YearMonth;
      }
      return o;
    },
  });
  out.push({
    input: 'household.people[*].longevityAge',
    label: 'longevity (three years)',
    apply: (p, d) => {
      const o = clonePlan(p);
      for (const person of o.household.people) person.longevityAge += 3 * d;
      return o;
    },
  });
  for (const c of moduleInputs) if (c.group === 'benefits') out.push(c);
  for (const re of plan.realEstate) {
    out.push({
      input: `realEstate.${re.id}.value`,
      label: `value of ${re.label}`,
      apply: (p, d) => {
        const o = clonePlan(p);
        const r = o.realEstate.find((x) => x.id === re.id);
        if (r) r.value *= scale(d);
        return o;
      },
    });
  }
  if (plan.itineraries.length > 0 || plan.budget.some((l) => l.category === 'travel')) {
    out.push({
      input: 'itineraries[*].legs + budget[travel]',
      label: 'travel spend',
      apply: (p, d) => {
        const o = clonePlan(p);
        for (const it of o.itineraries) {
          for (const leg of it.legs) {
            leg.lodgingPerNight *= scale(d);
            leg.transportToNext *= scale(d);
            for (const k of Object.keys(leg.dailySpend) as (keyof typeof leg.dailySpend)[]) {
              const v = leg.dailySpend[k];
              if (v !== undefined) leg.dailySpend[k] = v * scale(d);
            }
          }
        }
        scaleLines(o, d, (l) => l.category === 'travel');
        return o;
      },
    });
  }
  for (const s of plan.income) {
    out.push({
      input: `income.${s.id}.amountPerYear`,
      label: `income: ${s.label}`,
      apply: (p, d) => {
        const o = clonePlan(p);
        const st = o.income.find((x) => x.id === s.id);
        if (st) st.amountPerYear *= scale(d);
        return o;
      },
    });
  }
  return out;
}

export function sensitivity(plan: Plan, packs: Record<string, Pack>, options: SensitivityOptions): Sensitivity[] {
  const { band, startYear } = options;
  const top = options.top ?? 10;
  const base = runProjection(plan, packs, { band, startYear, lean: true }).headline.netWorthAtLongevityToday;
  const rows: Sensitivity[] = [];
  for (const c of sensitivityCandidates(plan, packs)) {
    const run = (d: 1 | -1): number => runProjection(c.apply(plan, d), c.applyPacks?.(packs, d) ?? packs, { band, startYear, lean: true }).headline.netWorthAtLongevityToday;
    const up = run(1);
    const down = run(-1);
    rows.push({ input: c.input, label: c.label, effectOnNetWorthAtLongevity: up - base, effectForMinus10: down - base });
  }
  const size = (r: Sensitivity): number => Math.max(Math.abs(r.effectOnNetWorthAtLongevity), Math.abs(r.effectForMinus10));
  rows.sort((a, b) => size(b) - size(a));
  return rows.slice(0, top);
}
