// Loader tests: criterion 3 (broken parentId fails the check), 4a (bad fixtures fail to load with the same message
// as pack-check, naming the path). Node loader over the fixture directories; no network.
import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { PackLoadError, buildPackSet } from '../src/index.js';
import { loadPackDir, readPackFiles } from '../src/node.js';

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const NOW = '2026-11-02';

function loadError(dir: string): PackLoadError {
  try {
    loadPackDir(dir, { now: NOW });
  } catch (e) {
    expect(e).toBeInstanceOf(PackLoadError);
    return e as PackLoadError;
  }
  throw new Error(`expected ${dir} to fail to load`);
}

describe('loadPackDir', () => {
  it('loads the good chain, assembles each pack and reports no warnings', () => {
    const { packs, report } = loadPackDir(join(FIXTURES, 'good'), { now: NOW });
    expect(Object.keys(packs).sort()).toEqual(['fx', 'fx/r1', 'fx/r1/city']);
    expect(report.ok).toBe(true);
    expect(report.warnings).toEqual([]);
    expect(packs['fx']!.meta.parentId).toBeNull();
    expect(packs['fx/r1/city']!.meta.parentId).toBe('fx/r1');
    expect(packs['fx/r1/city']!.prices?.groceries?.value).toBe(1.45);
    expect(packs['fx/r1/city']!.taxes).toBeUndefined();
    expect(packs['fx']!.socialInsurance?.earliestClaimAge).toBe(62);
    expect(packs['fx']!.returns?.presets[0]?.id).toBe('equity-80');
  });

  it('ignores .md files and refuses any other extension naming the path', () => {
    expect(() => loadPackDir(join(FIXTURES, 'bad/non-json'), { now: NOW })).toThrow(/bad\/non-json\/fx\/evil\.js: only \.json and \.md files are allowed/);
    expect(() => readPackFiles(join(FIXTURES, 'bad/non-json/fx'))).toThrow(/evil\.js/);
  });

  it('fails on a broken parentId naming the pack and path', () => {
    const err = loadError(join(FIXTURES, 'bad/broken-parent'));
    expect(err.message).toMatch(/fx\/r1\/pack\.json#\/parentId: parentId must be the id's path prefix "fx"/);
  });

  it('fails when a parent is not in the loaded set', () => {
    const only = { id: 'fx/r1', files: readPackFiles(join(FIXTURES, 'good/fx/r1')) };
    expect(() => buildPackSet([only], { now: NOW })).toThrow(/fx\/r1\/pack\.json#\/parentId: parentId "fx" does not resolve to a loaded pack/);
  });

  it('fails when the directory path and the id disagree', () => {
    const err = loadError(join(FIXTURES, 'bad/id-path-mismatch'));
    expect(err.message).toMatch(/fx\/pack\.json#\/id: id "fy" does not match its location "fx"/);
  });

  it.each([
    ['missing-source', 'fx/prices.json#/groceries/source: missing required field "source"'],
    ['missing-asof', 'fx/prices.json#/dining/asOf: missing required field "asOf"'],
    ['bad-licence', 'fx/prices.json#/overall/licence: licence "commercial-cost-index-terms" is not on the allowlist'],
    ['index-band', 'fx/prices.json#/groceries/value: must be <= 5 (outside the sanity band)'],
    ['http-url', 'fx/prices.json#/groceries/sourceUrl: URL must use https'],
    ['javascript-url', 'fx/prices.json#/groceries/note: URL must use https'],
    ['bidi', 'fx/pack.json#/name: contains a control, bidirectional-override or zero-width character (U+202E)'],
    ['unknown-field', 'fx/prices.json#/groceries/confidence: unknown field "confidence"'],
    ['deep', 'nesting deeper than 12 levels'],
    ['instruction-text', 'fx/prices.json#/groceries/source: text reads as an instruction to an assistant'],
    ['placeholder', 'fx/prices.json#/groceries/sourceUrl: sourceUrl is a placeholder'],
    ['invalid-json', 'fx/prices.json: invalid JSON'],
  ])('refuses to load the %s fixture with the message naming the path', (name, expected) => {
    const err = loadError(join(FIXTURES, 'bad', name));
    expect(err.message).toContain(expected);
    expect(err.report.ok).toBe(false);
    expect(err.report.errors.every((e) => e.file.startsWith('fx/'))).toBe(true);
  });

  it('loads a stale pack but carries the warning in the report', () => {
    const { packs, report } = loadPackDir(join(FIXTURES, 'bad/stale'), { now: NOW });
    expect(Object.keys(packs)).toEqual(['fx']);
    expect(report.warnings).toEqual([expect.objectContaining({ file: 'fx/prices.json', path: '/groceries/asOf' })]);
  });

  it('rejects pack files in a directory without pack.json', () => {
    expect(() => loadPackDir(join(FIXTURES, 'bad/orphan-json'), { now: NOW })).toThrow(/bad\/orphan-json\/fx\/prices\.json: pack files found in a directory with no pack\.json/);
    expect(() => buildPackSet([{ id: 'fx', files: { 'prices.json': '{}' } }], { now: NOW })).toThrow(/fx\/pack\.json: pack\.json is required/);
  });
});
