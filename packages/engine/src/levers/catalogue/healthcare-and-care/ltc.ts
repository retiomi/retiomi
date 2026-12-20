// Long-term care: self-funded, insured, or the public safety net, with the reserve each implies. The reserve is
// three years of the pack's private nursing median (today's dollars). The core carries no long-term-care cost, so
// each row prices that approach's modelled cost against the plan as it stands: self-fund spends the reserve in
// the older person's 85th year; insured pays a yearly premium of 2.5% of the reserve from the start year to 85;
// the safety net costs nothing in the plan and carries a reserve of zero. Skipped when the pack has no nursing median.
// The reserve and the premium a previous approach generated are removed first, so approaches never stack.

import { clonePlan, landingAccountId, olderPerson, type CatalogueModule, type LeverContext, type LeverEntry } from '../../index.js';
import type { LtcChoice, Plan } from '../../../model.js';

export const LTC_RESERVE_YEARS = 3;
export const LTC_CARE_AGE = 85;
export const LTC_PREMIUM_PCT_OF_RESERVE = 2.5;
export const LTC_RESERVE_ID = 'lever:ltc-reserve';
export const LTC_PREMIUM_ID = 'lever:ltc-premium';
export const LTC_APPROACHES: readonly LtcChoice['approach'][] = ['self-fund', 'insured', 'public-safety-net'];

export function ltcReserve(plan: Plan, ctx: LeverContext): number | null {
  const ltc = ctx.resolver.ltc(plan.household.homeLocationId);
  const nursing = ltc?.value.nursingPrivateMonthly?.value;
  if (nursing === undefined) return null;
  return nursing * 12 * LTC_RESERVE_YEARS;
}

function applyApproach(plan: Plan, ctx: LeverContext, approach: LtcChoice['approach'], reserve: number): Plan {
  const out = clonePlan(plan);
  const older = olderPerson(plan);
  const careYear = older.birth.year + LTC_CARE_AGE;
  out.oneTime = out.oneTime.filter((o) => o.id !== LTC_RESERVE_ID);
  out.budget = out.budget.filter((l) => l.id !== LTC_PREMIUM_ID);
  out.ltc = approach === 'self-fund' ? { approach, reserveTodayDollars: reserve } : approach === 'insured' ? { approach, insurancePremiumAnnual: (reserve * LTC_PREMIUM_PCT_OF_RESERVE) / 100 } : { approach };
  if (approach === 'self-fund' && careYear >= ctx.startYear && careYear <= ctx.baseline.endYear) {
    out.oneTime.push({ id: LTC_RESERVE_ID, label: 'long-term care (self-funded reserve)', amount: reserve, when: { year: careYear, month: 1 }, category: 'healthcare', fromAccountId: landingAccountId(out) });
  }
  if (approach === 'insured') {
    const end = Math.min(careYear, ctx.baseline.endYear);
    if (end >= ctx.startYear) {
      out.budget.push({ id: LTC_PREMIUM_ID, category: 'insurance', label: 'long-term care insurance', amount: (reserve * LTC_PREMIUM_PCT_OF_RESERVE) / 100, frequency: 'yearly', essential: true, deductible: false, start: { year: ctx.startYear, month: 1 }, end: { year: end, month: 12 }, scope: 'everywhere' });
    }
  }
  return out;
}

export const module: CatalogueModule = {
  entries: (plan, ctx) => {
    const reserve = ltcReserve(plan, ctx);
    if (reserve === null) return [];
    return LTC_APPROACHES.filter((a) => a !== plan.ltc.approach).map(
      (approach): LeverEntry => ({
        id: `health.ltc:${approach}`,
        group: 'healthcare-and-care',
        label: approach === 'self-fund' ? 'Long-term care: self-fund the reserve' : approach === 'insured' ? 'Long-term care: insure' : 'Long-term care: public safety net',
        description:
          approach === 'self-fund'
            ? `Hold a reserve of three years of nursing care (${Math.round(reserve).toLocaleString('en-US')}) and spend it at 85.`
            : approach === 'insured'
              ? `Pay a yearly premium of ${LTC_PREMIUM_PCT_OF_RESERVE}% of the three-year reserve until 85.`
              : 'Rely on the public safety net; no reserve is held.',
        reversibility: approach === 'insured' ? 'irreversible' : 'reversible',
        effort: 'some-admin',
        exclusiveGroup: 'ltc',
        applies: (p) => (p.ltc.approach === approach ? null : `the plan currently relies on "${p.ltc.approach}"`),
        apply: (p) => applyApproach(p, ctx, approach, reserve),
        extras: () => ({ reserveTodayDollars: approach === 'public-safety-net' ? 0 : reserve }),
      }),
    );
  },
};
