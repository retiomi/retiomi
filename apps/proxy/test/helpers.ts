import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { loadConfig, type Config } from '../src/config.js';
import { createServer, type PlannerServer, type ServerDeps } from '../src/server.js';
import type { CompletionRequest } from '../src/providers/types.js';
import type { KeySource } from '../src/key-source.js';

export interface Recorded {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export interface FakeFetch {
  fetch: typeof fetch;
  calls: Recorded[];
}

// A fetch that records what the proxy sends and answers with a fixed body.
export function fakeFetch(response: unknown, status = 200): FakeFetch {
  const calls: Recorded[] = [];
  const impl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers: Record<string, string> = {};
    const h = init?.headers;
    if (h instanceof Headers) h.forEach((v, k) => (headers[k.toLowerCase()] = v));
    else if (Array.isArray(h)) for (const [k, v] of h) headers[k.toLowerCase()] = v;
    else if (h) for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v;
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    calls.push({ url, headers, body });
    const text = typeof response === 'string' ? response : JSON.stringify(response);
    return new Response(text, { status, headers: { 'content-type': 'application/json' } });
  };
  return { fetch: impl, calls };
}

export interface KeyedAnswer {
  status: number;
  body: unknown;
  /** Milliseconds to wait before answering; `'hang'` answers only when the request is aborted. */
  delayMs?: number | 'hang';
}

// A fetch that answers according to the key the proxy sent (the reference provider's x-api-key header), so a test can
// script one answer per key. A key with no script answers `fallback`.
export function keyedFetch(byKey: Record<string, KeyedAnswer>, fallback: KeyedAnswer = { status: 200, body: ANTHROPIC_TEXT_REPLY }): FakeFetch & { signals: Array<AbortSignal | undefined> } {
  const calls: Recorded[] = [];
  const signals: Array<AbortSignal | undefined> = [];
  const impl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers: Record<string, string> = {};
    const h = init?.headers;
    if (h && !(h instanceof Headers) && !Array.isArray(h)) for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v;
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    calls.push({ url, headers, body });
    signals.push(init?.signal ?? undefined);
    const answer = byKey[headers['x-api-key'] ?? ''] ?? fallback;
    const signal = init?.signal;
    if (answer.delayMs !== undefined) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => reject(signal?.reason);
        if (signal?.aborted) return onAbort();
        signal?.addEventListener('abort', onAbort, { once: true });
        if (answer.delayMs !== 'hang') setTimeout(resolve, answer.delayMs);
      });
    }
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
  };
  return { fetch: impl, calls, signals };
}

/** The reference provider's answer for a spent account, with the date it names when `until` is given. */
export function spentAnswer(until?: string): KeyedAnswer {
  const tail = until === undefined ? '' : ` You will regain access on ${until.slice(0, 10)} at ${until.slice(11, 16)} UTC.`;
  return { status: 400, body: { type: 'error', error: { type: 'invalid_request_error', message: `You have reached your specified API usage limits.${tail}` } } };
}

/** The reference provider's answer for a refused key. */
export const REFUSED_ANSWER: KeyedAnswer = { status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } };

export interface RecordingSource extends KeySource {
  asked: Array<{ method: 'hasKey' } | { method: 'keyFor'; provider: string; tried: string[] } | { method: 'failed'; label: string; failure: unknown }>;
}

// A key source over fixed keys, offering the first whose label has not been tried, and recording every call.
export function recordingSource(keys: Array<{ key: string; label: string }>, opts: { hasKey?: boolean } = {}): RecordingSource {
  const asked: RecordingSource['asked'] = [];
  return {
    asked,
    hasKey() {
      asked.push({ method: 'hasKey' });
      return opts.hasKey ?? keys.length > 0;
    },
    keyFor(provider, tried) {
      asked.push({ method: 'keyFor', provider, tried: [...tried] });
      const next = keys.find((k) => !tried.includes(k.label));
      return next === undefined ? undefined : { ...next };
    },
    failed(label, failure) {
      // the whole argument list, so a test sees anything beyond the label and the classification
      asked.push({ method: 'failed', label, failure: structuredClone(failure) });
    },
  };
}

// Obvious fakes: never a real key.
export const FAKE_KEYS = [
  { key: 'fake-pool-key-aaaa-1111', label: 'key-a' },
  { key: 'fake-pool-key-bbbb-2222', label: 'key-b' },
  { key: 'fake-pool-key-cccc-3333', label: 'key-c' },
] as const;

export const ANTHROPIC_TEXT_REPLY = {
  id: 'msg_test',
  type: 'message',
  role: 'assistant',
  model: 'claude-test',
  content: [{ type: 'text', text: 'What year do you plan to stop working?' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 12, output_tokens: 9 },
};

export interface Fixture {
  root: string;
  webDist: string;
  packsDir: string;
  themeDir: string;
  guideDir: string;
}

// A temp tree with a web build, a packs dir, a theme dir and a guide dir, each holding one fixture file.
export function makeFixtureTree(): Fixture {
  const root = mkdtempSync(path.join(tmpdir(), 'planner-proxy-'));
  const webDist = path.join(root, 'web');
  const packsDir = path.join(root, 'packs');
  const themeDir = path.join(root, 'theme');
  const guideDir = path.join(root, 'guide');
  mkdirSync(path.join(webDist, 'assets'), { recursive: true });
  mkdirSync(guideDir);
  mkdirSync(path.join(packsDir, 'us', 'ca'), { recursive: true });
  mkdirSync(themeDir);
  writeFileSync(path.join(webDist, 'index.html'), '<!doctype html><html><body><div id="root"></div></body></html>');
  writeFileSync(path.join(webDist, 'assets', 'app-abc123.js'), 'console.log("app")');
  writeFileSync(path.join(packsDir, 'us', 'pack.json'), JSON.stringify({ id: 'us', parentId: null, name: 'United States' }));
  writeFileSync(path.join(packsDir, 'us', 'ca', 'pack.json'), JSON.stringify({ id: 'us/ca', parentId: 'us' }));
  writeFileSync(path.join(packsDir, 'README.md'), '# packs');
  writeFileSync(path.join(themeDir, 'theme.json'), JSON.stringify({ name: 'fixture', colors: { accent: '#336699' } }));
  writeFileSync(path.join(themeDir, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  writeFileSync(path.join(guideDir, 'overlay.json'), JSON.stringify({ schema: 'intake-guide-overlay/1', id: 'fixture', steps: [] }));
  writeFileSync(path.join(guideDir, 'notes.md'), '# not served');
  return { root, webDist, packsDir, themeDir, guideDir };
}

export const INSTALL_ID = 'install-0123456789abcdef';
export const OTHER_INSTALL_ID = 'other-0123456789abcdef';

export function baseEnv(fx: Fixture, extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    WEB_DIST: fx.webDist,
    PACKS_DIR: fx.packsDir,
    MODEL_PROVIDER_KEY: 'sk-deployer-secret-key-000',
    MODEL_SMALL: 'small-model-id',
    MODEL_STRONG: 'strong-model-id',
    CONFORMANCE_FILE: path.join(fx.root, 'absent-conformance.json'),
    ...extra,
  };
}

export function makeServer(fx: Fixture, env: Record<string, string | undefined> = {}, deps: ServerDeps = {}): PlannerServer & { config: Config } {
  return createServer(loadConfig(baseEnv(fx, env)), { logSink: () => undefined, ...deps });
}

export function assistantBody(overrides: Partial<CompletionRequest & { tier: 'small' | 'strong'; model?: string }> = {}): Record<string, unknown> {
  return {
    tier: 'small',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'We are 56 and 54 and retire in June 2029.' }] }],
    ...overrides,
  };
}

// Statement route (Decision 93). Each page gets its own width (200 + page number) so a test can tell which pages a
// document holds without reading its text.
export async function makePdf(pages: number, text?: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let n = 1; n <= pages; n++) {
    const page = doc.addPage([200 + n, 400]);
    if (text !== undefined) page.drawText(text, { x: 10, y: 380, size: 8 });
  }
  return doc.save();
}

// No dependency here writes an enciphered PDF, so this marks one the way every protected file declares itself: an
// Encrypt entry in the trailer. Its streams are not really enciphered.
export async function makeProtectedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([201, 400]);
  doc.context.trailerInfo.Encrypt = doc.context.register(doc.context.obj({ Filter: 'Standard', V: 1, R: 2, P: -44 }));
  return doc.save({ useObjectStreams: false });
}

export function statementBody(pdf: Uint8Array, range = 0, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    file: { mediaType: 'application/pdf', data: Buffer.from(pdf).toString('base64') },
    range,
    expected: { provider: 'anthropic', model: 'strong-model-id' },
    ...overrides,
  };
}

export const STATEMENT_ANSWER = {
  rows: [
    { date: '2026-03-02', description: 'GROCER 114', amount: 84.1, kind: 'purchase' },
    { date: '2026-03-09', description: 'PAYMENT RECEIVED', amount: 500, kind: 'payment' },
  ],
  account: { lastFour: '7731' },
  period: { from: '2026-03-01', to: '2026-03-31' },
  printedTotals: { purchases: 84.1, payments: 500 },
  complete: true,
};

export function anthropicRowsReply(input: unknown = STATEMENT_ANSWER, stopReason = 'tool_use'): Record<string, unknown> {
  return {
    id: 'msg_rows',
    type: 'message',
    role: 'assistant',
    model: 'claude-test',
    content: [{ type: 'tool_use', id: 'toolu_rows', name: 'statement_rows', input }],
    stop_reason: stopReason,
    usage: { input_tokens: 5120, output_tokens: 640 },
  };
}

// The page widths of the PDF the proxy sent as a document part (reference provider's wire shape).
export async function sentPageWidths(call: Recorded): Promise<number[]> {
  const messages = call.body.messages as Array<{ content: Array<{ type: string; source?: { data: string } }> }>;
  const part = messages[0]?.content.find((p) => p.type === 'document');
  if (!part?.source) throw new Error('no document part in the provider call');
  const doc = await PDFDocument.load(Buffer.from(part.source.data, 'base64'));
  return doc.getPages().map((p) => p.getWidth());
}
