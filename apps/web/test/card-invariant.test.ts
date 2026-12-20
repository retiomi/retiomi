// Issue 53: what a pending card shows is what Accept writes, over generated sequences of cards. Each round proposes two
// to four cards through plan.propose (edits, removals, renames, new entries, goal links) against the committed plan,
// then accepts them in a random order. A card either commits exactly the old and new values it showed, touching no
// other entry, or is refused with a PlacementError or a CardRefusedError; never a silent different write. PR #50 took
// sixteen review findings, each a hand-built sequence where the two disagreed (post-mortem #55).
import { describe, expect, it } from 'vitest';
import type { Plan } from '@planner/engine';
import { executeTool } from '../src/assistant/tools.js';
import { exampleHousehold } from '../src/example/household.js';
import { CardRefusedError, PlacementError } from '../src/state/store.js';
import type { FactCard } from '../src/state/types.js';
import { toolContext } from './assistant-harness.js';
import { makeStore } from './helpers.js';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GOAL = 'goal-travel';
const linksOf = (p: Plan) => p.goals?.find((g) => g.id === GOAL)?.backedBy ?? [];

// One generated card: its plan.propose changes, chosen against the plan the model sees (the committed plan).
function genCard(r: () => number, p: Plan, fresh: () => string, added: () => number) {
  const n = p.budget.length;
  const k = Math.floor(r() * n);
  const roll = r();
  const link = r() < 0.4 ? { servesGoals: [GOAL] } : {};
  if (roll < 0.3 && n > 0) return [{ path: `budget[${k}].amount`, value: Math.round(r() * 5000) + 1, ...link }];
  if (roll < 0.45 && n > 0) return [{ path: `budget[${k}]`, remove: true }];
  if (roll < 0.6 && n > 0) return [{ path: `budget[${k}].id`, value: fresh() }];
  if (roll < 0.7 && n > 0) return [{ path: `budget[${k}].label`, value: `Label ${fresh()}` }, { path: `budget[${k}].amount`, value: Math.round(r() * 900) + 1 }];
  const id = fresh();
  return [{ path: `budget[${n + added()}]`, value: { id, label: `Line ${id}`, category: 'travel', amount: Math.round(r() * 3000) + 1, frequency: 'yearly' }, ...link }];
}

// A model of what the card means, built independently of the store: its changes replayed in order by entry id against
// the plan before Accept. It returns the budget as an id-to-entry map and the goal's links that Accept must leave, or
// the first change whose shown old value is not what the plan held.
const canon = (x: unknown): string => JSON.stringify(x, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));
function expected(card: FactCard, before: Plan): { budget: Map<string, Record<string, unknown>>; links: Set<string> } | string {
  const budget = new Map(before.budget.map((l) => [l.id, structuredClone(l) as unknown as Record<string, unknown>]));
  const links = new Set(linksOf(before).map((x) => canon(x)));
  const renamed = new Map<string, string>();
  const cur = (id: string) => renamed.get(id) ?? id;
  for (const c of card.changes) {
    const f = /^budget\[\d+\]\.(\w+)$/.exec(c.path)?.[1];
    if (f !== undefined && c.entryId !== undefined) {
      const id = cur(c.entryId);
      const entry = budget.get(id);
      if (!entry) return `${c.path}: the card names ${id}, which the plan does not hold`;
      if (canon(entry[f]) !== canon(c.old)) return `${c.path}: showed old ${JSON.stringify(c.old)}, the entry held ${JSON.stringify(entry[f])}`;
      entry[f] = c.new;
      if (f === 'id') {
        budget.delete(id);
        budget.set(String(c.new), entry);
        renamed.set(c.entryId, String(c.new));
      }
    } else if (/^budget\[\d+\]$/.test(c.path) && c.new === undefined) {
      const id = cur(String(c.entryId));
      if (canon(budget.get(id)) !== canon(c.old)) return `${c.path}: removal showed ${JSON.stringify(c.old)}, the entry held ${JSON.stringify(budget.get(id))}`;
      budget.delete(id);
    } else if (/^budget\[\d+\]$/.test(c.path)) {
      // Accept fills a new budget line's unset start and end with null, and nothing else
      const line: Record<string, unknown> = { start: null, end: null, ...(c.new as Record<string, unknown>) };
      budget.set(String(line['id']), line);
    } else if (/^goals\[\d+\]\.backedBy$/.test(c.path)) {
      const was = new Set((Array.isArray(c.old) ? c.old : []).map(canon));
      const want = new Set((Array.isArray(c.new) ? c.new : []).map(canon));
      for (const x of was) if (!want.has(x)) links.delete(x);
      for (const x of want) if (!was.has(x)) links.add(x);
    } else return `unexpected change ${c.path}`;
  }
  return { budget, links };
}

// Checks one committed card against the plan before and after its Accept; returns what disagreed, or null.
function disagreement(card: FactCard, before: Plan, after: Plan): string | null {
  const want = expected(card, before);
  if (typeof want === 'string') return want;
  const got = new Map(after.budget.map((l) => [l.id, l as unknown as Record<string, unknown>]));
  // an id held twice would vanish into the map, so the count is compared first: Accept adds no copy the card did not show
  if (got.size !== after.budget.length) return `the budget holds an id twice after Accept: ${after.budget.map((l) => l.id).join(', ')}`;
  if (after.budget.length !== want.budget.size) return `the budget has ${after.budget.length} entries after Accept, the card leaves ${want.budget.size}`;
  for (const [id, entry] of want.budget) {
    if (!got.has(id)) return `entry ${id} is missing after Accept`;
    if (canon(got.get(id)) !== canon(entry)) return `entry ${id}: expected ${canon(entry)}, Accept wrote ${canon(got.get(id))}`;
  }
  for (const id of got.keys()) if (!want.budget.has(id)) return `entry ${id} is in the plan, though the card does not add it`;
  const links = new Set(linksOf(after).map((x) => canon(x)));
  for (const x of want.links) if (!links.has(x)) return `the goal link ${x} is missing after Accept`;
  for (const x of links) if (!want.links.has(x)) return `the goal link ${x} is there, though the card does not add it`;
  return null;
}

describe('a pending card commits what it showed, or is refused (issue 53)', () => {
  it('holds over 300 generated sequences of two to four cards accepted in random orders', async () => {
    let committed = 0;
    let refused = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed);
      const store = makeStore(exampleHousehold());
      const ctx = toolContext(store);
      const plan = () => store.getState().plans['plan-1'] ?? Object.values(store.getState().plans)[0]!;
      let next = 0;
      const fresh = () => `g${seed}-${next++}`;
      let adds = 0;
      const base = plan();
      const count = 2 + Math.floor(r() * 3);
      for (let i = 0; i < count; i++) {
        const changes = genCard(r, base, fresh, () => adds++);
        await executeTool('plan.propose', { title: `Card ${i}`, quote: 'q', changes }, ctx, 'strong');
      }
      // a form edit between proposal and Accept moves the list under the pending cards: a line added at the front, or
      // the first line removed, so every index the cards were proposed at now points one entry off
      const shift = r();
      if (shift < 0.7) {
        const list = plan().budget;
        const moved = shift < 0.35 ? [{ id: fresh(), label: 'From a form', category: 'other' as const, amount: 10, frequency: 'monthly' as const, start: null, end: null }, ...list] : list.slice(1);
        store.edit(plan().id, 'Form edit', [{ path: 'budget', label: 'Budget', old: list, new: moved }]);
      }
      // a form edit that links one more line to the goal, which a pending link card must keep
      if (r() < 0.5) {
        const p = plan();
        const gi = (p.goals ?? []).findIndex((g) => g.id === GOAL);
        const links = p.goals![gi]!.backedBy ?? [];
        const extra = p.budget.find((l) => !links.some((x) => x.id === l.id));
        if (extra) store.edit(p.id, 'Form link', [{ path: `goals[${gi}].backedBy`, label: 'Links', old: links, new: [...links, { entity: 'budget', id: extra.id }] }]);
      }
      // accept in a random order until no pending card can be accepted
      let progress = true;
      while (progress && store.getState().pendingCards.length > 0) {
        progress = false;
        const pending = [...store.getState().pendingCards].sort(() => r() - 0.5);
        for (const card of pending) {
          // the evidence is copied before Accept: a store that wrote into the live objects must not rewrite it
          const before = structuredClone(plan());
          const shown = structuredClone(card);
          const state = canon({ plans: store.getState().plans, pending: store.getState().pendingCards });
          try {
            store.commit(card.id);
          } catch (e) {
            if (e instanceof PlacementError || e instanceof CardRefusedError) {
              // a refusal writes nothing: the plan and the pending cards are as they were
              expect(canon({ plans: store.getState().plans, pending: store.getState().pendingCards }), `seed ${seed}, card "${card.title}" was refused after writing`).toBe(state);
              refused++;
              continue;
            }
            throw e;
          }
          committed++;
          progress = true;
          const problem = disagreement(shown, before, plan());
          expect(problem, `seed ${seed}, card "${card.title}": ${problem}\n${JSON.stringify(card.changes)}`).toBeNull();
          break;
        }
      }
    }
    // the generator must exercise both outcomes, or the property says nothing
    expect(committed).toBeGreaterThan(300);
    expect(refused).toBeGreaterThan(10);
  });
});
