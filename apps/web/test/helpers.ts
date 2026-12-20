// Small fixtures shared by the web tests: a store over a plan with a fixed clock and counting ids, and an
// in-memory key-value storage.

import type { Plan } from '@planner/engine';
import { createResolver, type Pack } from '@planner/packs';
import type { PacksContextValue } from '../src/packs/context.js';
import { exampleHousehold } from '../src/example/household.js';
import { createStore, initialState, type PlanStore } from '../src/state/store.js';

export const NOW = '2026-11-02T10:00:00.000Z';

export function makeStore(plan: Plan = exampleHousehold()): PlanStore {
  let n = 0;
  return createStore(initialState(plan), { now: () => NOW, newId: () => `id-${++n}` });
}

export interface MemoryStorage {
  map: Map<string, string>;
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export function memoryStorage(): MemoryStorage {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

/** The packs context the app provides, over an already-loaded pack set. */
export function packsContextValue(p: Record<string, Pack>): PacksContextValue {
  return { loaded: { packs: p, ids: Object.keys(p), warnings: [], expired: [], indexSource: 'shipped-list' }, packs: p, resolver: createResolver(p), listing: [] };
}
