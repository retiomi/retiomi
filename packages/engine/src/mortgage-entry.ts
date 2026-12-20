// A mortgage given the way people say it: "$300k left at 2.5%, 22 years to go" (issue 42). The plan stores the years
// left beside the payment every calculation reads, and this keeps the payment in step with the balance, the rate and
// the years left, the way resolveIncomeEntries keeps a yearly amount in step with a monthly one. The app runs it
// whenever the plan is saved or opened. A payment the household states is kept as it is unless years left are given.

import type { Plan } from './model.js';
import { loanPayment } from './realestate.js';

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A copy of the plan with each mortgage's monthly payment derived from its balance, rate and years left where the
 * household gave years left. The same object comes back when nothing changes. */
export function resolveMortgageEntries(plan: Plan): Plan {
  let changed = false;
  const realEstate = plan.realEstate.map((r) => {
    const m = r.mortgage;
    if (!m || !finite(m.termYearsLeft) || m.termYearsLeft <= 0 || !finite(m.balance) || !finite(m.ratePct)) return r;
    const payment = loanPayment(m.balance, m.ratePct, m.termYearsLeft);
    if (payment === m.paymentMonthly) return r;
    changed = true;
    return { ...r, mortgage: { ...m, paymentMonthly: payment } };
  });
  return changed ? { ...plan, realEstate } : plan;
}
