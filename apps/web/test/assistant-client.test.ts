import { describe, expect, it, vi } from 'vitest';
import { allowanceLine, allowanceTitle, AssistantClient, AssistantRequestError, AssistantUnavailableError, BudgetExhaustedError, callsToday, fetchAssistantConfig, installId, recordCall, RetryableAssistantError, stripForWire } from '../src/assistant/client.js';
import { scriptedFetch } from './assistant-harness.js';
import { notConfigured, providerDown, recorded, type Step } from '../e2e/fixtures/assistant/fake-provider.js';
import { memoryStorage } from './helpers.js';

describe('install id', () => {
  it('is 32 url-safe characters, made once and kept in storage', () => {
    const s = memoryStorage();
    const a = installId(s);
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(installId(s)).toBe(a);
    expect(s.map.get('planner.installId')).toBe(a);
  });
  it('replaces a stored value that would fail the proxy pattern', () => {
    const s = memoryStorage();
    s.setItem('planner.installId', 'short');
    expect(installId(s)).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });
});

describe('complete', () => {
  const request = { tier: 'small' as const, messages: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'hi' }] }], system: 'sys' };

  it('sends the install id, the tier and the body, and attaches the own key headers only when the vault holds one', async () => {
    const rec = scriptedFetch([recorded('cards', 'extractionDone'), recorded('cards', 'extractionDone')]);
    let own: { key: string; provider: string } | null = null;
    const client = new AssistantClient({ fetch: rec.fetch, installId: 'install-id-for-tests-0001', ownKey: () => own });
    await client.complete(request);
    expect(rec.headers[0]!['x-install-id']).toBe('install-id-for-tests-0001');
    expect(rec.headers[0]!['x-provider-key']).toBeUndefined();
    expect(rec.requests[0]!.tier).toBe('small');
    expect(rec.requests[0]!.system).toBe('sys');
    own = { key: 'sk-own', provider: 'openai' };
    await client.complete(request);
    expect(rec.headers[1]!['x-provider-key']).toBe('sk-own');
    expect(rec.headers[1]!['x-provider']).toBe('openai');
  });

  it('keeps opaque on the reply so it can be echoed back, and strips page metadata off the wire', async () => {
    const rec = scriptedFetch([recorded('cards', 'extraction')]);
    const client = new AssistantClient({ fetch: rec.fetch, installId: 'install-id-for-tests-0001', ownKey: () => null });
    const res = await client.complete(request);
    expect(res.message.opaque).toBe('opaque-state-1');
    expect(res.stopReason).toBe('tool_use');
    const wire = stripForWire({ role: 'assistant', content: res.message.content, opaque: res.message.opaque!, ...({ id: 'x', kind: 'tool' } as object) });
    expect(Object.keys(wire).sort()).toEqual(['content', 'opaque', 'role']);
  });

  it('maps 429 to BudgetExhausted with resetsAt, 503 to Unavailable, 502 to retryable, 400 to refused', async () => {
    const steps: Step[] = [{ status: 429, body: { error: 'budget', resetsAt: '2026-11-03T00:00:00.000Z' } }, notConfigured, providerDown, { status: 400, body: { error: 'request' } }];
    const rec = scriptedFetch(steps);
    const client = new AssistantClient({ fetch: rec.fetch, installId: 'install-id-for-tests-0001', ownKey: () => null });
    const budget = await client.complete(request).catch((e: unknown) => e);
    expect(budget).toBeInstanceOf(BudgetExhaustedError);
    expect((budget as BudgetExhaustedError).resetsAt).toBe('2026-11-03T00:00:00.000Z');
    const unavailable = await client.complete(request).catch((e: unknown) => e);
    expect(unavailable).toBeInstanceOf(AssistantUnavailableError);
    expect((unavailable as AssistantUnavailableError).reason).toBe('not-configured');
    const down = await client.complete(request).catch((e: unknown) => e);
    expect(down).toBeInstanceOf(RetryableAssistantError);
    const refused = await client.complete(request).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(AssistantRequestError);
  });

  it('a spent provider account or a refused key is Unavailable with its date and whose key, never retryable', async () => {
    const steps: Step[] = [
      { status: 503, body: { error: 'provider-limit', ownKey: false, until: '2026-12-01T00:00:00.000Z' } },
      { status: 503, body: { error: 'provider-limit', ownKey: true } },
      { status: 503, body: { error: 'provider-key', ownKey: true } },
      { status: 503, body: { error: 'provider-limit', ownKey: false, until: 'not a date' } },
    ];
    const rec = scriptedFetch(steps);
    const client = new AssistantClient({ fetch: rec.fetch, installId: 'install-id-for-tests-0001', ownKey: () => null });
    const spent = (await client.complete(request).catch((e: unknown) => e)) as AssistantUnavailableError;
    expect(spent).toBeInstanceOf(AssistantUnavailableError);
    expect([spent.reason, spent.until, spent.ownKey]).toEqual(['provider-limit', '2026-12-01T00:00:00.000Z', false]);
    const own = (await client.complete(request).catch((e: unknown) => e)) as AssistantUnavailableError;
    expect([own.reason, own.until, own.ownKey]).toEqual(['provider-limit', undefined, true]);
    const key = (await client.complete(request).catch((e: unknown) => e)) as AssistantUnavailableError;
    expect([key.reason, key.ownKey]).toEqual(['provider-key', true]);
    const odd = (await client.complete(request).catch((e: unknown) => e)) as AssistantUnavailableError;
    expect(odd.until).toBeUndefined();
  });

  it('a network failure is retryable and nothing is logged', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const client = new AssistantClient({ fetch: async () => Promise.reject(new Error('offline')), installId: 'install-id-for-tests-0001', ownKey: () => null });
    await expect(client.complete(request)).rejects.toBeInstanceOf(RetryableAssistantError);
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    log.mockRestore();
    error.mockRestore();
  });

  it('rejects a reply that does not match the contract', async () => {
    const client = new AssistantClient({ fetch: async () => new Response(JSON.stringify({ message: { role: 'assistant' } }), { status: 200 }), installId: 'install-id-for-tests-0001', ownKey: () => null });
    await expect(client.complete(request)).rejects.toThrow(/did not match the contract/);
  });
});

describe('config and allowance', () => {
  it('reads /api/config and returns null for a static deployment', async () => {
    const rec = scriptedFetch([]);
    const c = await fetchAssistantConfig(rec.fetch);
    expect(c).toMatchObject({ assistantAvailable: true, allowances: { daily: 40 }, providersPassing: ['anthropic', 'openai'] });
    expect(await fetchAssistantConfig(scriptedFetch([], null).fetch)).toBeNull();
  });
  it('counts calls per UTC day and words the allowance line', () => {
    const s = memoryStorage();
    const day = new Date('2026-11-02T23:00:00.000Z');
    expect(callsToday(s, day)).toBe(0);
    recordCall(s, day);
    expect(recordCall(s, day)).toBe(2);
    expect(callsToday(s, new Date('2026-11-03T00:30:00.000Z'))).toBe(0);
    expect(allowanceLine(40, 28, false)).toBe('12 of 40 calls left today');
    expect(allowanceLine(40, 45, false)).toBe('0 of 40 calls left today');
    expect(allowanceLine(40, 3, true)).toMatch(/own key/);
    expect(allowanceLine(null, 0, false)).toMatch(/unknown/);
    expect(allowanceTitle(null)).toBe('Resets at midnight UTC');
    expect(allowanceTitle('2026-11-03T00:00:00.000Z')).toBe('Resets at 2026-11-03 00:00 UTC');
  });
});
