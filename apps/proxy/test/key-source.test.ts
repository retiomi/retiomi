import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { defaultKeySource, guardKeySource, loadKeySource } from '../src/key-source.js';
import { buildServer } from '../src/server.js';
import { FAKE_KEYS, INSTALL_ID, REFUSED_ANSWER, anthropicRowsReply, assistantBody, baseEnv, keyedFetch, makeFixtureTree, makePdf, makeServer, recordingSource, spentAnswer, statementBody } from './helpers.js';

// Decision 95, criterion 59: the key source contract, the shipped source and the KEY_SOURCE loader.
const fx = makeFixtureTree();
const closers: Array<() => Promise<void>> = [];
afterAll(async () => {
  for (const c of closers) await c();
});

const MODULE_KEY = 'fake-module-key-mmmm-4444';
const SELF_LABELLED = 'fake-self-labelled-key-5555';
const modules = path.join(fx.root, 'key-sources');
mkdirSync(modules);
function moduleFile(name: string, source: string): string {
  const file = path.join(modules, name);
  writeFileSync(file, source);
  return file;
}
const GOOD = moduleFile(
  'good.mjs',
  `export default async function (env) {
    return {
      hasKey: () => env.FAKE_SOURCE_HAS_KEY !== 'no',
      keyFor: (provider, tried) => (tried.length === 0 ? { key: env.FAKE_SOURCE_KEY, label: 'from-module' } : undefined),
      failed: () => {},
    };
  }`,
);
const THROWS_ON_LOAD = moduleFile('throws.mjs', `throw new Error('could not start');\nexport default () => ({});`);
const FACTORY_THROWS = moduleFile('factory-throws.mjs', `export default () => { throw new Error('no keys today'); };`);
const NOT_A_FUNCTION = moduleFile('not-a-function.mjs', `export default { hasKey: () => true, keyFor: () => undefined, failed: () => {} };`);
const NO_FAILED = moduleFile('no-failed.mjs', `export default () => ({ hasKey: () => true, keyFor: () => undefined });`);
const NO_DEFAULT = moduleFile('no-default.mjs', `export const source = 1;`);
const SELF = moduleFile(
  'self.mjs',
  `export default () => ({ hasKey: () => true, keyFor: (p, tried) => (tried.length === 0 ? { key: '${SELF_LABELLED}', label: '${SELF_LABELLED}' } : undefined), failed: () => {} });`,
);

describe('the shipped key source', () => {
  it('offers MODEL_PROVIDER_KEY, labelled default, while nothing has been tried, and nothing after it', () => {
    const source = defaultKeySource('fake-env-key-0000');
    expect(source.hasKey()).toBe(true);
    expect(source.keyFor('anthropic', [])).toEqual({ key: 'fake-env-key-0000', label: 'default' });
    expect(source.keyFor('anthropic', ['default'])).toBeUndefined();
    expect(() => source.failed('default', { kind: 'key-rejected' })).not.toThrow();
  });

  it('has no key without MODEL_PROVIDER_KEY', () => {
    const source = defaultKeySource(undefined);
    expect(source.hasKey()).toBe(false);
    expect(source.keyFor('anthropic', [])).toBeUndefined();
  });

  it('is what the proxy uses when KEY_SOURCE is unset', async () => {
    const source = await loadKeySource(loadConfig(baseEnv(fx)), {});
    expect(source.keyFor('anthropic', [])).toEqual({ key: 'sk-deployer-secret-key-000', label: 'default' });
  });
});

describe('a KEY_SOURCE module', () => {
  it('that loads is the one used, and /api/config reports assistantAvailable from its hasKey()', async () => {
    const ff = keyedFetch({});
    const env = { ...baseEnv(fx, { KEY_SOURCE: GOOD }), FAKE_SOURCE_KEY: MODULE_KEY };
    const s = await buildServer(loadConfig(env), { fetch: ff.fetch, logSink: () => undefined }, env);
    closers.push(() => s.app.close());
    const res = await s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload: assistantBody() });
    expect(res.statusCode).toBe(200);
    expect(ff.calls.map((c) => c.headers['x-api-key'])).toEqual([MODULE_KEY]);
    expect((await s.app.inject({ method: 'GET', url: '/api/config' })).json().assistantAvailable).toBe(true);

    const noneEnv = { ...env, FAKE_SOURCE_HAS_KEY: 'no' };
    const none = await buildServer(loadConfig(noneEnv), { logSink: () => undefined }, noneEnv);
    closers.push(() => none.app.close());
    // MODEL_PROVIDER_KEY is still set: the module answers, not the variable
    expect((await none.app.inject({ method: 'GET', url: '/api/config' })).json().assistantAvailable).toBe(false);
  });

  it('that is missing stops start-up', () => {
    expect(() => loadConfig(baseEnv(fx, { KEY_SOURCE: path.join(modules, 'absent.mjs') }))).toThrow(/KEY_SOURCE/);
  });

  for (const [name, file] of [
    ['throws while loading', THROWS_ON_LOAD],
    ['has a factory that throws', FACTORY_THROWS],
    ['exports no function', NOT_A_FUNCTION],
    ['has no default export', NO_DEFAULT],
    ['returns a source without the three functions', NO_FAILED],
  ] as const) {
    it(`that ${name} stops start-up`, async () => {
      const env = baseEnv(fx, { KEY_SOURCE: file });
      await expect(loadKeySource(loadConfig(env), env)).rejects.toThrow(/KEY_SOURCE/);
      await expect(buildServer(loadConfig(env), { logSink: () => undefined }, env)).rejects.toThrow(/KEY_SOURCE/);
    });
  }

  it('that offers a key labelled with the key itself is refused, and the key is never logged', async () => {
    const lines: string[] = [];
    const ff = keyedFetch({});
    const env = baseEnv(fx, { KEY_SOURCE: SELF, LOG_LEVEL: 'debug' });
    const s = await buildServer(loadConfig(env), { fetch: ff.fetch, logSink: (l) => lines.push(l) }, env);
    closers.push(() => s.app.close());
    const res = await s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload: assistantBody() });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toBe('not-configured');
    expect(ff.calls).toHaveLength(0);
    expect(lines.some((l) => l.includes('"event":"key-source-refused"'))).toBe(true);
    expect(lines.join('\n')).not.toContain(SELF_LABELLED);
  });
});

// Nothing a deployer's code throws or returns as error data may leave the proxy (Codex round 1 on #28): a module's own
// error could carry a key. Each case puts the key in the thrown value and checks every message, log line and answer.
const LEAK = 'fake-leaked-key-zzzz-9999';
const CODE_LEAK = moduleFile('code-leak.mjs', `export default (env) => { throw Object.assign(new Error('failed'), { code: env.LEAK_KEY }); };`);
const GETTER_LEAK = moduleFile('getter-leak.mjs', `export default (env) => ({ get hasKey() { throw new Error(env.LEAK_KEY); } });`);
const LOAD_CODE_LEAK = moduleFile('load-code-leak.mjs', `throw Object.assign(new Error('x'), { code: '${LEAK}', name: '${LEAK}' });\nexport default () => ({});`);
const HASKEY_THROWS = moduleFile(
  'haskey-throws.mjs',
  `export default (env) => ({ hasKey: () => { throw new Error(env.LEAK_KEY); }, keyFor: (p, tried) => (tried.length === 0 ? { key: env.FAKE_SOURCE_KEY, label: 'm' } : undefined), failed: () => {} });`,
);
const KEYFOR_THROWS = moduleFile('keyfor-throws.mjs', `export default (env) => ({ hasKey: () => true, keyFor: () => { throw new Error(env.LEAK_KEY); }, failed: () => {} });`);
const FAILED_THROWS = moduleFile(
  'failed-throws.mjs',
  `export default (env) => ({ hasKey: () => true, keyFor: (p, tried) => (tried.length === 0 ? { key: env.FAKE_SOURCE_KEY, label: 'm' } : undefined), failed: () => { throw new Error(env.LEAK_KEY); } });`,
);

describe("a deployer's error never leaves the proxy", () => {
  for (const [name, file] of [
    ['a factory error whose code holds the key', CODE_LEAK],
    ['a returned source whose hasKey getter throws the key', GETTER_LEAK],
    ['a module whose load error code and name hold the key', LOAD_CODE_LEAK],
  ] as const) {
    it(`stops start-up without quoting ${name}`, async () => {
      const env = { ...baseEnv(fx, { KEY_SOURCE: file, MODEL_PROVIDER_KEY: LEAK }), LEAK_KEY: LEAK };
      let caught: unknown;
      try {
        await buildServer(loadConfig(env), { logSink: () => undefined }, env);
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).toMatch(/KEY_SOURCE/);
      expect((caught as Error).message).not.toContain(LEAK);
    });
  }

  it('a hasKey that throws reads as no key at start-up and on /api/config, with nothing of its error logged', async () => {
    const lines: string[] = [];
    const env = { ...baseEnv(fx, { KEY_SOURCE: HASKEY_THROWS, LOG_LEVEL: 'debug' }), LEAK_KEY: LEAK, FAKE_SOURCE_KEY: MODULE_KEY };
    const s = await buildServer(loadConfig(env), { logSink: (l) => lines.push(l) }, env);
    closers.push(() => s.app.close());
    expect(s.keySource.hasKey()).toBe(false);
    const res = await s.app.inject({ method: 'GET', url: '/api/config' });
    expect(res.statusCode).toBe(200);
    expect(res.json().assistantAvailable).toBe(false);
    expect(res.body).not.toContain(LEAK);
    expect(lines.some((l) => l.includes('"event":"key-source-failed"'))).toBe(true);
    expect(lines.join('\n')).not.toContain(LEAK);
  });

  it('a keyFor that throws is no key, and a failed() that throws is ignored, with nothing of either error in a log or answer', async () => {
    const lines: string[] = [];
    const k = { ...baseEnv(fx, { KEY_SOURCE: KEYFOR_THROWS, LOG_LEVEL: 'debug' }), LEAK_KEY: LEAK };
    const a = await buildServer(loadConfig(k), { fetch: keyedFetch({}).fetch, logSink: (l) => lines.push(l) }, k);
    const ffail = keyedFetch({ [MODULE_KEY]: REFUSED_ANSWER });
    const f = { ...baseEnv(fx, { KEY_SOURCE: FAILED_THROWS, LOG_LEVEL: 'debug' }), LEAK_KEY: LEAK, FAKE_SOURCE_KEY: MODULE_KEY };
    const b = await buildServer(loadConfig(f), { fetch: ffail.fetch, logSink: (l) => lines.push(l) }, f);
    closers.push(() => a.app.close(), () => b.app.close());
    const ra = await a.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload: assistantBody() });
    expect(ra.statusCode).toBe(503);
    expect(ra.json().error).toBe('not-configured');
    const rb = await b.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload: assistantBody() });
    expect(rb.statusCode).toBe(503);
    expect(rb.json().error).toBe('provider-key');
    for (const body of [ra.body, rb.body]) expect(body).not.toContain(LEAK);
    expect(lines.filter((l) => l.includes('"event":"key-source-failed"')).length).toBeGreaterThanOrEqual(2);
    expect(lines.join('\n')).not.toContain(LEAK);
  });
});

describe('logs name a key by its label (criterion 59)', () => {
  it('no log line on either route contains any key value', async () => {
    const lines: string[] = [];
    const script = { [FAKE_KEYS[0].key]: spentAnswer('2026-12-05T00:00:00.000Z'), [FAKE_KEYS[1].key]: REFUSED_ANSWER };
    const keys = [...FAKE_KEYS];
    const assistant = keyedFetch(script);
    const a = makeServer(fx, { LOG_LEVEL: 'debug' }, { fetch: assistant.fetch, keySource: recordingSource(keys), logSink: (l) => lines.push(l) });
    const statement = keyedFetch(script, { status: 200, body: anthropicRowsReply() });
    const b = makeServer(fx, { LOG_LEVEL: 'debug' }, { fetch: statement.fetch, keySource: recordingSource(keys), logSink: (l) => lines.push(l) });
    const allRefused = keyedFetch({ [FAKE_KEYS[0].key]: REFUSED_ANSWER, [FAKE_KEYS[1].key]: REFUSED_ANSWER, [FAKE_KEYS[2].key]: REFUSED_ANSWER });
    const c = makeServer(fx, { LOG_LEVEL: 'debug' }, { fetch: allRefused.fetch, keySource: recordingSource(keys), logSink: (l) => lines.push(l) });
    closers.push(() => a.app.close(), () => b.app.close(), () => c.app.close());

    expect((await a.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload: assistantBody() })).statusCode).toBe(200);
    expect((await b.app.inject({ method: 'POST', url: '/api/statement', headers: { 'x-install-id': INSTALL_ID }, payload: statementBody(await makePdf(2)) })).statusCode).toBe(200);
    expect((await c.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload: assistantBody() })).statusCode).toBe(503);
    expect((await c.app.inject({ method: 'POST', url: '/api/statement', headers: { 'x-install-id': INSTALL_ID }, payload: statementBody(await makePdf(2)) })).statusCode).toBe(503);

    expect(lines.length).toBeGreaterThanOrEqual(4);
    expect(lines.some((l) => l.includes('"key":"key-c"'))).toBe(true);
    for (const line of lines) for (const { key } of FAKE_KEYS) expect(line).not.toContain(key);
  });
});

// Issue 31: a label is written to log lines, so one that holds the key anywhere, or that is not a short plain name, is
// refused the same way as a label that is the key.
describe('a key source label (issue 31)', () => {
  const KEY = 'fake-contained-key-7777';
  const offer = (label: string) => {
    const events: { event: string; fields?: Record<string, unknown> }[] = [];
    const guarded = guardKeySource({ hasKey: () => true, keyFor: () => ({ key: KEY, label }), failed: () => undefined }, { log: (_l, event, fields) => events.push({ event, ...(fields ? { fields } : {}) }) });
    return { got: guarded.keyFor('anthropic', []), events };
  };
  it('that contains the key is refused, and the key is never logged', () => {
    for (const label of [`k.${KEY}`, `${KEY}-1`]) {
      const { got, events } = offer(label);
      expect(got, label).toBeUndefined();
      expect(events[0]?.fields?.['reason']).toBe('label-holds-key');
      expect(JSON.stringify(events)).not.toContain(KEY);
    }
  });
  it('that is not a short plain name is refused, and nothing of it is logged', () => {
    for (const label of ['key:default', 'has space', 'x'.repeat(33)]) {
      const { got, events } = offer(label);
      expect(got, label).toBeUndefined();
      expect(events[0]?.fields?.['reason']).toBe('label-not-plain');
      expect(JSON.stringify(events)).not.toContain(label);
    }
  });
  it('that is a short plain name is accepted', () => {
    for (const label of ['default', 'from-module', 'acct_2.backup', 'x'.repeat(32)]) expect(offer(label).got).toEqual({ key: KEY, label });
  });
});
