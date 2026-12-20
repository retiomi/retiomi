// Region facts (issue 3): facts.json names the facts that matter in a region, with no wording. The schema is closed,
// keys are unique, and the resolver merges the chains of every location a plan touches, nearest pack winning the why.
import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { createResolver, FILE_NAMES, validatePack, type Pack, type ValidationReport } from '../src/index.js';
import { readPackFiles } from '../src/node.js';

const NOW = '2026-11-02';
const good = () => readPackFiles(fileURLToPath(new URL('./fixtures/good/fx/', import.meta.url)));
const withFacts = (facts: unknown): ValidationReport => validatePack({ ...good(), [FILE_NAMES.facts]: JSON.stringify(facts && typeof facts === 'object' && !Array.isArray(facts) ? { validUntil: '2028-12-31', ...facts } : facts) }, { now: NOW, expectedId: 'fx' });
const messages = (r: ValidationReport) => r.errors.map((e) => `${e.file}#${e.path}: ${e.message}`);

describe('facts.json schema', () => {
  it('accepts a good file', () => {
    const r = withFacts({ facts: [{ key: 'home:tax', why: 'Property tax follows the purchase price here' }, { key: 'estate:ltc', why: 'Care costs here run well above the national median' }] });
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('rejects unknown keys at the file and item level', () => {
    const r = withFacts({ facts: [{ key: 'home:tax', why: 'x', ask: 'How much is your property tax?' }], questions: [] });
    expect(messages(r)).toContain('facts.json#/facts/0/ask: unknown field "ask"; the schema is closed');
    expect(messages(r)).toContain('facts.json#/questions: unknown field "questions"; the schema is closed');
  });

  it('rejects a duplicate key naming the second entry', () => {
    const r = withFacts({ facts: [{ key: 'home:tax', why: 'a' }, { key: 'home:tax', why: 'b' }] });
    expect(messages(r)).toEqual(['facts.json#/facts/1/key: fact "home:tax" is listed twice; each fact may be switched on once per pack']);
  });

  it('rejects a key outside lower-case letters, digits, colon and dash', () => {
    for (const key of ['Home:Tax', 'home tax', 'home.tax', '']) {
      const r = withFacts({ facts: [{ key, why: 'x' }] });
      expect(r.ok, key).toBe(false);
      expect(r.errors.some((e) => e.file === 'facts.json' && e.path === '/facts/0/key'), key).toBe(true);
    }
  });

  it('rejects an empty list, a missing why and a why over 200 characters', () => {
    expect(messages(withFacts({ facts: [] }))).toEqual(['facts.json#/facts: must NOT have fewer than 1 items']);
    expect(messages(withFacts({ facts: [{ key: 'home:tax' }] }))).toEqual(['facts.json#/facts/0/why: missing required field "why"']);
    expect(withFacts({ facts: [{ key: 'home:tax', why: 'w'.repeat(201) }] }).ok).toBe(false);
  });
});

function packs(): Record<string, Pack> {
  const meta = (id: string, parentId: string | null, region?: string): Pack['meta'] => ({ id, name: id, country: 'cc', ...(region ? { region } : {}), parentId, currency: 'USD', asOf: '2026-01-01', maintainers: ['fx'], licence: 'CC0-1.0' });
  return {
    cc: { meta: meta('cc', null), facts: { facts: [{ key: 'estate:ltc', why: 'country why' }, { key: 'home:tax', why: 'country why' }] } },
    'cc/rr': { meta: meta('cc/rr', 'cc', 'rr'), facts: { facts: [{ key: 'home:tax', why: 'region why' }] } },
    'cc/rr/city': { meta: meta('cc/rr/city', 'cc/rr', 'rr') },
    'cc/ss': { meta: meta('cc/ss', 'cc', 'ss'), facts: { facts: [{ key: 'home:insurance', why: 'coast why' }] } },
  };
}

describe('resolver.factsFor', () => {
  it('walks the chain, nearest pack winning the why, one entry per key', () => {
    const r = createResolver(packs());
    expect(r.factsFor(['cc/rr/city'])).toEqual([
      { key: 'home:tax', why: 'region why', packId: 'cc/rr' },
      { key: 'estate:ltc', why: 'country why', packId: 'cc' },
    ]);
  });

  it('merges the chains of several locations (a planned move) and de-duplicates by key', () => {
    const r = createResolver(packs());
    expect(r.factsFor(['cc/rr/city', 'cc/ss'])).toEqual([
      { key: 'home:tax', why: 'region why', packId: 'cc/rr' },
      { key: 'estate:ltc', why: 'country why', packId: 'cc' },
      { key: 'home:insurance', why: 'coast why', packId: 'cc/ss' },
    ]);
    expect(r.factsFor(['cc/ss', 'cc/ss'])).toHaveLength(3);
  });

  it('is empty with no locations and fails loudly on an unknown one', () => {
    const r = createResolver(packs());
    expect(r.factsFor([])).toEqual([]);
    expect(() => r.factsFor(['nowhere'])).toThrow(/unknown location "nowhere"/);
  });
});
