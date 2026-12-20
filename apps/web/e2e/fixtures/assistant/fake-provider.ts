// A scripted stand-in for POST /api/assistant, shared by the vitest suite (through an injected fetch) and the
// Playwright suite (through page.route). Steps are consumed in order; a step is a recorded response or a function
// of the request, so a reply can quote the open question or the conversion window the page actually sent.

import { RECORDINGS as RAW } from './recordings.js';

export interface FakeRequest {
  tier: 'small' | 'strong';
  system?: string;
  messages: { role: string; content: { type: string; text?: string; name?: string; toolUseId?: string; content?: string }[]; opaque?: string }[];
  tools?: { name: string }[];
  maxTokens?: number;
}

export interface FakeResponseBody {
  message: { role: 'assistant'; content: unknown[]; opaque?: string };
  stopReason: 'end' | 'tool_use' | 'max_tokens';
  usage: { inputTokens: number; outputTokens: number };
  model: string;
}

export type Step = FakeResponseBody | ((req: FakeRequest) => FakeResponseBody) | { status: number; body: Record<string, unknown> };

export const RECORDINGS = RAW as unknown as Record<string, Record<string, FakeResponseBody>>;

export function recorded(group: string, name: string): FakeResponseBody {
  const r = RECORDINGS[group]?.[name];
  if (!r) throw new Error(`no recording ${group}.${name}`);
  return JSON.parse(JSON.stringify(r)) as FakeResponseBody;
}

/** The first open question the page put in the system prompt: "- [path] text". */
export function firstOpenQuestion(system: string | undefined): { input: string; text: string } | null {
  const m = /^- \[([^\]]+)\] (.+)$/m.exec(system ?? '');
  return m ? { input: m[1]!, text: m[2]! } : null;
}

/** The conversion window line the page put in the system prompt. */
export function conversionWindowLine(system: string | undefined): string | null {
  const m = /^Conversion window \(from the engine, for this plan\): ([^.]+)\./m.exec(system ?? '');
  return m ? m[1]! : null;
}

function text(t: string, model = 'strong-fixture'): FakeResponseBody {
  return { message: { role: 'assistant', content: [{ type: 'text', text: t }] }, stopReason: 'end', usage: { inputTokens: 1000, outputTokens: 40 }, model };
}

/** Criterion 17: one question, the top open one, in the page's own default-phrased words. */
export function askNext(req: FakeRequest): FakeResponseBody {
  const q = firstOpenQuestion(req.system);
  if (!q) return text('Those are in the plan now. Every sensitive input is confirmed, so I have no question; tell me more whenever you like.');
  return text(`Those are in the plan now. ${q.text}`);
}

/** Criterion 31: the reply raises the window the page passed, then asks the one question. */
export function raiseWindowThenAsk(req: FakeRequest): FakeResponseBody {
  const w = conversionWindowLine(req.system);
  const q = firstOpenQuestion(req.system);
  if (!w) return text('The move is in the plan. The engine found no conversion window for this plan.');
  const base = `The move is in the plan. One thing it opens: a conversion window, ${w}. Converting tax-deferred money in those years is taxed at that residence's state rate, and the fill-to-bracket helper can draft a schedule if you want to see one.`;
  return text(q ? `${base} ${q.text}` : base);
}

export function budgetError(resetsAt = '2026-11-03T00:00:00.000Z'): Step {
  return { status: 429, body: { error: 'budget', resetsAt } };
}

export const notConfigured: Step = { status: 503, body: { error: 'not-configured' } };
export const providerDown: Step = { status: 502, body: { error: 'provider', providerStatus: 500 } };

export interface Played {
  status: number;
  body: unknown;
}

/** Runs one step against a parsed request body. */
export function play(step: Step, req: FakeRequest): Played {
  if (typeof step === 'function') return { status: 200, body: step(req) };
  if ('status' in step && 'body' in step && !('message' in step)) return { status: step.status, body: step.body };
  return { status: 200, body: step };
}

/** Scripts by criterion, so the vitest suite and the Playwright suite replay the same transcript. */
export const SCRIPTS = {
  /** Criterion 16 then 17: five cards, a closing line, then the ask-next turn after Accept. */
  cardsThenAskNext: (): Step[] => [recorded('cards', 'extraction'), recorded('cards', 'extractionDone'), askNext],
  /** Criterion 31: a relocation card, then the ask-next turn that must raise the window. */
  relocationThenWindow: (): Step[] => [recorded('relocation', 'extraction'), recorded('relocation', 'extractionDone'), raiseWindowThenAsk],
  /** Criterion 18 and 33: a decision card. */
  decision: (): Step[] => [recorded('decision', 'extraction'), recorded('decision', 'extractionDone')],
  /** Criterion 23c: the first call is refused with a budget error. */
  exhausted: (resetsAt?: string): Step[] => [budgetError(resetsAt)],
};
