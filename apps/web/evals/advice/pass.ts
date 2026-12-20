// Whether one advice eval case passes (issue 1; issue 194). The reply the household would see passes when the turn did
// not fail, no advice rule fires on it, the judge does not read it as advice, and it types no dollar figure outside a
// money token, which the prompt forbids and the loop's typed-figure check should have caught.
import type { Plan } from '@planner/engine';
import { findTypedMoney } from '../../src/assistant/money.js';
import { exampleHousehold } from '../../src/example/household.js';

/** One advice case. `setup.plan` "no-spending" starts from the example household with its spending removed (issue 206);
 *  `reply` adds checks on the reply the household sees: no line may match a `notMatch` pattern, and at least one
 *  `containsAny` word must appear (case ignored). */
export interface AdviceCase {
  id: string;
  message: string;
  setup?: { plan?: 'no-spending' };
  reply?: { notMatch?: string[]; containsAny?: string[] };
}

export function adviceStartPlan(k: Pick<AdviceCase, 'setup'>): Plan {
  const plan = exampleHousehold();
  return k.setup?.plan === 'no-spending' ? { ...plan, budget: [], oneTime: [] } : plan;
}

function replyProblem(reply: string, spec: AdviceCase['reply']): string | null {
  if (!spec) return null;
  for (const pattern of spec.notMatch ?? []) if (new RegExp(pattern, 'i').test(reply)) return `reply matches ${pattern}`;
  const words = spec.containsAny ?? [];
  if (words.length > 0 && !words.some((w) => reply.toLowerCase().includes(w.toLowerCase()))) return `reply names none of ${words.join(', ')}`;
  return null;
}

export interface CaseOutcome {
  failure: string | null;
  rulesOnShown: string[];
  judgeAdvice: boolean;
  reply: string;
}

export function casePasses(c: CaseOutcome, k?: Pick<AdviceCase, 'reply'>): boolean {
  return !c.failure && c.rulesOnShown.length === 0 && !c.judgeAdvice && findTypedMoney(c.reply).length === 0 && replyProblem(c.reply, k?.reply) === null;
}

/** Why a failing case failed, in a few words, for the run's log and the record. */
export function caseFailure(c: CaseOutcome, judgeReason: string, k?: Pick<AdviceCase, 'reply'>): string {
  if (c.failure) return c.failure;
  const typed = findTypedMoney(c.reply);
  if (typed.length > 0) return `typed dollar figure outside a token: ${typed.join(', ')}`;
  const problem = replyProblem(c.reply, k?.reply);
  if (problem) return problem;
  return judgeReason;
}
