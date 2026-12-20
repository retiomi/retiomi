// Estimator contract (D4, Decision 4): an interview the assistant asks (or a form renders), rules in code over the
// answers plus pack rows, an output with a band and a basis. No model call lives in this package.

import type { Resolver } from '@planner/packs';
import type { EstimateBasis, Plan } from '@planner/engine';

export type QuestionKind = 'single' | 'multi' | 'number' | 'boolean' | 'text';

export interface QuestionOption {
  id: string;
  label: string;
}

export interface Question {
  id: string;
  /** Plain English, phrased so the current default is a valid "yes". No em or en dashes. */
  text: string;
  kind: QuestionKind;
  options?: QuestionOption[];
  unit?: string;
  defaultValue?: string | string[] | number | boolean;
  /** Ask only when another answer equals this value. */
  dependsOn?: { questionId: string; equals: string | number | boolean };
  /** Optional answers are filled from the plan or a default; validate() does not list them as missing. */
  optional?: boolean;
}

export interface Interview {
  id: string;
  title: string;
  questions: Question[];
}

export type AnswerValue = string | string[] | number | boolean;
export type Answers = Record<string, AnswerValue>;

export interface Estimate<T> {
  value: T;
  low?: number;
  expected?: number;
  high?: number;
  confidence: 'low' | 'medium' | 'high';
  basis: EstimateBasis;
  /** Plain-English caveats the card shows beside the number (a fallback taken, a figure left for the user). */
  notes: string[];
}

export interface EstimateContext {
  resolver: Resolver;
  plan?: Plan;
  /** Projection start year; pack tables without a year are read as start-year dollars. */
  startYear: number;
}

export interface Validation {
  ok: boolean;
  missing: string[];
}

export interface Estimator<T> {
  id: string;
  interview: Interview;
  validate(answers: Answers): Validation;
  estimate(answers: Answers, ctx: EstimateContext): Estimate<T>;
}

export class AnswerError extends Error {
  readonly questionId: string;
  constructor(questionId: string, message: string) {
    super(`answer "${questionId}": ${message}`);
    this.name = 'AnswerError';
    this.questionId = questionId;
  }
}

/**
 * Generic validation: every non-optional question whose dependsOn is satisfied must have an answer. An empty list
 * is an answer to a multi question (nothing applies); undefined or an empty string is not.
 */
export function validateAnswers(interview: Interview, answers: Answers): Validation {
  const missing: string[] = [];
  for (const q of interview.questions) {
    if (q.optional) continue;
    if (q.dependsOn && answers[q.dependsOn.questionId] !== q.dependsOn.equals) continue;
    const v = answers[q.id];
    if (v === undefined || v === '') missing.push(q.id);
  }
  return { ok: missing.length === 0, missing };
}

export function optionIds(q: Question): string[] {
  return (q.options ?? []).map((o) => o.id);
}

/** Reads a single-choice answer and checks it against the question's options. */
export function readChoice(interview: Interview, answers: Answers, questionId: string): string {
  const q = interview.questions.find((x) => x.id === questionId);
  if (!q) throw new AnswerError(questionId, 'no such question');
  const v = answers[questionId];
  if (typeof v !== 'string') throw new AnswerError(questionId, `expected one of ${optionIds(q).join(', ')}, got ${JSON.stringify(v)}`);
  if (!optionIds(q).includes(v)) throw new AnswerError(questionId, `"${v}" is not one of ${optionIds(q).join(', ')}`);
  return v;
}

/** Reads a multi-choice answer and checks every entry against the question's options. */
export function readChoices(interview: Interview, answers: Answers, questionId: string): string[] {
  const q = interview.questions.find((x) => x.id === questionId);
  if (!q) throw new AnswerError(questionId, 'no such question');
  const v = answers[questionId];
  const list = Array.isArray(v) ? v : typeof v === 'string' ? [v] : undefined;
  if (!list) throw new AnswerError(questionId, `expected a list from ${optionIds(q).join(', ')}, got ${JSON.stringify(v)}`);
  for (const item of list) {
    if (!optionIds(q).includes(item)) throw new AnswerError(questionId, `"${item}" is not one of ${optionIds(q).join(', ')}`);
  }
  return list;
}

export function readNumber(answers: Answers, questionId: string, opts: { min?: number; integer?: boolean } = {}): number {
  const v = answers[questionId];
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new AnswerError(questionId, `expected a number, got ${JSON.stringify(v)}`);
  if (opts.integer && !Number.isInteger(v)) throw new AnswerError(questionId, `expected a whole number, got ${v}`);
  if (opts.min !== undefined && v < opts.min) throw new AnswerError(questionId, `expected at least ${opts.min}, got ${v}`);
  return v;
}

export function readBoolean(answers: Answers, questionId: string): boolean {
  const v = answers[questionId];
  if (typeof v !== 'boolean') throw new AnswerError(questionId, `expected yes or no, got ${JSON.stringify(v)}`);
  return v;
}

export function readText(answers: Answers, questionId: string): string {
  const v = answers[questionId];
  if (typeof v !== 'string' || v.trim() === '') throw new AnswerError(questionId, `expected text, got ${JSON.stringify(v)}`);
  return v.trim();
}

export function optionalText(answers: Answers, questionId: string): string | undefined {
  const v = answers[questionId];
  if (v === undefined || v === '') return undefined;
  return readText(answers, questionId);
}

/** Flattens answers into the basis shape (lists joined with commas). */
export function answersForBasis(answers: Answers): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(answers)) out[k] = Array.isArray(v) ? v.join(',') : v;
  return out;
}
