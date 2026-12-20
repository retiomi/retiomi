// The plan panel's two layouts, for side-by-side trial. A: the overview (headline numbers, completion ring, savings
// chart) sits above the sections and scrolls away. B: a compact overview stays pinned at the top while the sections
// scroll under it. The choice is per browser; ?layout=a or ?layout=b in the address picks one and remembers it.
import { useSyncExternalStore } from 'react';

export type Variant = 'a' | 'b';
export const VARIANT_KEY = 'planner.layoutVariant';
export const VARIANT_LABELS: Record<Variant, string> = { a: 'A: overview on top', b: 'B: overview pinned' };

const listeners = new Set<() => void>();

function fromUrl(): Variant | null {
  try {
    const v = new URLSearchParams(window.location.search).get('layout')?.toLowerCase();
    return v === 'a' || v === 'b' ? v : null;
  } catch {
    return null;
  }
}

export function readVariant(): Variant {
  const url = fromUrl();
  if (url) {
    writeVariant(url, false);
    return url;
  }
  try {
    const v = localStorage.getItem(VARIANT_KEY);
    return v === 'b' ? 'b' : 'a';
  } catch {
    return 'a';
  }
}

let current: Variant | null = null;

export function writeVariant(v: Variant, notify = true): void {
  current = v;
  try {
    localStorage.setItem(VARIANT_KEY, v);
  } catch {
    // storage unavailable: the choice lasts for the page only
  }
  if (notify) for (const l of listeners) l();
}

export function useVariant(): Variant {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current ?? (current = readVariant()),
  );
}
