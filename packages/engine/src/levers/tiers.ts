// Tiers follow from the computed marks alone (D5): do first = sure, with a positive effect, and reversible or
// one-time; trade-offs = sure or likely with a downside or a lasting commitment (an irreversible move, a sure loss
// taken for something the household values, a likely but not sure gain); bets = the sign depends on a belief.

import type { Tier } from '../output.js';
import type { Marks } from './marks.js';

export function tierOf(marks: Marks, effect: number): Tier {
  if (marks.certainty === 'bet') return 'bets';
  if (marks.certainty === 'sure' && effect > 0 && (marks.reversibility === 'reversible' || marks.reversibility === 'one-time')) return 'do-first';
  return 'trade-offs';
}
