// Attribution identity (D5, Decision 33, criterion 25): opening + growth + contributions + income - spending
// - taxes - one-time +/- home equity change = closing, in future dollars, to the cent (net worth less debts; the
// interest on debts is the "debt" spending group, Decision 75); the final line is the
// amount removed by converting closing to today's dollars. "contributions" here are the external inflows only
// (employer match): a household's own contribution moves money between its accounts and is not new wealth.

import type { BudgetCategory, Id } from './model.js';
import type { Attribution } from './output.js';
import { deflationAmount, toToday } from './deflate.js';

export type SpendingGroup = keyof Attribution['spendingByGroup'];

export const CATEGORY_GROUP: Record<BudgetCategory, Exclude<SpendingGroup, 'debt'>> = {
  housing: 'housing',
  utilities: 'living',
  groceries: 'living',
  dining: 'living',
  transport: 'living',
  healthcare: 'healthcare',
  insurance: 'living',
  leisure: 'living',
  travel: 'travel',
  education: 'living',
  gifts: 'living',
  subscriptions: 'living',
  familySupport: 'living',
  other: 'other',
};

export function emptyGroups(): Attribution['spendingByGroup'] {
  return { living: 0, housing: 0, healthcare: 0, travel: 0, other: 0, debt: 0 };
}

export function sumGroups(g: Attribution['spendingByGroup']): number {
  return g.living + g.housing + g.healthcare + g.travel + g.other + g.debt;
}

export function sumTaxes(t: Attribution['taxes']): number {
  return t.income + t.capitalGains + t.surcharges + t.penalties + t.state;
}

export function sumRecord(r: Record<Id, number>): number {
  let s = 0;
  for (const v of Object.values(r)) s += v;
  return s;
}

/** The identity's right-hand side from its parts. */
export function identityClosing(a: Omit<Attribution, 'closing' | 'deflationToToday' | 'closingToday'>): number {
  return a.opening + sumRecord(a.growthByAccount) + a.contributions + a.income - sumGroups(a.spendingByGroup) - sumTaxes(a.taxes) - a.oneTime + a.homeEquityChange;
}

/** Sum yearly attributions into the horizon line; opening is the first year's, closing the last year's. */
export function horizonAttribution(byYear: Attribution[], deflatorAtEnd: number): Attribution {
  const first = byYear[0];
  const last = byYear[byYear.length - 1];
  if (!first || !last) throw new Error('attribution: no years to sum');
  const growthByAccount: Record<Id, number> = {};
  const spendingByGroup = emptyGroups();
  const taxes: Attribution['taxes'] = { income: 0, capitalGains: 0, surcharges: 0, penalties: 0, state: 0 };
  let contributions = 0;
  let income = 0;
  let oneTime = 0;
  let homeEquityChange = 0;
  for (const y of byYear) {
    for (const [id, g] of Object.entries(y.growthByAccount)) growthByAccount[id] = (growthByAccount[id] ?? 0) + g;
    for (const k of Object.keys(spendingByGroup) as SpendingGroup[]) spendingByGroup[k] += y.spendingByGroup[k];
    for (const k of Object.keys(taxes) as (keyof Attribution['taxes'])[]) taxes[k] += y.taxes[k];
    contributions += y.contributions;
    income += y.income;
    oneTime += y.oneTime;
    homeEquityChange += y.homeEquityChange;
  }
  const closing = last.closing;
  return {
    scope: 'horizon',
    opening: first.opening,
    growthByAccount,
    contributions,
    income,
    spendingByGroup,
    taxes,
    oneTime,
    homeEquityChange,
    closing,
    deflationToToday: deflationAmount(closing, deflatorAtEnd),
    closingToday: toToday(closing, deflatorAtEnd),
  };
}
