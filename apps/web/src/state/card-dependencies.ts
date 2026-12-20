// Which pending cards wait on which (Decision 96). A pending card waits on an earlier pending card of the same plan when
// the two meet: they write the same area, one names an id the other adds, or both write into one check group. The map
// is worked out from the cards each time it is asked for and never stored. Form cards commit at once and never take part.

import type { Id } from '@planner/engine';
import { US_PATHS } from '@planner/engine';
import { parsePath, type PathToken } from './paths.js';
import type { FactCard } from './types.js';

/** The places each check reads. Two cards that both write into one group meet, whatever their areas. */
export const CHECK_GROUPS: readonly (readonly string[])[] = [
  // where the household lives and is covered: the marketplace price check
  ['household.homeLocationId', 'household.taxResidence', 'household.relocations', 'calendar', 'household.people', US_PATHS.coverage],
  // how each account grows: the return-row check
  ['accounts', 'assumptions.returnProfile'],
  // the strategy and the people it names: the strategy check
  ['strategy', 'household.people'],
];

/** The parts of a card the map reads: its changes, and the goals its entries serve before the links are worked out. */
export interface CardFootprint {
  changes: readonly { path: string; old?: unknown; new: unknown; entryId?: string }[];
  servesGoals?: readonly string[];
}

const tokensOf = (path: string): PathToken[] | null => {
  try {
    return parsePath(path);
  } catch {
    return null;
  }
};

/** The outermost list a path goes into (`accounts` for `accounts[2].balance`), else the path itself, as tokens. */
export function areaOf(path: string): PathToken[] {
  const t = tokensOf(path);
  if (!t) return [path];
  const i = t.findIndex((x) => typeof x === 'number');
  return i < 0 ? t : t.slice(0, i);
}

const overlaps = (a: readonly PathToken[], b: readonly PathToken[]): boolean => {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false;
  return true;
};

const areasOf = (f: CardFootprint): PathToken[][] => {
  const out = f.changes.map((c) => areaOf(c.path));
  if (f.servesGoals && f.servesGoals.length > 0) out.push(['goals']);
  return out;
};

const groupsOf = (f: CardFootprint): Set<number> => {
  const out = new Set<number>();
  const areas = areasOf(f);
  CHECK_GROUPS.forEach((group, gi) => {
    if (group.some((g) => areas.some((a) => overlaps(a, parsePath(g))))) out.add(gi);
  });
  return out;
};

/** Every `id` string inside a value. */
function idsIn(v: unknown, out: Set<string>, depth = 0): Set<string> {
  if (depth > 12 || v === null || typeof v !== 'object') return out;
  if (Array.isArray(v)) {
    for (const x of v) idsIn(x, out, depth + 1);
    return out;
  }
  const id = (v as { id?: unknown }).id;
  if (typeof id === 'string' && id !== '') out.add(id);
  for (const x of Object.values(v)) idsIn(x, out, depth + 1);
  return out;
}

/** The ids and return-row keys a card adds: every id in a change's new value that its old value did not have (a whole
 *  new entry, or a whole list with an entry added), and the rows of `assumptions.returnProfile.perAccount`. */
function addedIds(f: CardFootprint): Set<string> {
  const out = new Set<string>();
  for (const c of f.changes) {
    const had = idsIn(c.old, new Set());
    for (const id of idsIn(c.new, new Set())) if (!had.has(id)) out.add(id);
    const t = tokensOf(c.path);
    if (!t) continue;
    // a renamed id is an id the plan did not have
    if (t[t.length - 1] === 'id' && typeof c.new === 'string' && c.new !== '' && c.new !== c.old) out.add(c.new);
    if (t[0] === 'assumptions' && t[1] === 'returnProfile' && t[2] === 'perAccount') {
      if (t.length === 4 && typeof t[3] === 'string') out.add(t[3]);
      if (t.length === 3 && c.new !== null && typeof c.new === 'object') for (const k of Object.keys(c.new as object)) out.add(k);
    }
    if (t[0] === 'assumptions' && t[1] === 'returnProfile' && t.length === 2 && c.new !== null && typeof c.new === 'object') {
      const rows = (c.new as { perAccount?: unknown }).perAccount;
      if (rows !== null && typeof rows === 'object') for (const k of Object.keys(rows as object)) out.add(k);
    }
  }
  return out;
}

/** Every string a card's values name, the entries it writes into, and the goals it serves. */
function namedStrings(f: CardFootprint): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown, depth: number): void => {
    if (depth > 12) return;
    if (typeof v === 'string') out.add(v);
    else if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (v !== null && typeof v === 'object') for (const x of Object.values(v)) walk(x, depth + 1);
  };
  for (const c of f.changes) {
    walk(c.new, 0);
    if (c.entryId) out.add(c.entryId);
  }
  for (const g of f.servesGoals ?? []) out.add(g);
  return out;
}

/** True when `later` builds on `earlier`: the same area, a named id, or a shared check group. */
export function meets(earlier: CardFootprint, later: CardFootprint): boolean {
  const ea = areasOf(earlier);
  if (areasOf(later).some((a) => ea.some((b) => overlaps(a, b)))) return true;
  const added = addedIds(earlier);
  if (added.size > 0) for (const s of namedStrings(later)) if (added.has(s)) return true;
  const eg = groupsOf(earlier);
  for (const g of groupsOf(later)) if (eg.has(g)) return true;
  return false;
}

const inQueue = (c: FactCard): boolean => c.source.kind !== 'form';

/** The pending cards a footprint would wait on, transitively, in the order they were proposed. */
export function blockersOf(footprint: CardFootprint, planId: Id, pending: readonly FactCard[], before?: Id): FactCard[] {
  const queue = pending.filter((c) => c.planId === planId && inQueue(c));
  const end = before === undefined ? queue.length : queue.findIndex((c) => c.id === before);
  const earlier = queue.slice(0, end < 0 ? queue.length : end);
  const chosen = new Set<Id>();
  // walk back from the newest earlier card, so a card met by one already chosen is chosen too
  const frontier: CardFootprint[] = [footprint];
  for (let i = earlier.length - 1; i >= 0; i--) {
    const c = earlier[i]!;
    if (frontier.some((f) => meets(c, f))) {
      chosen.add(c.id);
      frontier.push(c);
    }
  }
  return earlier.filter((c) => chosen.has(c.id));
}

/** The pending cards `cardId` waits on, transitively, in proposal order; empty for a form card or a card not pending. */
export function waitsOn(pending: readonly FactCard[], cardId: Id): FactCard[] {
  const card = pending.find((c) => c.id === cardId);
  if (!card || !inQueue(card)) return [];
  return blockersOf(card, card.planId, pending, cardId);
}

/** The cards `cardId` waits on directly: those it meets itself, not only through another blocker. */
export function directBlockers(pending: readonly FactCard[], cardId: Id): FactCard[] {
  const card = pending.find((c) => c.id === cardId);
  if (!card || !inQueue(card)) return [];
  return waitsOn(pending, cardId).filter((c) => meets(c, card));
}
