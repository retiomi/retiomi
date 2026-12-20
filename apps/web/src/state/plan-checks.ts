// The checks a card must pass to reach the plan (Decision 96): one function that `plan.propose` and Accept both call,
// so the two cannot drift. Each check refuses only a problem the card adds; a problem the plan already had does not
// stop an unrelated card.

import type { Plan } from '@planner/engine';
import type { Resolver } from '@planner/packs';
import { bandRate, ReturnProfileError, strategyProblems, unpricedMarketplaceSegments, usPlan, usPlanProblems } from '@planner/engine';
import { repairPlan, shapeProblems } from './repair.js';

/** What the marketplace check needs from the deployment; without it that one check is skipped (a store with no packs). */
export interface CheckContext {
  resolver: Resolver;
  startYear: number;
}

/** Why a card cannot be accepted. `reason` is for the household; `message` adds what the assistant should do instead. */
export interface CardProblem {
  reason: string;
  message: string;
}

const added = (before: string[], after: string[]): string[] => {
  const had = new Set(before);
  return [...new Set(after.filter((p) => !had.has(p)))];
};

const sectionProblems = (p: Plan): string[] => {
  try {
    return usPlanProblems(usPlan(p));
  } catch (e) {
    return [e instanceof Error ? e.message : String(e)];
  }
};

const returnRowProblems = (p: Plan): string[] => {
  const out: string[] = [];
  for (const account of p.accounts) {
    for (const band of ['pessimistic', 'expected', 'optimistic'] as const) {
      try {
        bandRate(p.assumptions.returnProfile, account, band);
      } catch (e) {
        if (!(e instanceof ReturnProfileError)) throw e;
        // every band is checked and every missing field named, so a gap already in the plan cannot hide a new one
        out.push(...e.message.split('; '));
      }
    }
  }
  return out;
};

// The engine refuses an account or income line whose owner is not a person in the household (Decision 90).
const ownerProblems = (p: Plan): string[] => {
  const people = new Set(p.household.people.map((x) => x.id));
  const out: string[] = [];
  for (const a of p.accounts) if (a.ownerId !== 'joint' && !people.has(a.ownerId)) out.push(`accounts.${a.id}.ownerId "${a.ownerId}" is not a person in the household`);
  for (const s of p.income) if (s.ownerId !== 'joint' && !people.has(s.ownerId)) out.push(`income.${s.id}.ownerId "${s.ownerId}" is not a person in the household`);
  return out;
};

const strategyText = (p: Plan): string[] => strategyProblems(p.strategy, p).map((x) => `${x.slot} phase ${x.index + 1}${x.field ? ` ${x.field}` : ''}: ${x.message}`);

const unpriced = (p: Plan, ctx: CheckContext): string[] => {
  try {
    return unpricedMarketplaceSegments(p, ctx);
  } catch {
    return [];
  }
};

/**
 * The first problem `after` has that `before` did not, or null. `before` is the plan the card is applied to; `after` is
 * the plan it would leave (repaired here, as the store repairs on commit).
 */
export function cardProblem(before: Plan, after: Plan, ctx?: CheckContext): CardProblem | null {
  const was = repairPlan(before);
  const now = repairPlan(after);
  const shape = added(shapeProblems(was), shapeProblems(now));
  if (shape.length > 0) return { reason: `required fields are empty: ${shape.join('; ')}`, message: `the change leaves required fields empty: ${shape.join('; ')}. Propose the whole item with these fields, or ask the household for them first.` };
  const section = added(sectionProblems(was), sectionProblems(now));
  if (section.length > 0) return { reason: `the plan would not read: ${section.join('; ')}`, message: `the change leaves the plan unreadable: ${section.join('; ')}. Propose the whole item with every field it needs.` };
  const strategy = added(strategyText(was), strategyText(now));
  if (strategy.length > 0) return { reason: `the strategy would not be sound: ${strategy.join('; ')}`, message: `the strategy is not sound: ${strategy.join('; ')}. Use the changes a strategy, claiming or spend-down result gives.` };
  const owners = added(ownerProblems(was), ownerProblems(now));
  if (owners.length > 0) return { reason: `the plan would not run: ${owners.join('; ')}`, message: `the plan would not run after this card: ${owners.join('; ')}. Name a person the household has, or add the person on an earlier card.` };
  const rows = added(returnRowProblems(was), returnRowProblems(now));
  if (rows.length > 0) return { reason: `the plan would not run: ${rows.join('; ')}`, message: `the plan would not run after this card: ${rows.join('; ')}. Give each account a returnKey naming an existing row, or add its row on the same card.` };
  if (ctx) {
    const tiers = added(unpriced(was, ctx), unpriced(now, ctx));
    if (tiers.length > 0) return { reason: `the plan would not run: the location data has no marketplace prices for ${tiers.join('; ')}`, message: `the plan would not run after this card: the location data has no marketplace prices for ${tiers.join('; ')}. Tell the household in one sentence and ask which priced tier to plan with; never choose one for them.` };
  }
  return null;
}
