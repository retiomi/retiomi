// Anthropic Messages API adapter (raw HTTP, no SDK). Reference adapter.
import {
  DEFAULT_MAX_TOKENS,
  ProviderError,
  type CompletionResponse,
  type ContentPart,
  type Provider,
  type ProviderContentPart,
  type ProviderMessage,
  type ProviderRequest,
  type StopReason,
} from './types.js';
import { readJson } from './http.js';

export const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
export const ANTHROPIC_VERSION = '2026-10-21';

type WireBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }
  | { type: 'document'; source: { type: 'base64'; media_type: string; data: string } };

interface WireResponse {
  content?: unknown;
  stop_reason?: unknown;
  usage?: { input_tokens?: unknown; output_tokens?: unknown };
  model?: unknown;
}

function toWireBlock(part: ProviderContentPart): WireBlock {
  switch (part.type) {
    case 'text':
      return { type: 'text', text: part.text };
    case 'tool_use':
      return { type: 'tool_use', id: part.id, name: part.name, input: part.input };
    case 'tool_result':
      return part.isError
        ? { type: 'tool_result', tool_use_id: part.toolUseId, content: part.content, is_error: true }
        : { type: 'tool_result', tool_use_id: part.toolUseId, content: part.content };
    case 'document':
      return { type: 'document', source: { type: 'base64', media_type: part.mediaType, data: part.data } };
  }
}

export function toAnthropicRequest(req: ProviderRequest, model: string): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model,
    max_tokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
    messages: req.messages.map((m: ProviderMessage) => ({ role: m.role, content: m.content.map(toWireBlock) })),
  };
  if (req.system !== undefined) body.system = req.system;
  if (req.tools && req.tools.length > 0) {
    body.tools = req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
  }
  // Asked, not forced: claude-sonnet-5-5 refuses tool_choice type "tool" and "any" with 400 (issue 29). The route's
  // instruction names the tool and a reply without the call fails the range as range-refused.
  if (req.toolChoice !== undefined) body.tool_choice = { type: 'auto' };
  return body;
}

function mapStop(raw: unknown): StopReason {
  switch (raw) {
    case 'tool_use':
      return 'tool_use';
    case 'max_tokens':
      return 'max_tokens';
    case 'end_turn':
    case 'stop_sequence':
    case 'pause_turn':
    case 'refusal':
      return 'end';
    default:
      throw new ProviderError(`anthropic: unknown stop_reason ${String(raw)}`);
  }
}

export function fromAnthropicResponse(raw: unknown, model: string): CompletionResponse {
  const r = raw as WireResponse;
  if (!Array.isArray(r.content)) throw new ProviderError('anthropic: response has no content array');
  const parts: ContentPart[] = [];
  for (const block of r.content as Array<Record<string, unknown>>) {
    if (block.type === 'text' && typeof block.text === 'string') {
      parts.push({ type: 'text', text: block.text });
    } else if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
      const input = block.input;
      if (typeof input !== 'object' || input === null || Array.isArray(input)) {
        throw new ProviderError('anthropic: tool_use input is not an object');
      }
      parts.push({ type: 'tool_use', id: block.id, name: block.name, input: input as Record<string, unknown> });
    }
    // thinking and other block types carry nothing the client needs.
  }
  const usage = r.usage ?? {};
  return {
    message: { role: 'assistant', content: parts },
    stopReason: mapStop(r.stop_reason),
    usage: {
      inputTokens: typeof usage.input_tokens === 'number' ? usage.input_tokens : 0,
      outputTokens: typeof usage.output_tokens === 'number' ? usage.output_tokens : 0,
    },
    model: typeof r.model === 'string' ? r.model : model,
  };
}

export const anthropicProvider: Provider = {
  name: 'anthropic',
  async complete(req, opts) {
    const body = toAnthropicRequest(req, opts.model);
    const raw = await readJson('anthropic', opts.fetch, ANTHROPIC_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': opts.apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
      },
      body: JSON.stringify(body),
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
    return fromAnthropicResponse(raw, opts.model);
  },
};
