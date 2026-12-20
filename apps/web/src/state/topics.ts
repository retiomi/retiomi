// The left panel's topics (D7), the plan paths each one owns, and its completion state.

import { benefitFor, usPlan, US_PATHS, type Plan } from '@planner/engine';
import { parsePath } from './paths.js';

export type TopicId =
  | 'summary'
  | 'household'
  | 'accounts'
  | 'home'
  | 'debts'
  | 'income'
  | 'expenses'
  | 'healthcare'
  | 'live-travel'
  | 'money-flows'
  | 'estate'
  | 'assumptions'
  | 'scenarios';

export interface Topic {
  id: TopicId;
  label: string;
  /** Short label for the collapsed rail: one word that fits 88px at 14px. */
  short: string;
  /** Top-level plan keys this topic owns; open questions on these paths count against it. */
  roots: string[];
  /** Part of the six-things checklist (D6 forms). */
  checklist?: boolean;
}

export const TOPICS: readonly Topic[] = [
  { id: 'summary', label: 'Summary', short: 'Summary', roots: [] },
  { id: 'household', label: 'Household', short: 'House', roots: ['household', 'goals'], checklist: true },
  { id: 'accounts', label: 'Accounts', short: 'Money', roots: ['accounts'], checklist: true },
  { id: 'home', label: 'Home and real estate', short: 'Home', roots: ['realEstate'], checklist: true },
  { id: 'debts', label: 'Debts', short: 'Debts', roots: ['debts'] },
  { id: 'income', label: 'Income', short: 'Income', roots: ['income'], checklist: true },
  { id: 'expenses', label: 'Expenses', short: 'Spend', roots: ['budget', 'oneTime'], checklist: true },
  { id: 'healthcare', label: 'Healthcare', short: 'Health', roots: [], checklist: true },
  { id: 'live-travel', label: 'Where you live and travel', short: 'Travel', roots: ['calendar', 'itineraries'] },
  { id: 'money-flows', label: 'Withdrawals and transfers', short: 'Withdraw', roots: ['transfers', 'withdrawal'] },
  { id: 'estate', label: 'Estate', short: 'Estate', roots: ['legacy', 'ltc'] },
  { id: 'assumptions', label: 'Assumptions', short: 'Rates', roots: ['assumptions'] },
  { id: 'scenarios', label: 'Scenarios', short: 'What if', roots: [] },
];

export function topicForPath(path: string): TopicId | null {
  // the country module's fields sit under one root and belong to three topics, where their forms are
  if (path.startsWith(US_PATHS.root)) return path.startsWith(US_PATHS.coverage) ? 'healthcare' : path.startsWith(US_PATHS.accountRules) ? 'accounts' : 'household';
  const first = parsePath(path)[0];
  if (typeof first !== 'string') return null;
  for (const t of TOPICS) if (t.roots.includes(first)) return t.id;
  return null;
}

export type Completion = 'empty' | 'partial' | 'complete';

/** Completion is about presence, never about money: does the section hold what the planner needs to run. */
export function completionFor(topic: TopicId, plan: Plan): Completion {
  switch (topic) {
    case 'household': {
      const people = plan.household.people.length > 0;
      const home = plan.household.homeLocationId !== '';
      return people && home ? 'complete' : people || home ? 'partial' : 'empty';
    }
    case 'accounts':
      return plan.accounts.length > 0 ? 'complete' : 'empty';
    case 'home':
      return plan.realEstate.length > 0 ? 'complete' : 'empty';
    case 'debts':
      // no debts is a complete answer: most households carry none beyond the mortgage
      return 'complete';
    case 'income':
      return plan.income.length > 0 || plan.household.people.some((p) => benefitFor(plan, p.id)) ? 'complete' : 'empty';
    case 'expenses':
      return plan.budget.length >= 3 ? 'complete' : plan.budget.length > 0 ? 'partial' : 'empty';
    case 'healthcare': {
      const segments = usPlan(plan).coverage.segments;
      const covered = new Set(segments.map((s) => s.personId));
      const all = plan.household.people.every((p) => covered.has(p.id));
      return segments.length === 0 ? 'empty' : all ? 'complete' : 'partial';
    }
    case 'live-travel':
      return plan.calendar.patterns.length > 0 || plan.itineraries.length > 0 ? 'complete' : 'empty';
    case 'money-flows':
      return plan.transfers.length > 0 ? 'complete' : 'partial';
    case 'estate':
      return plan.legacy.amountTodayDollars > 0 || plan.ltc.approach !== 'self-fund' ? 'complete' : 'partial';
    case 'assumptions':
      return 'complete';
    case 'summary':
    case 'scenarios':
      return 'complete';
  }
}

export function checklist(plan: Plan): { topic: Topic; completion: Completion }[] {
  return TOPICS.filter((t) => t.checklist).map((topic) => ({ topic, completion: completionFor(topic.id, plan) }));
}
