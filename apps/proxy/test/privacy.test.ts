import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { ANTHROPIC_TEXT_REPLY, INSTALL_ID, OTHER_INSTALL_ID, STATEMENT_ANSWER, anthropicRowsReply, assistantBody, fakeFetch, makeFixtureTree, makeServer, makePdf, statementBody } from './helpers.js';

const fx = makeFixtureTree();
const PROMPT = 'Our brokerage holds 2,400,000 and the condo in Fremont is worth 1,600,000.';
const SYSTEM = 'You are the planner assistant; the household is called Household A.';
const DEPLOYER_KEY = 'sk-deployer-secret-key-000';
const USER_KEY = 'sk-user-own-key-zzz';

const lines: string[] = [];
const ff = fakeFetch(ANTHROPIC_TEXT_REPLY);
const s = makeServer(fx, { LOG_LEVEL: 'debug', ALLOWANCE_DAILY: '1' }, { fetch: ff.fetch, logSink: (l) => lines.push(l) });
afterAll(() => s.app.close());
afterEach(() => vi.restoreAllMocks());

function listTree(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort();
}

describe('nothing on the server (criterion 23a, proxy half)', () => {
  it('logs no fragment of the prompt, the system text or any key', async () => {
    const before = listTree(fx.root);
    const writes = [
      vi.spyOn(fs, 'writeFile'),
      vi.spyOn(fs, 'writeFileSync'),
      vi.spyOn(fs, 'appendFile'),
      vi.spyOn(fs, 'appendFileSync'),
      vi.spyOn(fs, 'createWriteStream'),
      vi.spyOn(fsp, 'writeFile'),
      vi.spyOn(fsp, 'appendFile'),
    ];
    const payload = assistantBody({ system: SYSTEM, messages: [{ role: 'user', content: [{ type: 'text', text: PROMPT }] }] });
    const ok = await s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload });
    expect(ok.statusCode).toBe(200);
    const budget = await s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload });
    expect(budget.statusCode).toBe(429);
    const byo = await s.app.inject({
      method: 'POST',
      url: '/api/assistant',
      headers: { 'x-install-id': INSTALL_ID, 'x-provider-key': USER_KEY },
      payload,
    });
    expect(byo.statusCode).toBe(200);
    const bad = await s.app.inject({ method: 'POST', url: '/api/assistant', headers: { 'x-install-id': INSTALL_ID }, payload: { tier: 'small', messages: [], prompt: PROMPT } });
    expect(bad.statusCode).toBe(400);
    await s.app.inject({ method: 'GET', url: '/packs/us/pack.json' });

    const all = lines.join('\n');
    expect(lines.length).toBeGreaterThanOrEqual(5);
    for (const fragment of ['2,400,000', 'brokerage', 'Fremont', 'Household A', DEPLOYER_KEY, USER_KEY, 'sk-', 'stop working']) {
      expect(all, fragment).not.toContain(fragment);
    }
    expect(all).not.toContain(INSTALL_ID);
    expect(all).toContain(INSTALL_ID.slice(0, 6));
    const assistantLine = JSON.parse(lines.find((l) => l.includes('"event":"assistant"') && l.includes('"status":200')) ?? '{}') as Record<string, unknown>;
    expect(Object.keys(assistantLine).sort()).toEqual(
      ['durationMs', 'event', 'inputTokens', 'install', 'key', 'level', 'metered', 'outputTokens', 'provider', 'route', 'status', 'stop', 'tier', 'time'].sort(),
    );

    for (const spy of writes) expect(spy).not.toHaveBeenCalled();
    expect(listTree(fx.root)).toEqual(before);
  });

  // Criterion 57: the same check for the statement route. The PDF's text and the scripted rows hold a merchant and the
  // account digits; neither, nor the file or its fingerprint, may reach a log line or the disk.
  it('logs nothing of a statement file, its rows, its account digits or its fingerprint, and writes nothing', async () => {
    const before = listTree(fx.root);
    const writes = [
      vi.spyOn(fs, 'writeFile'),
      vi.spyOn(fs, 'writeFileSync'),
      vi.spyOn(fs, 'appendFile'),
      vi.spyOn(fs, 'appendFileSync'),
      vi.spyOn(fs, 'createWriteStream'),
      vi.spyOn(fsp, 'writeFile'),
      vi.spyOn(fsp, 'appendFile'),
    ];
    const out: string[] = [];
    const rows = fakeFetch(anthropicRowsReply());
    const server = makeServer(fx, { LOG_LEVEL: 'debug', ALLOWANCE_DAILY: '1' }, { fetch: rows.fetch, logSink: (l) => out.push(l) });
    const pdf = await makePdf(12, 'GROCER 114   84.10   account ending 7731');
    const post = (payload: Record<string, unknown>, headers: Record<string, string> = {}, installId = INSTALL_ID) =>
      server.app.inject({ method: 'POST', url: '/api/statement', headers: { 'x-install-id': installId, ...headers }, payload });

    const ok = await post(statementBody(pdf, 1));
    expect(ok.statusCode).toBe(200);
    expect(ok.json().rows[0].description).toBe('GROCER 114');
    expect((await post(statementBody(await makePdf(1, 'GROCER 114')))).statusCode).toBe(429);
    expect((await post(statementBody(pdf, 0), { 'x-provider-key': USER_KEY })).statusCode).toBe(200);
    expect((await post(statementBody(pdf, 0, { instruction: 'GROCER 7731' }))).statusCode).toBe(400);
    expect((await post(statementBody(pdf, 0, { expected: { provider: 'anthropic', model: 'GROCER-7731' } }))).statusCode).toBe(409);
    expect((await post(statementBody(Buffer.from('GROCER 114 84.10 7731'))))).toMatchObject({ statusCode: 422 });
    rows.calls.length = 0;
    const wrong = fakeFetch(anthropicRowsReply({ ...STATEMENT_ANSWER, account: { lastFour: '7731 GROCER' } }));
    const failing = makeServer(fx, { LOG_LEVEL: 'debug' }, { fetch: wrong.fetch, logSink: (l) => out.push(l) });
    expect((await failing.app.inject({ method: 'POST', url: '/api/statement', headers: { 'x-install-id': OTHER_INSTALL_ID }, payload: statementBody(pdf) })).statusCode).toBe(502);
    await server.app.close();
    await failing.app.close();

    const all = out.join('\n');
    expect(out.filter((l) => l.includes('"event":"statement"'))).toHaveLength(7);
    const base64 = Buffer.from(pdf).toString('base64');
    const fingerprint = createHash('sha256').update(pdf).digest('hex');
    for (const fragment of ['GROCER', '7731', '84.1', 'PAYMENT RECEIVED', '2026-03-02', base64.slice(0, 24), base64.slice(-24), fingerprint, fingerprint.slice(0, 12), DEPLOYER_KEY, USER_KEY, 'sk-']) {
      expect(all, fragment).not.toContain(fragment);
    }
    expect(all).not.toContain(INSTALL_ID);

    for (const spy of writes) expect(spy).not.toHaveBeenCalled();
    expect(listTree(fx.root)).toEqual(before);
  });
});
