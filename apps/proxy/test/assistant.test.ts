import { afterAll, describe, expect, it } from 'vitest';
import { ANTHROPIC_TEXT_REPLY, INSTALL_ID, assistantBody, fakeFetch, makeFixtureTree, makeServer } from './helpers.js';

const fx = makeFixtureTree();
const servers: Array<{ app: { close(): Promise<void> } }> = [];
afterAll(async () => {
  for (const s of servers) await s.app.close();
});

function serverWith(env: Record<string, string | undefined>, response: unknown = ANTHROPIC_TEXT_REPLY, status = 200) {
  const ff = fakeFetch(response, status);
  const lines: string[] = [];
  const s = makeServer(fx, { LOG_LEVEL: 'debug', ...env }, { fetch: ff.fetch, logSink: (l: string) => lines.push(l) });
  servers.push(s);
  return { ...s, calls: ff.calls, logLines: () => lines };
}

describe('POST /api/assistant', () => {
  it('returns 400 without an install id and never calls the provider', async () => {
    const s = serverWith({});
    const res = await s.app.inject({ method: 'POST', url: '/api/assistant', payload: assistantBody() });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('install-id');
    expect(s.calls).toHaveLength(0);
  });

  it('returns 400 for a malformed install id', async () => {
    const s = serverWith({});
    for (const bad of ['short', 'has space 0123456789abcdef', 'x'.repeat(65), 'semi;colon0123456789']) {
      const res = await s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': bad }, payload: assistantBody() });
      expect(res.statusCode, bad).toBe(400);
    }
  });

  it('returns 400 with issue paths for a body outside the schema, echoing no content', async () => {
    const s = serverWith({});
    const res = await s.app.inject({
      method: 'POST',
      url: '/api/assistant',
      headers: { 'x-install-id': INSTALL_ID },
      payload: { tier: 'huge', messages: [{ role: 'user', content: [{ type: 'text', text: 'secret household text' }] }], extra: 1 },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('request');
    expect(res.body).not.toContain('secret household text');
    expect(s.calls).toHaveLength(0);
  });

  it('returns 503 when no deployer key is configured and no key is brought', async () => {
    const s = serverWith({ MODEL_PROVIDER_KEY: undefined });
    const res = await s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload: assistantBody() });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'not-configured', message: 'assistant not configured; bring your own key' });
    expect(s.calls).toHaveLength(0);
  });

  it('still forwards a bring-your-own key when no deployer key is configured', async () => {
    const s = serverWith({ MODEL_PROVIDER_KEY: undefined });
    const res = await s.app.inject({
      method: 'POST',
      url: '/api/assistant',
      headers: { 'x-install-id': INSTALL_ID, 'x-provider-key': 'sk-user-own-key' },
      payload: assistantBody(),
    });
    expect(res.statusCode).toBe(200);
    expect(s.calls[0]?.headers['x-api-key']).toBe('sk-user-own-key');
  });

  it('returns the neutral completion shape', async () => {
    const s = serverWith({});
    const res = await s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload: assistantBody() });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      message: { role: 'assistant', content: [{ type: 'text', text: 'What year do you plan to stop working?' }] },
      stopReason: 'end',
      usage: { inputTokens: 12, outputTokens: 9 },
      model: 'claude-test',
    });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('routes tier small to MODEL_SMALL and strong to MODEL_STRONG (criterion 23d)', async () => {
    const s = serverWith({});
    await s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload: assistantBody({ tier: 'small' }) });
    await s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload: assistantBody({ tier: 'strong' }) });
    expect(s.calls.map((c) => c.body.model)).toEqual(['small-model-id', 'strong-model-id']);
    expect(s.calls[0]?.headers['x-api-key']).toBe('sk-deployer-secret-key-000');
  });

  it('forwards system, tools and maxTokens to the provider', async () => {
    const s = serverWith({});
    const tools = [{ name: 'plan.propose', description: 'propose', inputSchema: { type: 'object', properties: {} } }];
    await s.app.inject({
      method: 'POST',
      url: '/api/assistant',
      headers: { 'x-install-id': INSTALL_ID },
      payload: assistantBody({ system: 'be brief', tools, maxTokens: 500 }),
    });
    const body = s.calls[0]?.body ?? {};
    expect(body.system).toBe('be brief');
    expect(body.max_tokens).toBe(500);
    // dotted app names reach the provider in its own spelling (no provider accepts a dot)
    expect(body.tools).toEqual([{ name: 'plan__propose', description: 'propose', input_schema: { type: 'object', properties: {} } }]);
  });

  it('lets a bring-your-own key pick another provider and model', async () => {
    const geminiReply = {
      candidates: [{ content: { role: 'model', parts: [{ text: 'Hello.' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 },
    };
    const s = serverWith({}, geminiReply);
    const res = await s.app.inject({
      method: 'POST',
      url: '/api/assistant',
      headers: { 'x-install-id': INSTALL_ID, 'x-provider-key': 'gm-user-key', 'x-provider': 'gemini' },
      payload: assistantBody({ model: 'gemini-custom' }),
    });
    expect(res.statusCode).toBe(200);
    expect(s.calls[0]?.url).toContain('gemini-custom:generateContent');
    expect(s.calls[0]?.headers['x-goog-api-key']).toBe('gm-user-key');
  });

  it('refuses a model override or X-Provider without a bring-your-own key', async () => {
    const s = serverWith({});
    const model = await s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload: assistantBody({ model: 'x' }) });
    expect(model.statusCode).toBe(400);
    const provider = await s.app.inject({
      method: 'POST',
      url: '/api/assistant',
      headers: { 'x-install-id': INSTALL_ID, 'x-provider': 'openai' },
      payload: assistantBody(),
    });
    expect(provider.statusCode).toBe(400);
    expect(s.calls).toHaveLength(0);
  });

  it('maps a provider failure to 502 without the provider body', async () => {
    const s = serverWith({}, { error: { type: 'overloaded_error', message: 'provider internals leak' } }, 529);
    const res = await s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload: assistantBody() });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({ error: 'provider', message: 'the model provider did not return a usable answer', providerStatus: 529 });
    expect(res.body).not.toContain('provider internals leak');
    // the provider's own error line goes to the operator's log, never to the client
    expect(s.logLines().join('\n')).toContain('provider internals leak');
  });

  it('a spent deployment key is 503 provider-limit with the return date, not a retryable 502', async () => {
    const cap = { type: 'error', error: { type: 'invalid_request_error', message: 'You have reached your specified API usage limits. You will regain access on 2026-12-01 at 00:00 UTC.' } };
    const s = serverWith({}, cap, 400);
    const res = await s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload: assistantBody() });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'provider-limit', ownKey: false, until: '2026-12-01T00:00:00.000Z' });
    expect(s.logLines().join('\n')).toContain('account-limit');
  });

  it('a rejected bring-your-own key is 503 provider-key naming it as the household key', async () => {
    const s = serverWith({}, { error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401);
    const res = await s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID, 'x-provider-key': 'sk-user', 'x-provider': 'anthropic' }, payload: assistantBody() });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'provider-key', ownKey: true });
  });

  it('maps an unreadable provider body to 502', async () => {
    const s = serverWith({}, 'not json at all', 200);
    const res = await s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload: assistantBody() });
    expect(res.statusCode).toBe(502);
  });

  it('refuses a body over 1 MB', async () => {
    const s = serverWith({});
    const res = await s.app.inject({
      method: 'POST',
      url: '/api/assistant',
      headers: { 'x-install-id': INSTALL_ID },
      payload: assistantBody({ system: 'x'.repeat(1024 * 1024 + 10) }),
    });
    expect(res.statusCode).toBe(413);
    expect(s.calls).toHaveLength(0);
  });
});

// Tool names: the app uses dots; every provider rejects them. The handler maps them out and back.
import { toProviderToolName, fromProviderToolName } from '../src/assistant.js';
describe('tool-name spelling for providers', () => {
  it('maps dotted names to double underscores and back', () => {
    expect(toProviderToolName('plan.read')).toBe('plan__read');
    expect(fromProviderToolName('plan__read')).toBe('plan.read');
    expect(fromProviderToolName(toProviderToolName('conversation.fillToBracket'))).toBe('conversation.fillToBracket');
  });
});

// Decision 95, criterion 59: the deployment's key comes from a key source, and a spent or refused key is followed by
// the next one the source offers, inside the request's one time limit.
import { FAKE_KEYS, REFUSED_ANSWER, keyedFetch, recordingSource, spentAnswer, type KeyedAnswer } from './helpers.js';
import type { ServerDeps } from '../src/server.js';

const [KEY_A, KEY_B, KEY_C] = FAKE_KEYS;
const DEC_05 = '2026-12-05T00:00:00.000Z';
const DEC_01 = '2026-12-01T00:00:00.000Z';

function pooled(script: Record<string, KeyedAnswer>, env: Record<string, string | undefined> = {}, deps: ServerDeps = {}, keys = [...FAKE_KEYS]) {
  const ff = keyedFetch(script);
  const source = recordingSource(keys);
  const lines: string[] = [];
  const s = makeServer(fx, { LOG_LEVEL: 'debug', ...env }, { fetch: ff.fetch, keySource: source, logSink: (l: string) => lines.push(l), ...deps });
  servers.push(s);
  const post = (headers: Record<string, string> = {}) =>
    s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID, ...headers }, payload: assistantBody() });
  return { ...s, ff, source, lines, post };
}

describe('POST /api/assistant: the key source (criterion 59)', () => {
  it('resends a request refused for a spent account with the next key, and the household gets a normal reply', async () => {
    const s = pooled({ [KEY_A.key]: spentAnswer(DEC_05) });
    const res = await s.post();
    expect(res.statusCode).toBe(200);
    expect(res.json().message.content[0].text).toBe('What year do you plan to stop working?');
    expect(s.ff.calls.map((c) => c.headers['x-api-key'])).toEqual([KEY_A.key, KEY_B.key]);
    // the same request, sent again unchanged
    expect(s.ff.calls[1]!.body).toEqual(s.ff.calls[0]!.body);
    // the source hears the label and the classification only: no provider text
    expect(s.source.asked.filter((a) => a.method === 'failed')).toEqual([{ method: 'failed', label: 'key-a', failure: { kind: 'account-limit', until: DEC_05 } }]);
    expect(s.source.asked.filter((a) => a.method === 'keyFor')).toEqual([
      { method: 'keyFor', provider: 'anthropic', tried: [] },
      { method: 'keyFor', provider: 'anthropic', tried: ['key-a'] },
    ]);
    const line = JSON.parse(s.lines.find((l) => l.includes('"event":"assistant"')) ?? '{}') as Record<string, unknown>;
    expect(line).toMatchObject({ status: 200, key: 'key-b', metered: 'yes' });
  });

  it('counts a request that tries three keys once against the allowance and the deployment ceiling', async () => {
    const s = pooled({ [KEY_A.key]: spentAnswer(), [KEY_B.key]: REFUSED_ANSWER });
    const res = await s.post();
    expect(res.statusCode).toBe(200);
    expect(s.ff.calls).toHaveLength(3);
    expect(s.meter.peek(INSTALL_ID)).toEqual({ daily: 1, monthly: 1 });
    expect(s.meter.deploymentCount()).toBe(1);
  });

  it('a request at one below the deployment ceiling still succeeds after a resend', async () => {
    const s = pooled({ [KEY_A.key]: spentAnswer() }, { ALLOWANCE_DEPLOYMENT: '1' });
    expect((await s.post()).statusCode).toBe(200);
    expect(s.ff.calls).toHaveLength(2);
    expect(s.meter.deploymentCount()).toBe(1);
    const next = await s.post();
    expect(next.statusCode).toBe(503);
    expect(next.json()).toEqual({ error: 'deployment-ceiling' });
  });

  it('with two keys spent on different dates and one refused, answers provider-limit with the earlier date', async () => {
    const s = pooled({ [KEY_A.key]: spentAnswer(DEC_05), [KEY_B.key]: spentAnswer(DEC_01), [KEY_C.key]: REFUSED_ANSWER });
    const res = await s.post();
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'provider-limit', ownKey: false, until: DEC_01 });
    expect(s.ff.calls).toHaveLength(3);
    expect(s.source.asked.filter((a) => a.method === 'failed').map((a) => a.method === 'failed' && a.label)).toEqual(['key-a', 'key-b', 'key-c']);
  });

  it('with a spent key that gave no date and a refused one, answers provider-limit with no date', async () => {
    const s = pooled({ [KEY_A.key]: REFUSED_ANSWER, [KEY_B.key]: spentAnswer(), [KEY_C.key]: REFUSED_ANSWER });
    const res = await s.post();
    expect(res.json()).toEqual({ error: 'provider-limit', ownKey: false });
  });

  it('with every key refused, answers provider-key', async () => {
    const s = pooled({ [KEY_A.key]: REFUSED_ANSWER, [KEY_B.key]: REFUSED_ANSWER, [KEY_C.key]: REFUSED_ANSWER });
    const res = await s.post();
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'provider-key', ownKey: false });
    expect(s.ff.calls).toHaveLength(3);
  });

  it('with a source that offers no key, answers not-configured and takes nothing from the meter', async () => {
    const s = pooled({}, {}, {}, []);
    const res = await s.post();
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'not-configured', message: 'assistant not configured; bring your own key' });
    expect(s.ff.calls).toHaveLength(0);
    expect(s.meter.peek(INSTALL_ID)).toEqual({ daily: 0, monthly: 0 });
    expect(s.meter.deploymentCount()).toBe(0);
  });

  it('a passing fault is not resent and the source is not told', async () => {
    const s = pooled({ [KEY_A.key]: { status: 529, body: { error: { type: 'overloaded_error', message: 'busy' } } } });
    const res = await s.post();
    expect(res.statusCode).toBe(502);
    expect(s.ff.calls).toHaveLength(1);
    expect(s.source.asked.filter((a) => a.method === 'failed')).toEqual([]);
  });

  it("a household's own key that is spent answers provider-limit without the source being asked", async () => {
    const s = pooled({ 'sk-user-own-key': spentAnswer(DEC_05) });
    const res = await s.post({ 'x-provider-key': 'sk-user-own-key' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'provider-limit', ownKey: true, until: DEC_05 });
    expect(s.ff.calls.map((c) => c.headers['x-api-key'])).toEqual(['sk-user-own-key']);
    expect(s.source.asked).toEqual([]);
  });

  it('a resend keeps the original deadline: a slow spent answer then a hung second key times out on the first clock', async () => {
    const timeoutMs = 300;
    const s = pooled({ [KEY_A.key]: { ...spentAnswer(), delayMs: 200 }, [KEY_B.key]: { status: 200, body: ANTHROPIC_TEXT_REPLY, delayMs: 'hang' } }, {}, { assistantTimeoutMs: timeoutMs });
    const started = Date.now();
    const res = await s.post();
    const elapsed = Date.now() - started;
    expect(res.statusCode).toBe(502);
    expect(s.ff.calls).toHaveLength(2);
    // one deadline for the request: a fresh one for the resend would end near 500 ms
    expect(s.ff.signals[1]).toBe(s.ff.signals[0]);
    expect(elapsed).toBeLessThan(timeoutMs + 150);
  });
});
