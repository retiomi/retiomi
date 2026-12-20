// An adviser guide (issue 3): an overlay a deployment supplies on top of the shipped intake guide, so an adviser can
// reword, reorder, hide or add intake steps without a code change. An overlay changes what is asked and in what words,
// and nothing else: a reword cannot touch a step's facts (facts tie a step to coverage, which is how progress is read),
// an added step may only name facts coverage has, and the result must pass the same validation as the shipped guide.
// Nothing in an overlay reaches the assistant's rules: its text reaches the model only through guideBlock, exactly as
// the shipped guide's text does today, and the live no-advice check still runs on every reply.

import { findAdvice } from '@planner/advice';
import { DEFAULT_GUIDE, guideProblems, type GuideStep, type IntakeGuide } from './guide.js';

export const OVERLAY_SCHEMA = 'intake-guide-overlay/1';

/** Changes any of a step's words. Facts are not words, so they are refused here. */
export interface OverlayReword {
  op: 'reword';
  id: string;
  title?: string;
  goal?: string;
  haveReady?: string[];
  ask?: string;
  example?: string;
}

export interface OverlayHide {
  op: 'hide';
  id: string;
}

/** A complete step, placed after `after` or at the end. */
export interface OverlayAdd extends GuideStep {
  op: 'add';
  after?: string;
}

export type OverlayStep = OverlayReword | OverlayHide | OverlayAdd;

export interface GuideOverlay {
  schema: typeof OVERLAY_SCHEMA;
  id: string;
  title?: string;
  steps: OverlayStep[];
  /** Every step id of the result, once each, in the order to show them. */
  order?: string[];
}

const OVERLAY_KEYS = new Set(['schema', 'id', 'title', 'steps', 'order']);
const REWORD_FIELDS = ['title', 'goal', 'haveReady', 'ask', 'example'] as const;
const REWORD_KEYS = new Set<string>(['op', 'id', ...REWORD_FIELDS]);
const HIDE_KEYS = new Set(['op', 'id']);
const ADD_KEYS = new Set(['op', 'id', 'after', 'title', 'goal', 'haveReady', 'facts', 'ask', 'example', 'when']);
const ID = /^[a-z][a-z0-9-]*$/;

function text(v: unknown): v is string {
  return typeof v === 'string' && v.trim() !== '';
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Wording that reads as advice is refused: the model would repeat it as its own (Decision 44). */
function adviceProblems(at: string, step: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const k of REWORD_FIELDS) {
    const v = step[k];
    const texts = typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    for (const t of texts) for (const h of findAdvice(t)) out.push(`${at}: ${k} reads as advice (${h.rule}: "${h.match}")`);
  }
  return out;
}

/** The step's words checked the way guideProblems checks them, with messages re-addressed to this overlay step. */
function stepWordProblems(at: string, step: Record<string, unknown>, keys: readonly string[]): string[] {
  const out: string[] = [];
  for (const k of keys) {
    if (!(k in step)) continue;
    if (k === 'haveReady') {
      const list = step[k];
      if (!Array.isArray(list) || list.length === 0 || !list.every(text)) out.push(`${at}: haveReady must be a non-empty list of text`);
    } else if (!text(step[k])) out.push(`${at}: ${k} is empty`);
  }
  return out;
}

/** Every problem with an overlay against `base`, in words; empty when it is valid. Unknown keys are refused. */
export function overlayProblems(raw: unknown, base: IntakeGuide = DEFAULT_GUIDE): string[] {
  const out: string[] = [];
  if (!isRecord(raw)) return ['the overlay is not an object'];
  for (const k of Object.keys(raw)) if (!OVERLAY_KEYS.has(k)) out.push(`unknown key "${k}"`);
  if (raw['schema'] !== OVERLAY_SCHEMA) out.push(`schema must be "${OVERLAY_SCHEMA}"`);
  if (!text(raw['id']) || !ID.test(raw['id'])) out.push('id must be lower-case words joined by dashes');
  if (raw['title'] !== undefined && !text(raw['title'])) out.push('title is empty');
  if (!Array.isArray(raw['steps'])) return [...out, 'steps must be a list'];

  const baseIds = new Set(base.steps.map((s) => s.id));
  const hidden = new Set<string>();
  const added: { id: string; after: string | undefined; at: string }[] = [];
  const touched = new Set<string>();
  raw['steps'].forEach((s: unknown, i: number) => {
    const at = `steps[${i}]`;
    if (!isRecord(s)) return void out.push(`${at} is not an object`);
    const op = s['op'];
    if (op !== 'reword' && op !== 'hide' && op !== 'add') return void out.push(`${at}: op must be reword, hide or add`);
    // null once the id is malformed; the id checks below then stay quiet rather than repeat themselves.
    const id = text(s['id']) && ID.test(s['id']) ? s['id'] : null;
    if (id === null) out.push(`${at}: id must be lower-case words joined by dashes`);
    else if (touched.has(id)) out.push(`${at}: step "${id}" is named twice in the overlay`);
    else touched.add(id);
    if (op === 'reword') {
      if ('facts' in s) out.push(`${at}: facts cannot be changed by reword; they tie the step to coverage. Hide the step and add a new one instead`);
      for (const k of Object.keys(s)) if (!REWORD_KEYS.has(k) && k !== 'facts') out.push(`${at}: unknown key "${k}"`);
      if (id !== null && !baseIds.has(id)) out.push(`${at}: no step "${id}" in the guide to reword`);
      if (!REWORD_FIELDS.some((k) => k in s)) out.push(`${at}: reword changes nothing; give at least one of ${REWORD_FIELDS.join(', ')}`);
      out.push(...stepWordProblems(at, s, REWORD_FIELDS), ...adviceProblems(at, s));
    } else if (op === 'hide') {
      for (const k of Object.keys(s)) if (!HIDE_KEYS.has(k)) out.push(`${at}: unknown key "${k}"`);
      if (id !== null) {
        if (!baseIds.has(id)) out.push(`${at}: no step "${id}" in the guide to hide`);
        else hidden.add(id);
      }
    } else {
      for (const k of Object.keys(s)) if (!ADD_KEYS.has(k)) out.push(`${at}: unknown key "${k}"`);
      if (id !== null && baseIds.has(id)) out.push(`${at}: a step "${id}" already exists in the guide; reword it or pick a new id`);
      if (s['after'] !== undefined && !text(s['after'])) out.push(`${at}: after must name a step`);
      // The same checks the shipped guide gets, run on a one-step guide and re-addressed to this overlay step.
      const { op: _op, after: _after, ...step } = s;
      const probe = { schema: 'intake-guide/1', id: 'probe', title: 'probe', steps: [step] };
      for (const p of guideProblems(probe)) if (!p.includes(': unknown key "')) out.push(p.replace(/^steps\[0\]/, at));
      out.push(...adviceProblems(at, s));
      if (id !== null) added.push({ id, after: text(s['after']) ? s['after'] : undefined, at });
    }
  });

  const resultIds = [...base.steps.map((s) => s.id).filter((id) => !hidden.has(id)), ...added.map((a) => a.id)];
  for (const a of added) if (a.after !== undefined && !resultIds.includes(a.after)) out.push(`${a.at}: after names no step "${a.after}" in the resulting guide`);
  if (resultIds.length === 0) out.push('every step is hidden; the guide would be empty');

  if (raw['order'] !== undefined) {
    const order = raw['order'];
    if (!Array.isArray(order) || !order.every(text)) {
      out.push('order must be a list of step ids');
    } else {
      const seen = new Set<string>();
      for (const id of order) {
        if (seen.has(id)) out.push(`order repeats "${id}"`);
        else if (!resultIds.includes(id)) out.push(`order names no step "${id}" in the resulting guide`);
        seen.add(id);
      }
      for (const id of resultIds) if (!seen.has(id)) out.push(`order is missing "${id}"`);
    }
  }
  return out;
}

export function parseOverlay(raw: unknown, base: IntakeGuide = DEFAULT_GUIDE): GuideOverlay {
  const problems = overlayProblems(raw, base);
  if (problems.length > 0) throw new Error(`adviser guide: ${problems.join('; ')}`);
  return raw as GuideOverlay;
}

/** The guide with the overlay applied: hides and rewords first, then adds in the order given, then the full order.
 *  Pure. Throws naming every problem when the overlay is invalid, and asserts the result passes guideProblems. */
export function applyOverlay(base: IntakeGuide, overlay: unknown): IntakeGuide {
  const o = parseOverlay(overlay, base);
  let steps: GuideStep[] = base.steps.map((s) => ({ ...s }));
  for (const op of o.steps) {
    if (op.op === 'hide') steps = steps.filter((s) => s.id !== op.id);
    else if (op.op === 'reword') {
      steps = steps.map((s) => {
        if (s.id !== op.id) return s;
        const next = { ...s };
        for (const k of REWORD_FIELDS) {
          const v = op[k];
          if (v !== undefined) (next as Record<string, unknown>)[k] = Array.isArray(v) ? [...v] : v;
        }
        return next;
      });
    }
  }
  for (const op of o.steps) {
    if (op.op !== 'add') continue;
    const { op: _op, after, ...step } = op;
    const fresh: GuideStep = { ...step, haveReady: [...step.haveReady], facts: [...step.facts] };
    const at = after === undefined ? steps.length : steps.findIndex((s) => s.id === after) + 1;
    steps.splice(at, 0, fresh);
  }
  if (o.order) {
    const byId = new Map(steps.map((s) => [s.id, s]));
    steps = o.order.map((id) => byId.get(id)!);
  }
  const result: IntakeGuide = { schema: 'intake-guide/1', id: o.id, title: o.title ?? base.title, steps };
  const problems = guideProblems(result);
  if (problems.length > 0) throw new Error(`adviser guide: the result is not a valid guide: ${problems.join('; ')}`);
  return result;
}
