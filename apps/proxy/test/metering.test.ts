import { afterAll, describe, expect, it } from 'vitest';
import { createMeter } from '../src/metering.js';
import { ANTHROPIC_TEXT_REPLY, INSTALL_ID, OTHER_INSTALL_ID, assistantBody, fakeFetch, makeFixtureTree, makeServer } from './helpers.js';

const fx = makeFixtureTree();
const closers: Array<() => Promise<void>> = [];
afterAll(async () => {
  for (const c of closers) await c();
});

function metered(env: Record<string, string | undefined>, startAt: string) {
  let now = new Date(startAt);
  const ff = fakeFetch(ANTHROPIC_TEXT_REPLY);
  const s = makeServer(fx, env, { fetch: ff.fetch, clock: () => now });
  closers.push(() => s.app.close());
  const call = (installId: string, headers: Record<string, string> = {}) =>
    s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': installId, ...headers }, payload: assistantBody() });
  return { s, calls: ff.calls, call, setNow: (iso: string) => (now = new Date(iso)) };
}

describe('usage cap (criterion 23c)', () => {
  it('returns 429 with the next midnight on the call after the daily allowance, without calling the provider', async () => {
    const m = metered({ ALLOWANCE_DAILY: '3' }, '2026-11-02T15:30:00Z');
    for (let i = 0; i < 3; i++) expect((await m.call(INSTALL_ID)).statusCode).toBe(200);
    const fourth = await m.call(INSTALL_ID);
    expect(fourth.statusCode).toBe(429);
    expect(fourth.json()).toEqual({ error: 'budget', resetsAt: '2026-11-03T00:00:00.000Z' });
    expect(m.calls).toHaveLength(3);
  });

  it('keeps a different install id working', async () => {
    const m = metered({ ALLOWANCE_DAILY: '3' }, '2026-11-02T15:30:00Z');
    for (let i = 0; i < 4; i++) await m.call(INSTALL_ID);
    expect((await m.call(OTHER_INSTALL_ID)).statusCode).toBe(200);
  });

  it('resets when the UTC day rolls over', async () => {
    const m = metered({ ALLOWANCE_DAILY: '3' }, '2026-11-02T23:59:00Z');
    for (let i = 0; i < 3; i++) await m.call(INSTALL_ID);
    expect((await m.call(INSTALL_ID)).statusCode).toBe(429);
    m.setNow('2026-11-03T00:00:01Z');
    expect((await m.call(INSTALL_ID)).statusCode).toBe(200);
  });

  it('enforces the monthly allowance with the first of next month as the reset', async () => {
    const m = metered({ ALLOWANCE_DAILY: '10', ALLOWANCE_MONTHLY: '4' }, '2026-11-02T10:00:00Z');
    for (let i = 0; i < 2; i++) await m.call(INSTALL_ID);
    m.setNow('2026-11-20T10:00:00Z');
    for (let i = 0; i < 2; i++) expect((await m.call(INSTALL_ID)).statusCode).toBe(200);
    const over = await m.call(INSTALL_ID);
    expect(over.statusCode).toBe(429);
    expect(over.json().resetsAt).toBe('2026-12-01T00:00:00.000Z');
    m.setNow('2026-12-01T00:00:01Z');
    expect((await m.call(INSTALL_ID)).statusCode).toBe(200);
  });

  it('forwards a request carrying the user\'s own key unmetered', async () => {
    const m = metered({ ALLOWANCE_DAILY: '1' }, '2026-11-02T10:00:00Z');
    await m.call(INSTALL_ID);
    expect((await m.call(INSTALL_ID)).statusCode).toBe(429);
    for (let i = 0; i < 3; i++) {
      const res = await m.call(INSTALL_ID, { 'x-provider-key': 'sk-user-own-key' });
      expect(res.statusCode).toBe(200);
    }
    expect(m.calls.filter((c) => c.headers['x-api-key'] === 'sk-user-own-key')).toHaveLength(3);
    expect(m.s.meter.peek(INSTALL_ID)).toEqual({ daily: 1, monthly: 1 });
  });

  it('enforces the deployment ceiling across install ids with 503', async () => {
    const m = metered({ ALLOWANCE_DAILY: '10', ALLOWANCE_DEPLOYMENT: '2' }, '2026-11-02T10:00:00Z');
    expect((await m.call(INSTALL_ID)).statusCode).toBe(200);
    expect((await m.call(OTHER_INSTALL_ID)).statusCode).toBe(200);
    const res = await m.call('third-0123456789abcdef');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'deployment-ceiling' });
    expect(m.calls).toHaveLength(2);
  });
});

describe('meter', () => {
  it('prunes entries from earlier months and holds nothing but counts', () => {
    let now = new Date('2026-11-02T10:00:00Z');
    const meter = createMeter({ daily: 5, monthly: 50, deployment: 1000, clock: () => now });
    meter.take('a-0123456789abcdef');
    meter.take('b-0123456789abcdef');
    expect(meter.size()).toBe(2);
    now = new Date('2026-12-01T00:00:00Z');
    meter.take('c-0123456789abcdef');
    expect(meter.size()).toBe(1);
    expect(meter.deploymentCount()).toBe(3);
  });
});

import { MAX_CALLS_PER_TURN, TURN_WINDOW_MS } from '../src/metering.js';
describe('one household message is one metered call', () => {
  it('follow-up calls with the same turn id are not counted against the allowances', () => {
    let t = Date.parse('2026-11-03T10:00:00Z');
    const meter = createMeter({ daily: 2, monthly: 10, deployment: 100, clock: () => new Date(t) });
    const id = 'install-0123456789';
    expect(meter.take(id, 'turn-aaaaaaaa').ok).toBe(true);
    expect(meter.take(id, 'turn-aaaaaaaa').ok).toBe(true);
    expect(meter.take(id, 'turn-aaaaaaaa').ok).toBe(true);
    expect(meter.peek(id).daily).toBe(1);
    expect(meter.deploymentCount()).toBe(3);
    expect(meter.take(id, 'turn-bbbbbbbb').ok).toBe(true);
    expect(meter.peek(id).daily).toBe(2);
    const third = meter.take(id, 'turn-cccccccc');
    expect(third.ok).toBe(false);
    // the same turn id after the window is a new turn
    t += TURN_WINDOW_MS + 1;
    expect(meter.take(id, 'turn-bbbbbbbb').ok).toBe(false);
  });
  it('a turn is capped at MAX_CALLS_PER_TURN provider calls on one unit', () => {
    const meter = createMeter({ daily: 1, monthly: 10, deployment: 100, clock: () => new Date('2026-11-03T10:00:00Z') });
    const id = 'install-0123456789';
    for (let i = 0; i < MAX_CALLS_PER_TURN; i++) expect(meter.take(id, 'turn-dddddddd').ok).toBe(true);
    expect(meter.take(id, 'turn-dddddddd').ok).toBe(false);
  });
  it('calls without a turn id count one each, as before', () => {
    const meter = createMeter({ daily: 2, monthly: 10, deployment: 100, clock: () => new Date('2026-11-03T10:00:00Z') });
    const id = 'install-0123456789';
    expect(meter.take(id).ok).toBe(true);
    expect(meter.take(id).ok).toBe(true);
    expect(meter.take(id).ok).toBe(false);
  });
});
