// The browser side of POST /api/assistant: the install id, the headers, the error mapping. Bodies are never logged.
// fetch is injected so tests replay recorded responses.

import { z } from 'zod';
import type { AssistantConfig, CompletionRequest, CompletionResponse, Part, WireMessage } from './types.js';

export const INSTALL_ID_KEY = 'planner.installId';
const INSTALL_ID_LENGTH = 32;
const URL_SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** A random 32-character url-safe id, made once per browser and kept in localStorage. It holds no household data. */
export function installId(storage: KeyValueStorage | null, random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const existing = storage?.getItem(INSTALL_ID_KEY);
  if (existing && /^[A-Za-z0-9_-]{16,64}$/.test(existing)) return existing;
  const bytes = random(INSTALL_ID_LENGTH);
  let id = '';
  for (const b of bytes) id += URL_SAFE[b % URL_SAFE.length];
  storage?.setItem(INSTALL_ID_KEY, id);
  return id;
}

export class BudgetExhaustedError extends Error {
  constructor(readonly resetsAt: string) {
    super(`the assistant allowance is spent; it resets at ${resetsAt}`);
    this.name = 'BudgetExhaustedError';
  }
}

/** Why the assistant cannot answer until a person acts: retrying the same request will fail the same way. */
export type UnavailableReason = 'not-configured' | 'deployment-ceiling' | 'provider-limit' | 'provider-key';

const UNAVAILABLE_TEXT: Record<UnavailableReason, string> = {
  'not-configured': 'the assistant is not configured on this server',
  'deployment-ceiling': 'the deployment has reached its assistant ceiling',
  'provider-limit': 'the model provider account has reached its usage limit',
  'provider-key': 'the model provider refused the key',
};

export class AssistantUnavailableError extends Error {
  constructor(
    readonly reason: UnavailableReason,
    /** provider-limit only: when the provider said access returns, as an ISO time. */
    readonly until?: string,
    /** provider-limit and provider-key: whether it was the household's own key rather than the deployment's. */
    readonly ownKey?: boolean,
  ) {
    super(UNAVAILABLE_TEXT[reason]);
    this.name = 'AssistantUnavailableError';
  }
}

function unavailableFrom(code: string, json: Record<string, unknown> | null): AssistantUnavailableError {
  if (code === 'deployment-ceiling') return new AssistantUnavailableError('deployment-ceiling');
  if (code === 'provider-limit' || code === 'provider-key') {
    const ownKey = json?.ownKey === true;
    const raw = json?.until;
    const until = code === 'provider-limit' && typeof raw === 'string' && !Number.isNaN(Date.parse(raw)) ? raw : undefined;
    return new AssistantUnavailableError(code, until, ownKey);
  }
  return new AssistantUnavailableError('not-configured');
}

/** A provider-side or network failure: the same request may succeed when retried. */
export class RetryableAssistantError extends Error {
  constructor(
    readonly status: number | null,
    message: string,
  ) {
    super(message);
    this.name = 'RetryableAssistantError';
  }
}

/** The request itself was refused (400, 403, 413): retrying the same body will not help. */
export class AssistantRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`the assistant request was refused (${status} ${code})`);
    this.name = 'AssistantRequestError';
  }
}

const partSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }).strict(),
  z.object({ type: z.literal('tool_use'), id: z.string().min(1), name: z.string().min(1), input: z.record(z.string(), z.unknown()) }).strict(),
  z.object({ type: z.literal('tool_result'), toolUseId: z.string().min(1), content: z.string(), isError: z.boolean().optional() }).strict(),
]);

function toPart(p: z.infer<typeof partSchema>): Part {
  if (p.type === 'tool_result') return p.isError === undefined ? { type: 'tool_result', toolUseId: p.toolUseId, content: p.content } : { type: 'tool_result', toolUseId: p.toolUseId, content: p.content, isError: p.isError };
  return p;
}

const responseSchema = z
  .object({
    message: z.object({ role: z.enum(['user', 'assistant']), content: z.array(partSchema), opaque: z.string().optional() }).strict(),
    stopReason: z.enum(['end', 'tool_use', 'max_tokens']),
    usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }).passthrough(),
    model: z.string(),
  })
  .passthrough();

const configSchema = z
  .object({
    provider: z.string(),
    assistantAvailable: z.boolean(),
    allowances: z.object({ daily: z.number(), monthly: z.number() }).passthrough(),
    providersPassing: z.array(z.string()),
    models: z.object({ small: z.string(), strong: z.string() }).passthrough().optional(),
    providerModels: z.record(z.object({ small: z.string(), strong: z.string() }).passthrough()).optional(),
  })
  .passthrough();

export interface OwnKey {
  key: string;
  provider: string;
}

export interface AssistantClientOptions {
  fetch: typeof fetch;
  installId: string;
  /** The household's own key from the vault, when they set one. Read per call so a settings change applies at once. */
  ownKey: () => OwnKey | null;
  baseUrl?: string;
}

export class AssistantClient {
  private turnId: string | null = null;
  constructor(private readonly o: AssistantClientOptions) {}

  /** Starts a household message: every completion until the next beginTurn carries the same turn id, so the proxy meters the message once. */
  beginTurn(): string {
    this.turnId = randomUrlSafe(24);
    return this.turnId;
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    const headers: Record<string, string> = { 'content-type': 'application/json', 'x-install-id': this.o.installId };
    if (this.turnId) headers['x-turn-id'] = this.turnId;
    const own = this.o.ownKey();
    if (own) {
      headers['x-provider-key'] = own.key;
      headers['x-provider'] = own.provider;
    }
    const body: CompletionRequest = { tier: request.tier, messages: wireMessages(request.messages) };
    if (request.tools) body.tools = request.tools;
    if (request.system !== undefined) body.system = request.system;
    if (request.maxTokens !== undefined) body.maxTokens = request.maxTokens;
    let res: Response;
    try {
      res = await this.o.fetch(`${this.o.baseUrl ?? ''}/api/assistant`, { method: 'POST', headers, body: JSON.stringify(body) });
    } catch (error) {
      throw new RetryableAssistantError(null, `the assistant could not be reached: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (res.ok) {
      const parsed = responseSchema.safeParse(await res.json());
      if (!parsed.success) throw new RetryableAssistantError(res.status, `the assistant reply did not match the contract: ${parsed.error.issues[0]?.path.join('.') ?? ''} ${parsed.error.issues[0]?.message ?? ''}`.trim());
      const { message, stopReason, usage, model } = parsed.data;
      const content = message.content.map(toPart);
      const out: CompletionResponse = { message: message.opaque === undefined ? { role: message.role, content } : { role: message.role, content, opaque: message.opaque }, stopReason, usage: { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }, model };
      return out;
    }
    const json = await readJson(res);
    const code = typeof json?.error === 'string' ? json.error : 'unknown';
    if (res.status === 429) throw new BudgetExhaustedError(typeof json?.resetsAt === 'string' ? json.resetsAt : 'the next UTC day');
    if (res.status === 503) throw unavailableFrom(code, json);
    if (res.status === 502 || res.status >= 500) throw new RetryableAssistantError(res.status, `the model provider failed (${code}); try again`);
    throw new AssistantRequestError(res.status, code);
  }
}

async function readJson(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const v: unknown = await res.json();
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Only the wire fields: role, content and the echoed opaque state. */
/** The messages as the proxy accepts them. A reply can come back with no content (a model sometimes ends a turn
 *  with nothing after tool calls); stored as is, it made every later request in that conversation a 400, since the
 *  proxy refuses a message with no parts. Empty text parts and empty messages are dropped here, and two messages
 *  left side by side with the same role are joined, so a saved conversation with such a message works again. */
export function wireMessages(messages: WireMessage[]): WireMessage[] {
  const out: WireMessage[] = [];
  for (const m of messages) {
    const content = m.content.filter((p) => p.type !== 'text' || p.text.trim() !== '');
    if (content.length === 0) continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) {
      last.content = [...last.content, ...content];
      delete last.opaque; // a provider's opaque state belongs to one message, never to a joined one
      continue;
    }
    out.push(stripForWire({ ...m, content }));
  }
  return out;
}

export function stripForWire(m: WireMessage): WireMessage {
  return m.opaque === undefined ? { role: m.role, content: m.content } : { role: m.role, content: m.content, opaque: m.opaque };
}

export async function fetchAssistantConfig(fetchImpl: typeof fetch, baseUrl = ''): Promise<AssistantConfig | null> {
  try {
    const res = await fetchImpl(`${baseUrl}/api/config`);
    if (!res.ok) return null;
    const parsed = configSchema.safeParse(await res.json());
    if (!parsed.success) return null;
    const c = parsed.data;
    return { provider: c.provider, assistantAvailable: c.assistantAvailable, allowances: { daily: c.allowances.daily, monthly: c.allowances.monthly }, providersPassing: c.providersPassing, ...(c.models ? { models: { small: c.models.small, strong: c.models.strong } } : {}), ...(c.providerModels ? { providerModels: Object.fromEntries(Object.entries(c.providerModels).map(([k, v]) => [k, { small: v.small, strong: v.strong }])) } : {}) };
  } catch {
    return null; // static deployment with no proxy
  }
}

// Local count of metered calls today, so the allowance line can be shown without a server round trip. The proxy's
// counter is the truth; this is the page's best estimate, corrected by a 429.
const CALLS_KEY = 'planner.assistantCalls';

export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function callsToday(storage: KeyValueStorage | null, now: Date): number {
  const raw = storage?.getItem(CALLS_KEY);
  if (!raw) return 0;
  const m = /^(\d{4}-\d{2}-\d{2}):(\d+)$/.exec(raw);
  if (!m || m[1] !== utcDay(now)) return 0;
  return Number(m[2]);
}

export function recordCall(storage: KeyValueStorage | null, now: Date): number {
  const next = callsToday(storage, now) + 1;
  storage?.setItem(CALLS_KEY, `${utcDay(now)}:${next}`);
  return next;
}

/** The quiet footer text: "37 of 40 calls left today". The reset time goes in the title (allowanceTitle). */
export function allowanceLine(daily: number | null, used: number, own: boolean): string {
  if (own) return 'Your own key: calls are not metered';
  if (daily === null) return 'Allowance unknown: no proxy configuration was found';
  const left = Math.max(0, daily - used);
  return `${left} of ${daily} calls left today`;
}

/** "Resets at 2026-11-03 00:00 UTC", or the midnight default when the proxy has not named a time. */
export function allowanceTitle(resetsAt: string | null): string {
  return resetsAt ? `Resets at ${formatReset(resetsAt)}` : 'Resets at midnight UTC';
}

export function formatReset(resetsAt: string): string {
  const t = Date.parse(resetsAt);
  if (Number.isNaN(t)) return resetsAt;
  const d = new Date(t);
  return `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function randomUrlSafe(length: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}
