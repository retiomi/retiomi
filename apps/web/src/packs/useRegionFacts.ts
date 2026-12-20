// The facts the loaded packs switch on for a plan (issue 3), for components that read coverage. One memo per plan.
import { useMemo } from 'react';
import type { Plan } from '@planner/engine';
import type { ResolvedRegionFact } from '@planner/packs';
import { homesWithPackInsurance, regionFactsFor } from '../state/region-facts.js';
import { usePacks } from './context.js';

export function useRegionFacts(plan: Plan): ResolvedRegionFact[] {
  const { resolver } = usePacks();
  return useMemo(() => regionFactsFor(plan, resolver), [plan, resolver]);
}

/** The homes whose place carries a typical insurance premium (issue 110). One memo per plan. */
export function usePackInsuredHomes(plan: Plan): string[] {
  const { resolver } = usePacks();
  return useMemo(() => homesWithPackInsurance(plan, resolver), [plan, resolver]);
}
