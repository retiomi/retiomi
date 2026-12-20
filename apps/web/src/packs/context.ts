import { createContext, useContext } from 'react';
import type { Pack, Resolver } from '@planner/packs';
import type { LoadedPacks, PackListing } from './load.js';

export interface PacksContextValue {
  loaded: LoadedPacks;
  packs: Record<string, Pack>;
  resolver: Resolver;
  listing: PackListing[];
}

export const PacksContext = createContext<PacksContextValue | null>(null);

export function usePacks(): PacksContextValue {
  const v = useContext(PacksContext);
  if (!v) throw new Error('usePacks: no PacksContext provider above this component');
  return v;
}
