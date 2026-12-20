// The Taxed-in control lists every pack.meta.taxJurisdiction of the loaded packs (forms/Form.tsx, case
// 'taxJurisdiction'). With the shipped packs directory served in full, that list carries the United States,
// California and the eight no-income-tax states, and every entry has a tax table a projection can find.
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createResolver } from '@planner/packs';
import { loadPacks } from '../src/packs/load.js';

const PACKS_DIR = fileURLToPath(new URL('../../../packs/', import.meta.url));
const STATES = ['ak', 'fl', 'nv', 'nh', 'sd', 'tn', 'tx', 'wy'];

/** Every directory under packs/ with a pack.json, the template excluded: what a host index of the whole tree would list. */
function packIdsOnDisk(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith('_') || name.startsWith('.')) continue;
    const full = join(dir, name);
    if (!statSync(full).isDirectory()) continue;
    const id = prefix ? `${prefix}/${name}` : name;
    if (existsSync(join(full, 'pack.json'))) out.push(id);
    out.push(...packIdsOnDisk(full, id));
  }
  return out;
}

function fakeFetch(root: string, index: unknown): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    const rel = url.replace(/^\/packs\//, '');
    if (rel === 'index.json') return new Response(JSON.stringify(index), { status: 200 });
    const file = join(root, rel);
    if (!existsSync(file)) return new Response('', { status: 404 });
    return new Response(readFileSync(file, 'utf8'), { status: 200 });
  }) as typeof fetch;
}

describe('Taxed-in jurisdictions over the shipped packs directory', () => {
  it('lists the national layer, California, Washington and the eight no-income-tax states, each with a table the engine can find', async () => {
    const ids = packIdsOnDisk(PACKS_DIR);
    for (const st of STATES) expect(ids).toContain(`us/${st}`);
    const loaded = await loadPacks('/packs', '2026-11-06', fakeFetch(PACKS_DIR, { ids }));
    expect(loaded.indexSource).toBe('host');
    // the same expression the Form's 'taxJurisdiction' case evaluates
    const jurisdictions = [...new Set(Object.values(loaded.packs).map((p) => p.meta.taxJurisdiction).filter((j): j is string => typeof j === 'string'))];
    expect(jurisdictions.sort()).toEqual(['us', 'us-ca', 'us-wa', ...STATES.map((s) => `us-${s}`)].sort());
    const resolver = createResolver(loaded.packs);
    for (const j of jurisdictions) expect(resolver.taxes(j)?.value.jurisdiction).toBe(j);
  });
});
