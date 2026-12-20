// The 65+ supplemental approach: plan letter G, plan letter N, or no supplemental plan, for the choices the plan
// does not already make. A decided healthcare path (Decision 38) removes these rows. A premium the household typed
// is a quote for the letter it had: a segment whose letter changes loses it, so the new letter is priced from the
// packs (or lands in `unpriced` when they carry no rate for it), never at the old letter's quote.

import { clonePlan, coverageAhead, type CatalogueModule, type LeverEntry } from '../../index.js';
import type { Plan } from '../../../model.js';
import { usPlan } from '../../../modules/us/index.js';

export const SUPPLEMENTAL_CHOICES = ['G', 'N', 'none'] as const;
export type SupplementalChoice = (typeof SUPPLEMENTAL_CHOICES)[number];

export function medicareAhead(plan: Plan, startYear: number): boolean {
  return coverageAhead(plan, startYear, 'medicare');
}

export function currentSupplemental(plan: Plan): Set<string> {
  return new Set(usPlan(plan).coverage.segments.filter((s) => s.coverage === 'medicare').map((s) => s.medigapLetter ?? 'none'));
}

export const module: CatalogueModule = {
  entries: (plan, ctx) => {
    if (!medicareAhead(plan, ctx.startYear)) return [];
    const current = currentSupplemental(plan);
    return SUPPLEMENTAL_CHOICES.filter((c) => !(current.size === 1 && current.has(c))).map(
      (choice): LeverEntry => ({
        id: `health.supplemental:${choice}`,
        group: 'healthcare-and-care',
        label: choice === 'none' ? 'No supplemental plan after 65' : `Supplemental plan letter ${choice} after 65`,
        description: choice === 'none' ? 'Every 65+ segment drops its supplemental plan.' : `Every 65+ segment uses supplemental plan letter ${choice}.`,
        reversibility: 'reversible',
        effort: 'one-decision',
        binding: { kind: 'supplemental' },
        exclusiveGroup: 'supplemental',
        applies: (p) => (medicareAhead(p, ctx.startYear) ? '65+ program years lie ahead' : null),
        apply: (p) => {
          const out = clonePlan(p);
          for (const s of usPlan(out).coverage.segments) {
            if (s.coverage !== 'medicare') continue;
            if ((s.medigapLetter ?? 'none') === choice) continue;
            delete s.medigapPremiumOverrideMonthly;
            if (choice === 'none') delete s.medigapLetter;
            else s.medigapLetter = choice;
          }
          return out;
        },
      }),
    );
  },
};
