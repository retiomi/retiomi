// Goal links from the entry's side (Decision 56). The model names the goals an entry serves on the card that adds it,
// so the household never wires a link by hand; the entry's form shows those goals as chips the household can remove or
// add to. Many to many: one entry may serve several goals, one goal may be backed by several entries. Pure: every
// function returns plan changes for the store to propose or commit, and none of them writes.

import type { GoalBacking, Plan } from '@planner/engine';
import { getAtPath, parsePath, setAtPath, type PathToken } from './paths.js';
import type { FactChange } from './types.js';

const TOP_LISTS: Record<string, GoalBacking['entity']> = {
  budget: 'budget',
  oneTime: 'oneTime',
  itineraries: 'itineraries',
  transfers: 'transfers',
  income: 'income',
  realEstate: 'realEstate',
};

/** The entity and index a path's item sits at, or null when the path is not inside a list a goal can link to. A
 *  person's retirement date (or the person as a whole) links as 'retirement' with the person's id. */
export function backingTarget(path: string): { entity: GoalBacking['entity']; itemPath: string } | null {
  let t: PathToken[];
  try {
    t = parsePath(path);
  } catch {
    return null;
  }
  const top = typeof t[0] === 'string' ? TOP_LISTS[t[0]] : undefined;
  if (top && typeof t[1] === 'number') return { entity: top, itemPath: `${t[0]}[${t[1]}]` };
  if (t[0] === 'household' && t[1] === 'relocations' && typeof t[2] === 'number') return { entity: 'relocations', itemPath: `household.relocations[${t[2]}]` };
  if (t[0] === 'household' && t[1] === 'people' && typeof t[2] === 'number' && (t.length === 3 || t[3] === 'retirement')) return { entity: 'retirement', itemPath: `household.people[${t[2]}]` };
  return null;
}

/** The link for the entry at a path, read from a plan (the plan after the card's changes, for a new entry). */
export function linkAt(plan: Plan, path: string): GoalBacking | null {
  const target = backingTarget(path);
  if (!target) return null;
  const item = getAtPath(plan, target.itemPath) as { id?: unknown } | undefined;
  return item && typeof item.id === 'string' && item.id !== '' ? { entity: target.entity, id: item.id } : null;
}

// Whether the plan holds the entry a link names, by its entity and id alone: nothing is read or formatted from the
// entry, so an entry whose derived fields are filled in only by the repair on commit still counts.
function holds(plan: Plan, link: GoalBacking): boolean {
  const list: unknown =
    link.entity === 'relocations' ? plan.household.relocations : link.entity === 'retirement' ? plan.household.people : (plan as unknown as Record<string, unknown>)[link.entity];
  return Array.isArray(list) && list.some((x) => x !== null && typeof x === 'object' && (x as { id?: unknown }).id === link.id);
}

const same = (a: GoalBacking, b: GoalBacking) => a.entity === b.entity && a.id === b.id;

/** Ids of the goals an entry backs, in plan order. */
export function goalsBackedBy(plan: Plan, link: GoalBacking): string[] {
  return (plan.goals ?? []).filter((g) => (g.backedBy ?? []).some((l) => same(l, link))).map((g) => g.id);
}

/** The changes that make an entry back exactly the goals named (added where missing, removed where not named), one
 *  change per goal whose list moves. Other links on each goal are kept as they are. */
export function setGoalsFor(plan: Plan, link: GoalBacking, goalIds: string[], label = 'Backed by'): FactChange[] {
  const want = new Set(goalIds);
  const out: FactChange[] = [];
  (plan.goals ?? []).forEach((g, i) => {
    const links = g.backedBy ?? [];
    const has = links.some((l) => same(l, link));
    if (has === want.has(g.id)) return;
    const next = has ? links.filter((l) => !same(l, link)) : [...links, link];
    out.push({ path: `goals[${i}].backedBy`, label, old: g.backedBy, new: next });
  });
  return out;
}

export type ServesResult = { ok: true; changes: FactChange[] } | { ok: false; message: string };

/** A card's changes with the goal links its entries name added on the same card: for each change carrying
 *  `servesGoals`, the entry it adds or edits is linked to each named goal (a goal proposed on this same card included).
 *  A link already present is not repeated; a goal id the plan does not hold is sent back naming the ids it does. */
export function withServedGoals(plan: Plan, changes: FactChange[], serves: (string[] | undefined)[]): ServesResult {
  if (serves.every((s) => !s || s.length === 0)) return { ok: true, changes };
  // each entry is read just after its own change is written, as Accept writes the card in order (Decision 96)
  let after: Plan = plan;
  const seen: Plan[] = [];
  for (const c of changes) {
    after = setAtPath(after, c.path, c.new);
    seen.push(after);
  }
  const out = changes.map((c) => ({ ...c }));
  const goals = after.goals ?? [];
  for (let k = 0; k < changes.length; k++) {
    const ids = serves[k];
    if (!ids || ids.length === 0) continue;
    const path = changes[k]!.path;
    const link = linkAt(seen[k]!, path);
    // The link is read just after its own change and names the entry by id. A later change on the card that removes
    // that entry or changes its id would leave the link naming nothing, so such a card is refused, never guessed
    // (Decision 96): rename first, then serve the goal.
    if (link && !holds(after, link)) return { ok: false, message: `${path}: a later change on this card removes or renames the entry this change links to a goal. Put the rename first, then the change that serves the goal, or remove the entry on its own card.` };
    if (!link) return { ok: false, message: `${path}: servesGoals belongs on a change that adds or edits a budget line, one-time expense, itinerary, transfer, income stream, property, relocation or a person's retirement date, and the item needs its id.` };
    for (const goalId of ids) {
      const gi = goals.findIndex((g) => g.id === goalId);
      if (gi < 0) return { ok: false, message: `${path}: servesGoals names goal "${goalId}", which is not in the plan. The goal ids are: ${goals.map((g) => g.id).join(', ') || 'none yet'}.` };
      const goalPath = `goals[${gi}]`;
      const linksPath = `${goalPath}.backedBy`;
      const whole = out.find((c) => c.path === goalPath);
      if (whole && whole.new && typeof whole.new === 'object') {
        const g = whole.new as { backedBy?: GoalBacking[] };
        const links = g.backedBy ?? [];
        if (!links.some((l) => same(l, link))) whole.new = { ...g, backedBy: [...links, link] };
        continue;
      }
      const own = out.find((c) => c.path === linksPath);
      if (own) {
        const links = Array.isArray(own.new) ? (own.new as GoalBacking[]) : [];
        if (!links.some((l) => same(l, link))) own.new = [...links, link];
        continue;
      }
      const current = (goals[gi]!.backedBy ?? []) as GoalBacking[];
      if (current.some((l) => same(l, link))) continue;
      // this change goes after every other change on the card, so its old value is read from the plan they leave
      out.push({ path: linksPath, label: `Backs goal: ${goals[gi]!.statement}`.slice(0, 80), old: getAtPath(after, linksPath), new: [...current, link] });
    }
  }
  return { ok: true, changes: out };
}
