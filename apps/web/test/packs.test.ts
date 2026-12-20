import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverPackIds, listPacks, loadPacks, PacksUnavailableError } from '../src/packs/load.js';
import { SHIPPED_PACK_IDS } from '../src/packs/shipped.js';

const PACKS_DIR = fileURLToPath(new URL('../../../packs/', import.meta.url));

function fakeFetch(root: string, index?: unknown): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    const rel = url.replace(/^\/packs\//, '');
    if (rel === 'index.json') return index === undefined ? new Response('', { status: 404 }) : new Response(JSON.stringify(index), { status: 200 });
    const file = join(root, rel);
    if (!existsSync(file)) return new Response('', { status: 404 });
    return new Response(readFileSync(file, 'utf8'), { status: 200 });
  }) as typeof fetch;
}

describe('pack discovery', () => {
  it('uses the shipped list when the host has no index', async () => {
    const r = await discoverPackIds('/packs', fakeFetch(PACKS_DIR));
    expect(r).toEqual({ ids: [...SHIPPED_PACK_IDS], source: 'shipped-list' });
  });

  it('uses the host index when present and rejects a malformed one', async () => {
    const r = await discoverPackIds('/packs', fakeFetch(PACKS_DIR, { ids: ['us', 'us/ca'] }));
    expect(r).toEqual({ ids: ['us', 'us/ca'], source: 'host' });
    await expect(discoverPackIds('/packs', fakeFetch(PACKS_DIR, { ids: 'us' }))).rejects.toBeInstanceOf(PacksUnavailableError);
    await expect(discoverPackIds('/packs', fakeFetch(PACKS_DIR, { ids: ['../x'] }))).rejects.toThrow(/index\.json/);
  });
});

describe('loadPacks over the shipped packs directory', () => {
  it('loads and validates the five shipped packs and lists them with their detail', async () => {
    const loaded = await loadPacks('/packs', '2026-11-02', fakeFetch(PACKS_DIR));
    expect(Object.keys(loaded.packs).sort()).toEqual([...SHIPPED_PACK_IDS].sort());
    const listing = listPacks(loaded.packs);
    const fremont = listing.find((p) => p.id === 'us/ca/fremont')!;
    expect(fremont.level).toBe('city');
    expect(fremont.detail).toContain('Alameda County');
    expect(fremont.detail).toContain('California');
    expect(listing.find((p) => p.id === 'us/ca')!.level).toBe('region');
    expect(listing.find((p) => p.id === 'us')!.level).toBe('country');
  });

  it('a missing pack.json fails naming the pack', async () => {
    await expect(loadPacks('/packs', '2026-11-02', fakeFetch(PACKS_DIR, { ids: ['us', 'us/nowhere'] }))).rejects.toThrow(/us\/nowhere\/pack\.json/);
  });

  it('an invalid pack fails naming the file and path', async () => {
    const broken: typeof fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('us/ca/fremont/prices.json')) {
        const text = readFileSync(join(PACKS_DIR, 'us/ca/fremont/prices.json'), 'utf8');
        const json = JSON.parse(text) as Record<string, { sourceUrl: string }>;
        const key = Object.keys(json).find((k) => k !== 'validUntil' && k !== 'sectionsValidUntil')!;
        json[key]!.sourceUrl = 'http://insecure.invalid/x';
        return new Response(JSON.stringify(json), { status: 200 });
      }
      return fakeFetch(PACKS_DIR)(input);
    }) as typeof fetch;
    const run = loadPacks('/packs', '2026-11-02', broken);
    await expect(run).rejects.toBeInstanceOf(PacksUnavailableError);
    await expect(run).rejects.toThrow(/us\/ca\/fremont\/prices\.json#/);
  });
});

describe('the shipped list', () => {
  it('names every pack under packs/ and nothing else', async () => {
    const { readdirSync, statSync } = await import('node:fs');
    const found: string[] = [];
    const walk = (dir: string, id: string) => {
      if (existsSync(join(dir, 'pack.json')) && id !== '' && !id.startsWith('_')) found.push(id);
      for (const name of readdirSync(dir)) {
        if (name.startsWith('_') || name.startsWith('.')) continue;
        const sub = join(dir, name);
        if (statSync(sub).isDirectory()) walk(sub, id === '' ? name : `${id}/${name}`);
      }
    };
    walk(PACKS_DIR, '');
    expect([...SHIPPED_PACK_IDS].sort()).toEqual(found.sort());
  });
});

describe('expired tables at start-up (Decision 62)', () => {
  it('loadPacks switches off what is past its day and says so in plain words', async () => {
    const { describeExpired } = await import('@planner/packs');
    const loaded = await loadPacks('/packs', '2027-04-15', fakeFetch(PACKS_DIR));
    expect(loaded.packs['us/fl']!.healthcare && 'supplemental' in loaded.packs['us/fl']!.healthcare).toBe(false);
    const fl = loaded.expired.find((t) => t.packId === 'us/fl' && t.section === 'supplemental')!;
    expect(describeExpired(fl, loaded.packs['us/fl']!.meta.name)).toBe('Florida: Medicare supplement rates, published figures valid until 2027-03-31');
    expect((await loadPacks('/packs', '2026-11-07', fakeFetch(PACKS_DIR))).expired).toEqual([]);
  });
});
