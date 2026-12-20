import { describe, expect, it } from 'vitest';
import { anthropicProvider, fromAnthropicResponse, toAnthropicRequest } from '../src/providers/anthropic.js';
import { statementRequest } from '../src/statement-schema.js';
import { fromGeminiResponse, toGeminiRequest } from '../src/providers/gemini.js';
import { fromOpenAiResponse, toOpenAiRequest } from '../src/providers/openai.js';
import { ProviderError, type CompletionRequest } from '../src/providers/types.js';
import { fakeFetch } from './helpers.js';

describe('anthropic adapter', () => {
  // Issue 29: claude-sonnet-5-5 refuses a forced tool choice ("type tool and any are not supported for this model"),
  // so the statement route's request asks for its one tool rather than forcing it.
  it('asks for the named tool with tool_choice auto, never a forced choice', () => {
    const body = toAnthropicRequest(statementRequest('JVBERi0='), 'claude-sonnet-5-5');
    expect(body.tool_choice).toEqual({ type: 'auto' });
    expect((body.tools as Array<{ name: string }>).map((t) => t.name)).toEqual(['statement_rows']);
  });

  it('rejects an unknown stop reason loudly', () => {
    expect(() => fromAnthropicResponse({ content: [], stop_reason: 'mystery', usage: {} }, 'm')).toThrow(ProviderError);
  });

  it('wraps a non-2xx status as a ProviderError with the status and no body', async () => {
    const ff = fakeFetch({ error: { message: 'leaky detail' } }, 401);
    await expect(
      anthropicProvider.complete({ messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }, { apiKey: 'k', model: 'm', fetch: ff.fetch }),
    ).rejects.toMatchObject({ providerStatus: 401, safeMessage: expect.not.stringContaining('leaky') });
  });
});

describe('openai adapter', () => {
  it('round-trips reasoning items through message.opaque and orders them before the call', () => {
    const res = fromOpenAiResponse(
      {
        status: 'completed',
        model: 'gpt-test',
        output: [
          { type: 'reasoning', id: 'rs_1', encrypted_content: 'blob' },
          { type: 'function_call', call_id: 'call_1', name: 'pack.lookup', arguments: '{"packId":"us"}' },
        ],
        usage: { input_tokens: 1, output_tokens: 2 },
      },
      'gpt-test',
    );
    expect(res.stopReason).toBe('tool_use');
    expect(res.message.opaque).toBe(JSON.stringify([{ type: 'reasoning', id: 'rs_1', encrypted_content: 'blob' }]));
    const followup: CompletionRequest = {
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'q' }] },
        res.message,
        { role: 'user', content: [{ type: 'tool_result', toolUseId: 'call_1', content: '{"v":1}' }] },
      ],
    };
    const wire = toOpenAiRequest(followup, 'gpt-test');
    const input = wire.input as Array<Record<string, unknown>>;
    expect(input.map((i) => i.type ?? i.role)).toEqual(['user', 'reasoning', 'function_call', 'function_call_output']);
    expect(wire.store).toBe(false);
    expect(wire.include).toEqual(['reasoning.encrypted_content']);
  });

  it('rejects invalid function arguments and failed responses', () => {
    expect(() =>
      fromOpenAiResponse({ status: 'completed', output: [{ type: 'function_call', call_id: 'c', name: 'n', arguments: '{oops' }] }, 'm'),
    ).toThrow(ProviderError);
    expect(() => fromOpenAiResponse({ status: 'failed', error: { message: 'x' }, output: [] }, 'm')).toThrow(ProviderError);
  });
});

describe('gemini adapter', () => {
  it('mints ids for calls without one and round-trips thought signatures', () => {
    const res = fromGeminiResponse(
      {
        candidates: [
          {
            content: { role: 'model', parts: [{ functionCall: { name: 'pack.lookup', args: { packId: 'us' } }, thoughtSignature: 'sig-1' }] },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 4, thoughtsTokenCount: 10 },
      },
      'gemini-test',
    );
    const use = res.message.content[0];
    expect(use?.type).toBe('tool_use');
    if (use?.type !== 'tool_use') throw new Error('expected tool_use');
    expect(use.id).toBe('gemini_pack.lookup_0');
    expect(res.usage.outputTokens).toBe(14);
    const wire = toGeminiRequest({
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'q' }] },
        res.message,
        { role: 'user', content: [{ type: 'tool_result', toolUseId: use.id, content: '{"v":1}' }] },
      ],
      tools: [{ name: 'pack.lookup', description: 'd', inputSchema: { type: 'object' } }],
    });
    const contents = wire.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>;
    expect(contents[1]?.role).toBe('model');
    expect(contents[1]?.parts[0]?.thoughtSignature).toBe('sig-1');
    const fr = contents[2]?.parts[0]?.functionResponse as Record<string, unknown>;
    expect(fr.name).toBe('pack.lookup');
    expect(fr.response).toEqual({ content: '{"v":1}' });
    const decls = (wire.tools as Array<{ functionDeclarations: Array<Record<string, unknown>> }>)[0]?.functionDeclarations;
    expect(decls?.[0]?.parametersJsonSchema).toEqual({ type: 'object' });
  });

  it('fails loudly on a tool_result with no matching tool_use and on a blocked prompt', () => {
    expect(() => toGeminiRequest({ messages: [{ role: 'user', content: [{ type: 'tool_result', toolUseId: 'ghost', content: '' }] }] })).toThrow(
      /ghost/,
    );
    expect(() => fromGeminiResponse({ candidates: [], promptFeedback: { blockReason: 'SAFETY' } }, 'm')).toThrow(/blocked/);
  });
});
