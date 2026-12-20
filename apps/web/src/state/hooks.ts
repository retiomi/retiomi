import { createContext, useContext, useRef, useSyncExternalStore } from 'react';
import type { Plan } from '@planner/engine';
import type { PlanStore } from './store.js';
import type { StoreState } from './types.js';

export const StoreContext = createContext<PlanStore | null>(null);

export function useStore(): PlanStore {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useStore: no StoreContext provider above this component');
  return store;
}

/** Object.is, or element-wise Object.is for arrays, so a selector that filters may return a fresh array safely. */
export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
    return true;
  }
  return false;
}

/**
 * Reads a slice of the store. The snapshot handed to React is kept stable while the selected value is shallow-equal
 * to the previous one, which useSyncExternalStore requires (a fresh array every call would loop forever).
 */
export function useStoreState<T>(selector: (state: StoreState) => T, isEqual: (a: T, b: T) => boolean = shallowEqual): T {
  const store = useStore();
  const last = useRef<{ value: T } | null>(null);
  const getSnapshot = (): T => {
    const value = selector(store.getState());
    if (last.current && isEqual(last.current.value, value)) return last.current.value;
    last.current = { value };
    return value;
  };
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}

export function useActivePlan(): Plan {
  return useStoreState((s) => {
    const p = s.plans[s.activePlanId];
    if (!p) throw new Error(`store: active plan "${s.activePlanId}" is missing`);
    return p;
  });
}

