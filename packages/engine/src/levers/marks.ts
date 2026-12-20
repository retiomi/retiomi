// Effectiveness marks (D5, Decision 36): computed from banded and Monte Carlo re-pricing, never from a weighted
// score. Certainty: sure when the sign of the effect holds under all three bands (and in at least 99% of paths when
// Monte Carlo ran), likely when it holds in at least 90% of paths, bet otherwise. Downside: the change in the
// worst-decile ending wealth when Monte Carlo ran, else the change in the pessimistic-band result. A lever that
// trades mean against deviation (more equity, less cash buffer, a glide path) is always a bet: its sign rests on the
// equity premium holding, and neither the bands (which move every account's mean together) nor paired paths drawn
// from the same premium put that belief under test. Ruled 2026-11-02 after real pack data made "raise equity to
// 100%" come out sure on every path. Payoff year: the first year the cumulative paired difference in today's-dollar
// net worth turns positive.

import type { ForecastBand } from '../model.js';
import type { Certainty, LeverRow } from '../output.js';
import type { Effort, Reversibility } from './index.js';

export type Marks = NonNullable<LeverRow['marks']>;

export const SURE_PATH_SHARE = 0.99;
export const LIKELY_PATH_SHARE = 0.9;
const CENT = 0.005;

export interface MarkInputs {
  /** Effect under the scenario's band (today's dollars at longevity). */
  effect: number;
  /** Effect under each band. */
  banded: Record<ForecastBand, number>;
  /** Per-path ending wealth before and after, when Monte Carlo ran. */
  paths: { before: Float64Array; after: Float64Array; p10Before: number; p10After: number } | null;
  /** After minus before, today's-dollar net worth, per projection year from the start year. */
  byYearDiff: number[];
  startYear: number;
  reversibility: Reversibility;
  effort: Effort;
  /** The lever trades mean against deviation; without paths its sign cannot be called sure. */
  cutsBothWays: boolean;
}

function signOf(v: number): -1 | 0 | 1 {
  if (v > CENT) return 1;
  if (v < -CENT) return -1;
  return 0;
}

/** Share of paths whose paired difference carries the same sign as the expected-path effect. */
export function agreeingPathShare(before: Float64Array, after: Float64Array, sign: -1 | 0 | 1): number {
  if (before.length !== after.length) throw new Error(`paired Monte Carlo runs have ${before.length} and ${after.length} paths`);
  if (before.length === 0) return 0;
  let agree = 0;
  for (let i = 0; i < before.length; i++) if (signOf((after[i] as number) - (before[i] as number)) === sign) agree++;
  return agree / before.length;
}

export function certaintyOf(inputs: MarkInputs): Certainty {
  if (inputs.cutsBothWays) return 'bet';
  const sign = signOf(inputs.effect);
  const bandsAgree = (['pessimistic', 'expected', 'optimistic'] as const).every((b) => signOf(inputs.banded[b]) === sign);
  if (!inputs.paths) return bandsAgree ? 'sure' : 'bet';
  const share = agreeingPathShare(inputs.paths.before, inputs.paths.after, sign);
  if (bandsAgree && share >= SURE_PATH_SHARE) return 'sure';
  if (share >= LIKELY_PATH_SHARE) return 'likely';
  return 'bet';
}

export function payoffYearOf(byYearDiff: number[], startYear: number): number | null {
  for (let i = 0; i < byYearDiff.length; i++) if ((byYearDiff[i] as number) > CENT) return startYear + i;
  return null;
}

export function computeMarks(inputs: MarkInputs): Marks {
  return {
    certainty: certaintyOf(inputs),
    downside: inputs.paths ? inputs.paths.p10After - inputs.paths.p10Before : inputs.banded.pessimistic,
    payoffYear: payoffYearOf(inputs.byYearDiff, inputs.startYear),
    reversibility: inputs.reversibility,
    effort: inputs.effort,
  };
}
