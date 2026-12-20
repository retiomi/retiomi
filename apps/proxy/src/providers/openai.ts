// OpenAI Responses API adapter (raw HTTP, no SDK). Reasoning items are round-tripped
// through Message.opaque so the client can echo them back with tool results.
import {
  DEFAULT_MAX_TOKENS,
  ProviderError,
  type CompletionResponse,
  type ContentPart,
  type Message,
  type Provider,
  type ProviderMessage,
  type ProviderRequest,
  type StopReason,
} from './types.js';
import { readJson } from './http.js';

export const OPENAI_URL = 'https://api.openai.com/v1/responses';

interface WireResponse {
  status?: unknown;
  incomplete_details?: { reason?: unknown };
  error?: unknown;
  output?: unknown;
  usage?: { input_tokens?: unknown; output_tokens?: unknown };
  model?: unknown;
}

function parseOpaque(opaque: string | undefined): unknown[] {
  if (opaque === undefined) return [];
  try {
    const parsed: unknown = JSON.parse(opaque);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    throw new ProviderError('openai: message.opaque is not the JSON this adapter produced');
  }
}

function toInputItems(m: ProviderMessage): unknown[] {
  const items: unknown[] = [];
  if (m.role === 'user') {
    const content: unknown[] = [];
    for (const p of m.content) {
      if (p.type === 'tool_result') items.push({ type: 'function_call_output', call_id: p.toolUseId, output: p.content });
      else if (p.type === 'text') content.push({ type: 'input_text', text: p.text });
      // A file travels inline as a data URL; the API wants a filename with it and nothing reads the name.
      else if (p.type === 'document') content.push({ type: 'input_file', filename: 'document.pdf', file_data: `data:${p.mediaType};base64,${p.data}` });
    }
    if (content.length > 0) items.push({ role: 'user', content });
    return items;
  }
  // Assistant turn: reasoning items first (the API requires them before the calls they led to).
  items.push(...parseOpaque(m.opaque));
  const texts = m.content.filter((p): p is Extract<ContentPart, { type: 'text' }> => p.type === 'text');
  if (texts.length > 0) {
    items.push({ role: 'assistant', content: texts.map((t) => ({ type: 'output_text', text: t.text })) });
  }
  for (const p of m.content) {
    if (p.type === 'tool_use') {
      items.push({ type: 'function_call', call_id: p.id, name: p.name, arguments: JSON.stringify(p.input) });
    }
  }
  return items;
}

export function toOpenAiRequest(req: ProviderRequest, model: string): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model,
    max_output_tokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
    store: false,
    include: ['reasoning.encrypted_content'],
    input: req.messages.flatMap(toInputItems),
  };
  if (req.system !== undefined) body.instructions = req.system;
  if (req.tools && req.tools.length > 0) {
    body.tools = req.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.inputSchema }));
  }
  if (req.toolChoice !== undefined) body.tool_choice = { type: 'function', name: req.toolChoice };
  return body;
}

export function fromOpenAiResponse(raw: unknown, model: string): CompletionResponse {
  const r = raw as WireResponse;
  if (r.status === 'failed' || (r.error !== undefined && r.error !== null)) {
    throw new ProviderError('openai: response status failed');
  }
  if (!Array.isArray(r.output)) throw new ProviderError('openai: response has no output array');
  const parts: ContentPart[] = [];
  const reasoning: unknown[] = [];
  for (const item of r.output as Array<Record<string, unknown>>) {
    if (item.type === 'message' && Array.isArray(item.content)) {
      for (const c of item.content as Array<Record<string, unknown>>) {
        if (c.type === 'output_text' && typeof c.text === 'string') parts.push({ type: 'text', text: c.text });
        else if (c.type === 'refusal' && typeof c.refusal === 'string') parts.push({ type: 'text', text: c.refusal });
      }
    } else if (item.type === 'function_call') {
      if (typeof item.call_id !== 'string' || typeof item.name !== 'string' || typeof item.arguments !== 'string') {
        throw new ProviderError('openai: function_call item is missing call_id, name or arguments');
      }
      let input: unknown;
      try {
        input = JSON.parse(item.arguments);
      } catch {
        throw new ProviderError('openai: function_call arguments are not valid JSON');
      }
      if (typeof input !== 'object' || input === null || Array.isArray(input)) {
        throw new ProviderError('openai: function_call arguments are not an object');
      }
      parts.push({ type: 'tool_use', id: item.call_id, name: item.name, input: input as Record<string, unknown> });
    } else if (item.type === 'reasoning') {
      reasoning.push(item);
    }
  }
  let stopReason: StopReason;
  if (r.status === 'incomplete') {
    const reason = r.incomplete_details?.reason;
    if (reason !== 'max_output_tokens' && reason !== 'content_filter') {
      throw new ProviderError(`openai: unknown incomplete reason ${String(reason)}`);
    }
    stopReason = reason === 'max_output_tokens' ? 'max_tokens' : 'end';
  } else if (r.status === 'completed') {
    stopReason = parts.some((p) => p.type === 'tool_use') ? 'tool_use' : 'end';
  } else {
    throw new ProviderError(`openai: unknown response status ${String(r.status)}`);
  }
  const message: Message = { role: 'assistant', content: parts };
  if (reasoning.length > 0) message.opaque = JSON.stringify(reasoning);
  const usage = r.usage ?? {};
  return {
    message,
    stopReason,
    usage: {
      inputTokens: typeof usage.input_tokens === 'number' ? usage.input_tokens : 0,
      outputTokens: typeof usage.output_tokens === 'number' ? usage.output_tokens : 0,
    },
    model: typeof r.model === 'string' ? r.model : model,
  };
}

export const openaiProvider: Provider = {
  name: 'openai',
  async complete(req, opts) {
    const body = toOpenAiRequest(req, opts.model);
    const raw = await readJson('openai', opts.fetch, OPENAI_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.apiKey}` },
      body: JSON.stringify(body),
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
    return fromOpenAiResponse(raw, opts.model);
  },
};
