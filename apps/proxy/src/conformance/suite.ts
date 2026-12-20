// Provider conformance suite (spec Decision 29, criterion 23e). Fixed transcripts in the neutral
// shape; each adapter is driven against a hand-authored recording of its provider's response and
// must produce the same neutral result. Wire checks confirm the request carried everything over.
import type { CompletionResponse, Provider, ProviderRequest, Tier, ToolDef } from '../providers/types.js';
import { STATEMENT_TOOL, STATEMENT_TOOL_NAME, statementAnswerSchema, statementRequest } from '../statement-schema.js';

export interface RecordedCall {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface Transcript {
  id: string;
  tier: Tier;
  request: ProviderRequest;
  // Returns failure descriptions; empty means the transcript passed.
  check(res: CompletionResponse, call: RecordedCall, model: string): string[];
}

export interface ConformanceResult {
  provider: string;
  pass: boolean;
  transcripts: Array<{ id: string; pass: boolean; failures: string[] }>;
}

const proposeTool: ToolDef = {
  name: 'plan.propose',
  description: 'Propose fact cards for the household to accept. Writes nothing.',
  inputSchema: {
    type: 'object',
    properties: {
      cards: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            field: { type: 'string' },
            value: {},
            basis: { type: 'string' },
          },
          required: ['field', 'value'],
          additionalProperties: false,
        },
      },
    },
    required: ['cards'],
    additionalProperties: false,
  },
};

const lookupTool: ToolDef = {
  name: 'pack.lookup',
  description: 'Read one value from a location pack.',
  inputSchema: {
    type: 'object',
    properties: {
      packId: { type: 'string' },
      path: { type: 'string' },
    },
    required: ['packId', 'path'],
    additionalProperties: false,
  },
};

const EXTRACTION_SYSTEM = 'You extract facts from what the household says and propose them as cards with plan.propose. Never write the plan.';
const INTERVIEW_SYSTEM = 'You run the healthcare interview. Ask one question at a time, in plain words, today\'s dollars first.';
const EXTRACTION_USER = 'We are 56 and 54, retiring June 2029, we own our home in Fremont with 400k left on the mortgage at 3 percent.';
const INTERVIEW_USER = 'Let us start the healthcare interview.';
const PROPOSAL_USER = 'What would groceries cost us if we moved to San Jose?';
const LOOKUP_ID = 'call_lookup_1';
const LOOKUP_RESULT = '{"value":1.06,"basis":"us/ca/san-jose prices.groceries"}';
// Not a readable PDF: an adapter carries the bytes, it does not open them.
export const CONFORMANCE_PDF = Buffer.from('%PDF-1.7\n% conformance document part\n').toString('base64');
const MAX_TOKENS_USER = 'Explain in detail how the fill-to-bracket helper decides how much to convert each year.';

function wireText(call: RecordedCall): string {
  return JSON.stringify(call.body) + ' ' + call.url;
}

function commonChecks(res: CompletionResponse, call: RecordedCall, model: string, req: ProviderRequest): string[] {
  const failures: string[] = [];
  const wire = wireText(call);
  if (!wire.includes(model)) failures.push(`wire request does not name the model ${model}`);
  if (req.system !== undefined && !wire.includes(JSON.stringify(req.system).slice(1, -1))) failures.push('wire request lost the system prompt');
  for (const tool of req.tools ?? []) if (!wire.includes(`"${tool.name}"`)) failures.push(`wire request lost tool ${tool.name}`);
  for (const m of req.messages) {
    for (const p of m.content) {
      if (p.type === 'text' && !wire.includes(JSON.stringify(p.text).slice(1, -1))) failures.push(`wire request lost text "${p.text.slice(0, 24)}"`);
      if (p.type === 'tool_use' && !wire.includes(p.id)) failures.push(`wire request lost tool_use id ${p.id}`);
      if (p.type === 'tool_result' && !wire.includes(JSON.stringify(p.content).slice(1, -1))) failures.push('wire request lost the tool_result content');
    }
  }
  if (res.message.role !== 'assistant') failures.push('response message role is not assistant');
  if (typeof res.model !== 'string' || res.model === '') failures.push('response model is empty');
  if (!(res.usage.inputTokens > 0)) failures.push('usage.inputTokens is not positive');
  if (!(res.usage.outputTokens > 0)) failures.push('usage.outputTokens is not positive');
  return failures;
}

export const CONFORMANCE_TRANSCRIPTS: Transcript[] = [
  {
    id: 'fact-extraction',
    tier: 'small',
    request: {
      system: EXTRACTION_SYSTEM,
      tools: [proposeTool],
      messages: [{ role: 'user', content: [{ type: 'text', text: EXTRACTION_USER }] }],
    },
    check(res, call, model) {
      const f = commonChecks(res, call, model, this.request);
      if (res.stopReason !== 'tool_use') f.push(`stopReason ${res.stopReason}, expected tool_use`);
      const uses = res.message.content.filter((p) => p.type === 'tool_use');
      if (uses.length !== 1) f.push(`expected exactly one tool_use, got ${uses.length}`);
      const use = uses[0];
      if (use && use.type === 'tool_use') {
        if (use.name !== 'plan.propose') f.push(`tool_use name ${use.name}, expected plan.propose`);
        if (use.id === '') f.push('tool_use id is empty');
        const cards = use.input.cards;
        if (!Array.isArray(cards) || cards.length < 3) f.push('tool_use input.cards should hold at least three cards');
      }
      return f;
    },
  },
  {
    id: 'interview',
    tier: 'strong',
    request: {
      system: INTERVIEW_SYSTEM,
      messages: [{ role: 'user', content: [{ type: 'text', text: INTERVIEW_USER }] }],
    },
    check(res, call, model) {
      const f = commonChecks(res, call, model, this.request);
      if (res.stopReason !== 'end') f.push(`stopReason ${res.stopReason}, expected end`);
      const texts = res.message.content.filter((p) => p.type === 'text');
      if (texts.length < 1) f.push('expected a text part');
      if (!texts.some((t) => t.type === 'text' && t.text.includes('?'))) f.push('interview reply should ask a question');
      if (res.message.content.some((p) => p.type === 'tool_use')) f.push('interview reply should not call a tool');
      return f;
    },
  },
  {
    id: 'card-proposal',
    tier: 'strong',
    request: {
      system: EXTRACTION_SYSTEM,
      tools: [proposeTool, lookupTool],
      messages: [{ role: 'user', content: [{ type: 'text', text: PROPOSAL_USER }] }],
    },
    check(res, call, model) {
      const f = commonChecks(res, call, model, this.request);
      if (res.stopReason !== 'tool_use') f.push(`stopReason ${res.stopReason}, expected tool_use`);
      const use = res.message.content.find((p) => p.type === 'tool_use');
      if (!use || use.type !== 'tool_use') f.push('expected a tool_use part');
      else {
        if (use.name !== 'pack.lookup') f.push(`tool_use name ${use.name}, expected pack.lookup`);
        if (use.input.packId !== 'us/ca/san-jose') f.push('tool_use input.packId should be us/ca/san-jose');
        if (typeof use.input.path !== 'string') f.push('tool_use input.path should be a string');
      }
      return f;
    },
  },
  {
    id: 'card-proposal-followup',
    tier: 'strong',
    request: {
      system: EXTRACTION_SYSTEM,
      tools: [proposeTool, lookupTool],
      messages: [
        { role: 'user', content: [{ type: 'text', text: PROPOSAL_USER }] },
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Let me look up the San Jose grocery index.' },
            { type: 'tool_use', id: LOOKUP_ID, name: 'pack.lookup', input: { packId: 'us/ca/san-jose', path: 'prices.groceries' } },
          ],
        },
        { role: 'user', content: [{ type: 'tool_result', toolUseId: LOOKUP_ID, content: LOOKUP_RESULT }] },
      ],
    },
    check(res, call, model) {
      const f = commonChecks(res, call, model, this.request);
      if (res.stopReason !== 'tool_use') f.push(`stopReason ${res.stopReason}, expected tool_use (a card proposal)`);
      const use = res.message.content.find((p) => p.type === 'tool_use');
      if (!use || use.type !== 'tool_use') f.push('expected a plan.propose tool_use after the lookup result');
      else if (use.name !== 'plan.propose') f.push(`tool_use name ${use.name}, expected plan.propose`);
      if (!res.message.content.some((p) => p.type === 'text')) f.push('expected an explanation text part alongside the card');
      return f;
    },
  },
  {
    id: 'max-tokens',
    tier: 'strong',
    request: {
      maxTokens: 40,
      messages: [{ role: 'user', content: [{ type: 'text', text: MAX_TOKENS_USER }] }],
    },
    check(res, call, model) {
      const f = commonChecks(res, call, model, this.request);
      if (res.stopReason !== 'max_tokens') f.push(`stopReason ${res.stopReason}, expected max_tokens`);
      if (!wireText(call).includes('40')) f.push('wire request lost maxTokens');
      if (!res.message.content.some((p) => p.type === 'text')) f.push('truncated reply should still carry the partial text');
      return f;
    },
  },
  {
    // Decision 93: a PDF as a document part, answered in the statement route's fixed schema.
    id: 'statement-rows',
    tier: 'strong',
    request: statementRequest(CONFORMANCE_PDF),
    check(res, call, model) {
      const f = commonChecks(res, call, model, this.request);
      const wire = wireText(call);
      if (!wire.includes(CONFORMANCE_PDF)) f.push('wire request lost the document');
      if (!wire.includes('application/pdf')) f.push('wire request does not give the document its media type');
      if (!wire.includes(JSON.stringify(STATEMENT_TOOL.inputSchema))) f.push('wire request changed the answer schema');
      if (res.stopReason !== 'tool_use') f.push(`stopReason ${res.stopReason}, expected tool_use`);
      const uses = res.message.content.filter((p) => p.type === 'tool_use');
      const use = uses[0];
      if (uses.length !== 1 || !use || use.type !== 'tool_use') f.push(`expected exactly one tool_use, got ${uses.length}`);
      else {
        if (use.name !== STATEMENT_TOOL_NAME) f.push(`tool_use name ${use.name}, expected ${STATEMENT_TOOL_NAME}`);
        const answer = statementAnswerSchema.safeParse(use.input);
        if (!answer.success) f.push(`tool_use input is outside the statement schema at ${answer.error.issues[0]?.path.join('.') ?? '?'}`);
        else if (answer.data.rows.length < 2) f.push('the recorded answer should hold at least two rows');
      }
      return f;
    },
  },
];

export interface FixtureSource {
  // Returns the recorded provider response body for a transcript, or throws naming what is missing.
  load(provider: string, transcriptId: string): unknown;
  // The parts of the wire request a fixture pins for a transcript, when it pins any.
  loadRequest?(provider: string, transcriptId: string): unknown;
}

// Where `actual` departs from `expected`: every field the fixture names must be there with that value (arrays whole,
// in order); fields it does not name are free.
export function wireMismatch(expected: unknown, actual: unknown, at = 'body'): string | undefined {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return `${at}: expected an array of ${expected.length}`;
    for (let i = 0; i < expected.length; i++) {
      const m = wireMismatch(expected[i], actual[i], `${at}[${i}]`);
      if (m !== undefined) return m;
    }
    return undefined;
  }
  if (typeof expected === 'object' && expected !== null) {
    if (typeof actual !== 'object' || actual === null || Array.isArray(actual)) return `${at}: expected an object`;
    for (const [k, v] of Object.entries(expected)) {
      const m = wireMismatch(v, (actual as Record<string, unknown>)[k], `${at}.${k}`);
      if (m !== undefined) return m;
    }
    return undefined;
  }
  return expected === actual ? undefined : `${at}: expected ${JSON.stringify(expected)}`;
}

function recordingFetch(response: unknown, record: (call: RecordedCall) => void): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers: Record<string, string> = {};
    const h = init?.headers;
    if (h instanceof Headers) h.forEach((v, k) => (headers[k.toLowerCase()] = v));
    else if (Array.isArray(h)) for (const [k, v] of h) headers[k.toLowerCase()] = v;
    else if (h) for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v;
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : null;
    record({ url, headers, body });
    return new Response(JSON.stringify(response), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

export async function runConformance(provider: Provider, fixtures: FixtureSource, models: { small: string; strong: string }): Promise<ConformanceResult> {
  const results: ConformanceResult['transcripts'] = [];
  for (const t of CONFORMANCE_TRANSCRIPTS) {
    const model = models[t.tier];
    const failures: string[] = [];
    try {
      const recorded = fixtures.load(provider.name, t.id);
      let call: RecordedCall | undefined;
      const res = await provider.complete(t.request, {
        apiKey: 'conformance-key',
        model,
        fetch: recordingFetch(recorded, (c) => (call = c)),
      });
      if (!call) failures.push('adapter never called fetch');
      else {
        if (!JSON.stringify(call.headers).includes('conformance-key')) failures.push('adapter did not send the api key in a header');
        failures.push(...t.check(res, call, model));
        const pinned = fixtures.loadRequest?.(provider.name, t.id);
        const mismatch = pinned === undefined ? undefined : wireMismatch(pinned, call.body);
        if (mismatch !== undefined) failures.push(`wire request differs from the fixture at ${mismatch}`);
      }
    } catch (err) {
      failures.push(`adapter threw: ${err instanceof Error ? err.message : String(err)}`);
    }
    results.push({ id: t.id, pass: failures.length === 0, failures });
  }
  return { provider: provider.name, pass: results.every((r) => r.pass), transcripts: results };
}
