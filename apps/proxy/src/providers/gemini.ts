// Gemini generateContent adapter (raw HTTP, no SDK). Function calls carry no stable id on
// the wire and may carry a thought signature, so the adapter mints ids and round-trips the
// signatures through Message.opaque.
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

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

export function geminiUrl(model: string): string {
  return `${GEMINI_BASE_URL}/${encodeURIComponent(model)}:generateContent`;
}

interface WireResponse {
  candidates?: unknown;
  promptFeedback?: { blockReason?: unknown };
  usageMetadata?: { promptTokenCount?: unknown; candidatesTokenCount?: unknown; thoughtsTokenCount?: unknown };
  modelVersion?: unknown;
}

// opaque = JSON map from tool_use id to the thought signature that came with it.
function parseOpaque(opaque: string | undefined): Record<string, string> {
  if (opaque === undefined) return {};
  try {
    const parsed: unknown = JSON.parse(opaque);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return parsed as Record<string, string>;
  } catch {
    throw new ProviderError('gemini: message.opaque is not the JSON this adapter produced');
  }
}

// Gemini wants the function name on every functionResponse; the neutral shape carries only the
// id, so the name comes from the assistant turn that made the call.
function toolNames(messages: ProviderMessage[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const m of messages) for (const p of m.content) if (p.type === 'tool_use') names.set(p.id, p.name);
  return names;
}

function toContent(m: ProviderMessage, names: Map<string, string>): Record<string, unknown> {
  const signatures = m.role === 'assistant' ? parseOpaque(m.opaque) : {};
  const parts: Record<string, unknown>[] = [];
  for (const p of m.content) {
    if (p.type === 'text') {
      parts.push({ text: p.text });
    } else if (p.type === 'tool_use') {
      const part: Record<string, unknown> = { functionCall: { id: p.id, name: p.name, args: p.input } };
      const sig = signatures[p.id];
      if (sig !== undefined) part.thoughtSignature = sig;
      parts.push(part);
    } else if (p.type === 'document') {
      parts.push({ inlineData: { mimeType: p.mediaType, data: p.data } });
    } else {
      const name = names.get(p.toolUseId);
      if (name === undefined) throw new ProviderError(`gemini: tool_result ${p.toolUseId} has no matching tool_use`);
      const response: Record<string, unknown> = p.isError ? { error: p.content } : { content: p.content };
      parts.push({ functionResponse: { id: p.toolUseId, name, response } });
    }
  }
  return { role: m.role === 'assistant' ? 'model' : 'user', parts };
}

export function toGeminiRequest(req: ProviderRequest): Record<string, unknown> {
  const names = toolNames(req.messages);
  const body: Record<string, unknown> = {
    contents: req.messages.map((m) => toContent(m, names)),
    generationConfig: { maxOutputTokens: req.maxTokens ?? DEFAULT_MAX_TOKENS },
  };
  if (req.system !== undefined) body.systemInstruction = { parts: [{ text: req.system }] };
  if (req.tools && req.tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.inputSchema })),
      },
    ];
  }
  if (req.toolChoice !== undefined) body.toolConfig = { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [req.toolChoice] } };
  return body;
}

function mintId(name: string, index: number): string {
  return `gemini_${name}_${index}`;
}

export function fromGeminiResponse(raw: unknown, model: string): CompletionResponse {
  const r = raw as WireResponse;
  if (!Array.isArray(r.candidates) || r.candidates.length === 0) {
    const reason = r.promptFeedback?.blockReason;
    throw new ProviderError(reason !== undefined ? `gemini: prompt blocked (${String(reason)})` : 'gemini: response has no candidates');
  }
  const candidate = r.candidates[0] as Record<string, unknown>;
  const content = candidate.content as { parts?: unknown } | undefined;
  const wireParts = Array.isArray(content?.parts) ? (content.parts as Array<Record<string, unknown>>) : [];
  const parts: ContentPart[] = [];
  const signatures: Record<string, string> = {};
  let callIndex = 0;
  for (const part of wireParts) {
    if (part.thought === true) continue;
    if (typeof part.text === 'string') {
      parts.push({ type: 'text', text: part.text });
    } else if (typeof part.functionCall === 'object' && part.functionCall !== null) {
      const call = part.functionCall as Record<string, unknown>;
      if (typeof call.name !== 'string') throw new ProviderError('gemini: functionCall has no name');
      const args = call.args ?? {};
      if (typeof args !== 'object' || args === null || Array.isArray(args)) throw new ProviderError('gemini: functionCall args are not an object');
      const id = typeof call.id === 'string' && call.id !== '' ? call.id : mintId(call.name, callIndex);
      callIndex += 1;
      if (typeof part.thoughtSignature === 'string') signatures[id] = part.thoughtSignature;
      parts.push({ type: 'tool_use', id, name: call.name, input: args as Record<string, unknown> });
    }
  }
  let stopReason: StopReason;
  const finish = candidate.finishReason;
  if (finish === 'MAX_TOKENS') stopReason = 'max_tokens';
  else if (finish === 'STOP' || finish === undefined) stopReason = parts.some((p) => p.type === 'tool_use') ? 'tool_use' : 'end';
  else if (typeof finish === 'string') stopReason = 'end';
  else throw new ProviderError('gemini: finishReason is not a string');
  const message: Message = { role: 'assistant', content: parts };
  if (Object.keys(signatures).length > 0) message.opaque = JSON.stringify(signatures);
  const usage = r.usageMetadata ?? {};
  const thoughts = typeof usage.thoughtsTokenCount === 'number' ? usage.thoughtsTokenCount : 0;
  return {
    message,
    stopReason,
    usage: {
      inputTokens: typeof usage.promptTokenCount === 'number' ? usage.promptTokenCount : 0,
      outputTokens: (typeof usage.candidatesTokenCount === 'number' ? usage.candidatesTokenCount : 0) + thoughts,
    },
    model: typeof r.modelVersion === 'string' ? r.modelVersion : model,
  };
}

export const geminiProvider: Provider = {
  name: 'gemini',
  async complete(req, opts) {
    const body = toGeminiRequest(req);
    const raw = await readJson('gemini', opts.fetch, geminiUrl(opts.model), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.apiKey },
      body: JSON.stringify(body),
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
    return fromGeminiResponse(raw, opts.model);
  },
};
