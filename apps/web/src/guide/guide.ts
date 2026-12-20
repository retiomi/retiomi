// The intake guide (issue 2): ordered steps that walk a household through the facts the plan needs, in conversation.
// The guide is data with a closed shape: what each step is for, what to have ready, the facts it fills (by the names
// coverage uses), the words to ask with and an example answer, and an optional declarative condition. All question
// wording lives in guides; packs never carry questions. Progress is never stored: it is read from coverage, so the
// current step is the first one with a fact still missing.

import type { CoverageFact, FactState, PlanCoverage } from '../state/coverage.js';
import { FACT_KEYS } from '../state/coverage.js';
import shipped from './intake.json';

/** A step applies only when this holds. "absent" means coverage has no such fact for this plan. */
export interface GuideCondition {
  fact: string;
  is: FactState | 'present' | 'absent';
}

export interface GuideStep {
  id: string;
  title: string;
  goal: string;
  haveReady: string[];
  facts: string[];
  ask: string;
  example: string;
  when?: GuideCondition;
}

export interface IntakeGuide {
  schema: 'intake-guide/1';
  id: string;
  title: string;
  steps: GuideStep[];
}

/** todo: a fact is missing. assumed: nothing missing, a stated default stands in somewhere. done: all from you.
 *  skipped: the condition does not hold, or the plan has none of the step's facts. */
export type StepStatus = 'todo' | 'assumed' | 'done' | 'skipped';

export interface StepProgress {
  step: GuideStep;
  status: StepStatus;
  /** The step's facts on this plan, per person or account where coverage splits them. */
  facts: CoverageFact[];
  missing: CoverageFact[];
}

export interface GuideProgress {
  guide: IntakeGuide;
  steps: StepProgress[];
  /** The first step with a fact still missing; null once every step has what it needs. */
  current: StepProgress | null;
  /** The todo step after the current one, where the conversation goes if the household skips. */
  next: StepProgress | null;
  /** Steps that count toward progress (not skipped), and how many of those are no longer todo. */
  counted: number;
  finished: number;
}

const STEP_KEYS = new Set(['id', 'title', 'goal', 'haveReady', 'facts', 'ask', 'example', 'when']);
const GUIDE_KEYS = new Set(['schema', 'id', 'title', 'steps']);
const CONDITION_IS = new Set(['given', 'assumed', 'missing', 'present', 'absent']);
const ID = /^[a-z][a-z0-9-]*$/;

function text(v: unknown): v is string {
  return typeof v === 'string' && v.trim() !== '';
}

/** Every problem with a guide, in words; empty when it is valid. Unknown keys are refused, so the shape stays closed. */
export function guideProblems(raw: unknown): string[] {
  const out: string[] = [];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return ['the guide is not an object'];
  const g = raw as Record<string, unknown>;
  for (const k of Object.keys(g)) if (!GUIDE_KEYS.has(k)) out.push(`unknown key "${k}"`);
  if (g['schema'] !== 'intake-guide/1') out.push('schema must be "intake-guide/1"');
  if (!text(g['id']) || !ID.test(g['id'])) out.push('id must be lower-case words joined by dashes');
  if (!text(g['title'])) out.push('title is empty');
  if (!Array.isArray(g['steps']) || g['steps'].length === 0) return [...out, 'steps must be a non-empty list'];
  const seen = new Set<string>();
  g['steps'].forEach((s: unknown, i: number) => {
    const at = `steps[${i}]`;
    if (typeof s !== 'object' || s === null || Array.isArray(s)) return void out.push(`${at} is not an object`);
    const step = s as Record<string, unknown>;
    for (const k of Object.keys(step)) if (!STEP_KEYS.has(k)) out.push(`${at}: unknown key "${k}"`);
    if (!text(step['id']) || !ID.test(step['id'])) out.push(`${at}: id must be lower-case words joined by dashes`);
    else if (seen.has(step['id'])) out.push(`${at}: id "${step['id']}" is used twice`);
    else seen.add(step['id']);
    for (const k of ['title', 'goal', 'ask', 'example']) if (!text(step[k])) out.push(`${at}: ${k} is empty`);
    for (const k of ['haveReady', 'facts']) {
      const list = step[k];
      if (!Array.isArray(list) || list.length === 0 || !list.every(text)) out.push(`${at}: ${k} must be a non-empty list of text`);
    }
    if (Array.isArray(step['facts'])) {
      for (const f of step['facts']) if (typeof f === 'string' && !FACT_KEYS.includes(f)) out.push(`${at}: no fact named "${f}"`);
    }
    if (step['when'] !== undefined) {
      const w = step['when'] as Record<string, unknown> | null;
      if (typeof w !== 'object' || w === null || Object.keys(w).some((k) => k !== 'fact' && k !== 'is')) out.push(`${at}: when must be { fact, is }`);
      else {
        if (typeof w['fact'] !== 'string' || !FACT_KEYS.includes(w['fact'])) out.push(`${at}: when names no fact "${String(w['fact'])}"`);
        if (typeof w['is'] !== 'string' || !CONDITION_IS.has(w['is'])) out.push(`${at}: when.is must be given, assumed, missing, present or absent`);
      }
    }
  });
  return out;
}

export function parseGuide(raw: unknown): IntakeGuide {
  const problems = guideProblems(raw);
  if (problems.length > 0) throw new Error(`intake guide: ${problems.join('; ')}`);
  return raw as IntakeGuide;
}

/** The guide this build ships. A deployment's own guide replaces it (adviser guides, issue 3). */
export const DEFAULT_GUIDE: IntakeGuide = parseGuide(shipped);

function holds(when: GuideCondition | undefined, facts: CoverageFact[]): boolean {
  if (!when) return true;
  const own = facts.filter((f) => f.key === when.fact);
  if (when.is === 'absent') return own.length === 0;
  if (when.is === 'present') return own.length > 0;
  return own.some((f) => f.state === when.is);
}

export function guideProgress(guide: IntakeGuide, coverage: PlanCoverage): GuideProgress {
  const all = coverage.topics.flatMap((t) => t.facts);
  const steps = guide.steps.map((step): StepProgress => {
    const facts = all.filter((f) => step.facts.includes(f.key));
    const missing = facts.filter((f) => f.state === 'missing');
    const status: StepStatus = !holds(step.when, all) || facts.length === 0 ? 'skipped' : missing.length > 0 ? 'todo' : facts.some((f) => f.state === 'assumed') ? 'assumed' : 'done';
    return { step, status, facts, missing };
  });
  const counted = steps.filter((s) => s.status !== 'skipped');
  const todo = steps.filter((s) => s.status === 'todo');
  return {
    guide,
    steps,
    current: todo[0] ?? null,
    next: todo[1] ?? null,
    counted: counted.length,
    finished: counted.filter((s) => s.status !== 'todo').length,
  };
}

/** The guide's slice of the system prompt: where the household is, what to ask next, and in whose words. */
export function guideBlock(p: GuideProgress): string {
  const done = p.steps.filter((s) => s.status === 'done' || s.status === 'assumed').map((s) => s.step.title);
  const head = `Intake guide "${p.guide.title}": ${p.finished} of ${p.counted} steps have what they need${done.length > 0 ? ` (${done.join('; ')})` : ''}.`;
  if (!p.current) {
    return `${head} Every step has what it needs, so take your question from the open questions list below.`;
  }
  const c = p.current;
  const n = p.steps.filter((s) => s.status !== 'skipped').indexOf(c) + 1;
  return [
    head,
    `Current step ${n}, "${c.step.title}": ${c.step.goal}`,
    `Still missing: ${c.missing.map((f) => f.label).join('; ')}. Already in the plan for this step: ${c.facts.filter((f) => f.state !== 'missing').map((f) => f.label).join('; ') || 'nothing yet'}. Never ask for what is already in the plan.`,
    // one fact per turn, in that fact's own words, never the step's bundled sentence (issue 66)
    `Ask only about this, in one short question: ${c.missing[0]!.label}. The other missing facts wait for later turns.`,
    // a deployment's reworded step still reaches the model, as wording to borrow from, not a script to read out
    `The step's own question, for its wording only; ask just the part about that fact: "${c.step.ask}"`,
    `An answer might look like: "${c.missing[0]!.ask ?? c.step.example}"`,
    ...(c.step.facts.includes('income:other') && c.missing.length === 1 && !p.steps.some((s) => s.facts.some((f) => f.key === 'income:other'))
      ? ['Once that is answered, ask once whether the household has any pension, annuity or rental income that is not in the plan yet.']
      : []),
    `If the household does not know or wants to skip it, say what the planner uses in its place and go on to ${p.next ? `"${p.next.step.title}"` : 'the open questions'}; the forms can fill it later.`,
  ].join('\n');
}
