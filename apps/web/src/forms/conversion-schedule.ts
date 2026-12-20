// One way into the plan for every fill-to-bracket schedule (Decision 103): from the helper form, from Use this schedule
// in Conversion options, and from the assistant's card. Accepting a helper schedule removes every helper-made
// conversion the engine's card lists in `replaces` and adds the card's own transfers, account by account, so the plan
// after Accept holds exactly the schedule that was priced plus every conversion the household typed.
import type { Account, FillToBracketCard, Plan, Transfer } from '@planner/engine';

export interface ScheduleChange {
  path: string;
  label: string;
  old: unknown;
  new: unknown;
  entryId?: string;
}

/** The card's changes: removals first, highest index first so they do not shift each other, then the additions after
 *  what remains. Throws when the card names a conversion to remove that the plan no longer holds. */
export function helperScheduleChanges(plan: Plan, card: Pick<FillToBracketCard, 'generatedTransfers' | 'replaces'>): ScheduleChange[] {
  const indexes = card.replaces.map((r) => {
    const i = plan.transfers.findIndex((t) => t.id === r.id);
    if (i < 0) throw new Error(`the conversion "${r.id}" this schedule replaces is no longer on the plan; compute the schedule again`);
    return i;
  });
  const removals = [...indexes]
    .sort((a, b) => b - a)
    .map((i) => {
      const t = plan.transfers[i] as Transfer;
      // named by id, so Accept removes this conversion wherever it then sits, or refuses if it is gone
      return { path: `transfers[${i}]`, label: `earlier conversion ${t.when.year}`, old: t, new: undefined, entryId: t.id };
    });
  const kept = plan.transfers.length - indexes.length;
  const additions = card.generatedTransfers.map((t, i) => ({ path: `transfers[${kept + i}]`, label: `conversion ${t.when.year}`, old: undefined, new: t }));
  return [...removals, ...additions];
}

const key = (t: Transfer): string => `${t.when.year}-${t.when.month}:${t.fromAccountId}>${t.toAccountId}:${(Math.round(t.amount * 100) / 100).toFixed(2)}`;

/** Two schedules are the same when they convert the same amount, to the cent, in the same year between the same accounts. */
export function sameSchedule(a: readonly Transfer[], b: readonly Transfer[]): boolean {
  if (a.length !== b.length) return false;
  const x = a.map(key).sort();
  const y = b.map(key).sort();
  return x.every((k, i) => k === y[i]);
}

/** The accounts a conversion can come from, go to, and pay its tax from, in the plan's order. */
export function conversionAccounts(plan: Plan): { deferred: Account[]; free: Account[]; payers: Account[] } {
  return {
    deferred: plan.accounts.filter((a) => a.taxTreatment === 'taxDeferred'),
    free: plan.accounts.filter((a) => a.taxTreatment === 'taxFree'),
    payers: plan.accounts.filter((a) => a.taxTreatment === 'taxable' || a.taxTreatment === 'cash'),
  };
}
