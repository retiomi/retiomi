// fetchPacks (browser loader) with a fake fetch over the fixture directories. No network.
import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { FILE_KINDS, PackLoadError, fetchPacks } from '../src/index.js';

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const NOW = '2026-11-02';
const BASE = 'https://packs.fixture.invalid/packs';

/** Serves `${BASE}/<id>/<file>` from a fixture root; 404 for anything missing. Records every URL asked for. */
function fakeFetchFor(root: string, calls: string[] = []): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push(url);
    if (!url.startsWith(`${BASE}/`)) return new Response('wrong host', { status: 500 });
    const file = join(root, url.slice(BASE.length + 1));
    if (!existsSync(file)) return new Response('not found', { status: 404 });
    return new Response(readFileSync(file, 'utf8'), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

describe('fetchPacks', () => {
  it('fetches every file of every id, tolerates 404 on optional files and validates the chain', async () => {
    const calls: string[] = [];
    const { packs, report } = await fetchPacks(`${BASE}/`, ['fx', 'fx/r1', 'fx/r1/city'], { now: NOW, fetch: fakeFetchFor(join(FIXTURES, 'good'), calls) });
    expect(Object.keys(packs).sort()).toEqual(['fx', 'fx/r1', 'fx/r1/city']);
    expect(report.ok).toBe(true);
    expect(calls).toContain(`${BASE}/fx/r1/city/pack.json`);
    expect(calls).toContain(`${BASE}/fx/r1/city/taxes.json`); // asked for, 404, optional
    expect(packs['fx/r1/city']!.taxes).toBeUndefined();
    expect(calls).toHaveLength(3 * FILE_KINDS.length);
  });

  it('requires pack.json', async () => {
    await expect(fetchPacks(BASE, ['fx/r9'], { now: NOW, fetch: fakeFetchFor(join(FIXTURES, 'good')) })).rejects.toThrow(/fx\/r9\/pack\.json returned 404; pack\.json is required/);
  });

  it('fails on any non-404 error status naming the URL', async () => {
    await expect(fetchPacks('https://other.invalid/x', ['fx'], { now: NOW, fetch: fakeFetchFor(join(FIXTURES, 'good')) })).rejects.toThrow(/https:\/\/other\.invalid\/x\/fx\/pack\.json returned 500/);
  });

  it('runs the validator: a served pack with an instruction-like source fails to load with the path named', async () => {
    const run = fetchPacks(BASE, ['fx'], { now: NOW, fetch: fakeFetchFor(join(FIXTURES, 'bad/instruction-text')) });
    await expect(run).rejects.toBeInstanceOf(PackLoadError);
    await expect(run).rejects.toThrow(/fx\/prices\.json#\/groceries\/source: text reads as an instruction to an assistant/);
  });

  it('fails when a requested parent is not among the ids', async () => {
    await expect(fetchPacks(BASE, ['fx/r1'], { now: NOW, fetch: fakeFetchFor(join(FIXTURES, 'good')) })).rejects.toThrow(/parentId "fx" does not resolve to a loaded pack/);
  });

  it('rejects a served id whose pack.json carries a different id', async () => {
    const serveAs = (url: string) => url.replace('/fy/', '/fx/');
    const inner = fakeFetchFor(join(FIXTURES, 'good'));
    const swap = ((input: string | URL | Request) => inner(serveAs(String(input)))) as typeof fetch;
    await expect(fetchPacks(BASE, ['fy'], { now: NOW, fetch: swap })).rejects.toThrow(/fy\/pack\.json#\/id: id "fx" does not match its location "fy"/);
  });
});
