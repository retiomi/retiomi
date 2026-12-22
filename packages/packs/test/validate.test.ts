// Spec acceptance criteria 3 (broken parentId), 4 (provenance, licence, sanity band name the path), 4a (safety rules),
// and Decision 14 (staleness warning after 24 months). Fixtures live under ./fixtures; each bad case is one defect.
import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { FILE_KINDS, FILE_NAMES, fileKindFor, schemaFor, validatePack, type ValidationIssue, type ValidationReport } from '../src/index.js';
import { readPackFiles } from '../src/node.js';

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const NOW = '2026-11-02';
const bad = (name: string, sub = 'fx') => readPackFiles(join(FIXTURES, 'bad', name, sub));
const good = (sub: string) => readPackFiles(join(FIXTURES, 'good', sub));

const matches = (actual: string, expected: string | RegExp): boolean => (typeof expected === 'string' ? actual.includes(expected) : expected.test(actual));

function expectError(report: ValidationReport, file: string, path: string | RegExp, messagePart: string | RegExp): ValidationIssue {
  const hit = report.errors.find((e) => e.file === file && (typeof path === 'string' ? e.path === path : path.test(e.path)) && matches(e.message, messagePart));
  expect(hit, `expected an error on ${file}#${path} matching ${String(messagePart)}; got:\n${report.errors.map((e) => `${e.file}#${e.path}: ${e.message}`).join('\n')}`).toBeDefined();
  expect(report.ok).toBe(false);
  return hit!;
}

describe('schemas', () => {
  it('has a closed schema for every file kind and a file name for each', () => {
    for (const kind of FILE_KINDS) {
      const schema = schemaFor(kind);
      expect(schema['additionalProperties']).toBe(false);
      expect(fileKindFor(FILE_NAMES[kind])).toBe(kind);
    }
    expect(fileKindFor('notes.json')).toBeUndefined();
  });

  it('nests additionalProperties:false on every object in every schema', () => {
    const open: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (typeof node !== 'object' || node === null) return;
      const rec = node as Record<string, unknown>;
      if (rec['type'] === 'object' && rec['additionalProperties'] !== false) open.push(path);
      for (const [k, v] of Object.entries(rec)) walk(v, `${path}/${k}`);
    };
    for (const kind of FILE_KINDS) walk(schemaFor(kind), kind);
    expect(open).toEqual([]);
  });
});

describe('validatePack: good packs', () => {
  it.each(['fx', 'fx/r1', 'fx/r1/city'])('accepts the synthetic %s pack with no errors or warnings', (id) => {
    const report = validatePack(good(id), { now: NOW, expectedId: id });
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('accepts already-parsed objects as well as raw text', () => {
    const files = Object.fromEntries(Object.entries(good('fx')).map(([k, v]) => [k, JSON.parse(v as string)]));
    expect(validatePack(files, { now: NOW }).ok).toBe(true);
  });

  it('refuses a now that is not an ISO date instead of guessing', () => {
    expect(() => validatePack(good('fx'), { now: 'today' })).toThrow(/options.now/);
  });
});

describe('validatePack: provenance and bands (criterion 4)', () => {
  it('names the leaf missing source', () => {
    expectError(validatePack(bad('missing-source'), { now: NOW }), 'prices.json', '/groceries/source', 'missing required field "source"');
  });
  it('names the leaf missing asOf', () => {
    expectError(validatePack(bad('missing-asof'), { now: NOW }), 'prices.json', '/dining/asOf', 'missing required field "asOf"');
  });
  it('rejects a licence outside the allowlist (a commercial index) naming the row', () => {
    const report = validatePack(bad('bad-licence'), { now: NOW });
    expectError(report, 'prices.json', '/overall/licence', /allowlist/);
  });
  it('rejects a price index outside the 0.2 to 5 band', () => {
    expectError(validatePack(bad('index-band'), { now: NOW }), 'prices.json', '/groceries/value', /sanity band/);
  });
  it('rejects an empty source', () => {
    expectError(validatePack(bad('empty-source'), { now: NOW }), 'prices.json', '/groceries/source', /must not be empty/);
  });
  it('rejects placeholder provenance so an unfilled template cannot merge', () => {
    const report = validatePack(bad('placeholder'), { now: NOW });
    expectError(report, 'prices.json', '/groceries/source', /placeholder/);
    expectError(report, 'prices.json', '/groceries/sourceUrl', /placeholder/);
  });
});

describe('validatePack: parent chain (criterion 3)', () => {
  it('rejects a parentId that is not the id prefix', () => {
    expectError(validatePack(bad('broken-parent', 'fx/r1'), { now: NOW }), 'pack.json', '/parentId', 'must be the id\'s path prefix "fx"');
    expectError(validatePack(bad('wrong-prefix-parent', 'fx/r1/city'), { now: NOW }), 'pack.json', '/parentId', 'path prefix "fx/r1"');
  });
  it('requires null parentId on a country pack', () => {
    const files = good('fx');
    files['pack.json'] = JSON.stringify({ ...JSON.parse(files['pack.json'] as string), parentId: 'fx' });
    expectError(validatePack(files, { now: NOW }), 'pack.json', '/parentId', /country pack .* must have parentId null/);
  });
  it('rejects an id that does not match the expected location', () => {
    expectError(validatePack(bad('id-path-mismatch'), { now: NOW, expectedId: 'fx' }), 'pack.json', '/id', 'does not match its location "fx"');
  });
  it('requires pack.json', () => {
    const files = good('fx');
    delete files['pack.json'];
    expectError(validatePack(files, { now: NOW }), 'pack.json', '', 'pack.json is required');
  });
});

describe('validatePack: safety rules (criterion 4a, Decision 40)', () => {
  it('rejects an http URL naming the field', () => {
    expectError(validatePack(bad('http-url'), { now: NOW }), 'prices.json', '/groceries/sourceUrl', /https/);
  });
  it('rejects a javascript: URL in a free-text field', () => {
    expectError(validatePack(bad('javascript-url'), { now: NOW }), 'prices.json', '/groceries/note', /https/);
  });
  it('rejects a bidirectional-override character in a name', () => {
    expectError(validatePack(bad('bidi'), { now: NOW }), 'pack.json', '/name', 'U+202E');
  });
  it.each([
    ['\u0007', 'U+0007'],
    ['​', 'U+200B'],
    ['﻿', 'U+FEFF'],
    ['⁦', 'U+2066'],
  ])('rejects the hidden character %s in a value and in a key', (ch, code) => {
    const files = good('fx');
    const prices = JSON.parse(files['prices.json'] as string) as Record<string, Record<string, unknown>>;
    prices['groceries']!['note'] = `fine${ch}text`;
    prices[`groceries${ch}`] = prices['dining']!;
    files['prices.json'] = JSON.stringify(prices);
    const report = validatePack(files, { now: NOW });
    expectError(report, 'prices.json', '/groceries/note', code);
    expectError(report, 'prices.json', `/groceries${ch}`, code);
  });
  it('rejects a field not in the schema', () => {
    expectError(validatePack(bad('unknown-field'), { now: NOW }), 'prices.json', '/groceries/confidence', 'unknown field "confidence"');
  });
  it('rejects a healthcare file that still carries the removed rating table, as a table and as an expiry date (healthcare by expense, section H3)', () => {
    const row = (annualOop: number) => ({ value: annualOop, source: 'National survey', sourceUrl: 'https://example.gov/survey', asOf: '2026-01-01', licence: 'public-domain-us-gov' });
    const withTable = good('fx');
    const hc = JSON.parse(withTable['healthcare.json'] as string) as Record<string, unknown>;
    // each age group still carries its source, link and date
    for (const r of (hc['typicalOop'] as { rows: { annualOop: Record<string, unknown> }[] }).rows) expect(Object.keys(r.annualOop)).toEqual(expect.arrayContaining(['value', 'source', 'sourceUrl', 'asOf']));
    expect(validatePack(withTable, { now: NOW }).errors).toEqual([]);
    hc['utilisation'] = { rows: [{ band: 'good', annualOopExpected: row(862) }] };
    withTable['healthcare.json'] = JSON.stringify(hc);
    expectError(validatePack(withTable, { now: NOW }), 'healthcare.json', '/utilisation', 'unknown field "utilisation"');
    const withDate = good('fx');
    const dated = JSON.parse(withDate['healthcare.json'] as string) as { sectionsValidUntil?: Record<string, string> };
    dated.sectionsValidUntil = { ...dated.sectionsValidUntil, utilisation: '2027-01-01' };
    withDate['healthcare.json'] = JSON.stringify(dated);
    expect(validatePack(withDate, { now: NOW }).errors.some((e) => e.file === 'healthcare.json' && /utilisation/.test(`${e.path} ${e.message}`))).toBe(true);
  });
  it('rejects a Medicaid fact that says expanded with no limit, and one with a field not in the schema (Decision 92)', () => {
    expectError(validatePack(bad('medicaid-no-limit'), { now: NOW }), 'healthcare.json', '/medicaid/adultLimitFplPct', 'missing required field "adultLimitFplPct"');
    expectError(validatePack(bad('medicaid-unknown-field'), { now: NOW }), 'healthcare.json', '/medicaid/workRequirement', 'unknown field "workRequirement"');
  });
  it('accepts a state pack whose subsidy carries only its own guideline rows, and refuses a malformed guideline (Decision 98)', () => {
    const withFpl = (fpl: Record<string, unknown>) => {
      const files = good('fx/r1');
      const hc = JSON.parse(files['healthcare.json'] as string) as Record<string, unknown>;
      files['healthcare.json'] = JSON.stringify({ ...hc, subsidy: { fpl } });
      return files;
    };
    const fpl = { rows: [{ year: 2026, base: 19_950, perAdditionalPerson: 7_100 }], source: 'Fixture guideline notice', sourceUrl: 'https://fixture.invalid/guideline', licence: 'public-domain-us-gov' };
    const ok = validatePack(withFpl(fpl), { now: NOW, expectedId: 'fx/r1' });
    expect(ok.errors).toEqual([]);
    const { source, ...noSource } = fpl;
    void source;
    expectError(validatePack(withFpl(noSource), { now: NOW, expectedId: 'fx/r1' }), 'healthcare.json', '/subsidy/fpl/source', 'missing required field "source"');
  });
  it('rejects an object nested deeper than 12 levels and a 200-deep one', () => {
    expectError(validatePack(bad('deep'), { now: NOW }), 'prices.json', /^\/deep(\/nested){11}$/, 'deeper than 12');
    let v: unknown = 1;
    for (let i = 0; i < 200; i++) v = { n: v };
    const files = { ...good('fx'), 'ltc.json': JSON.stringify({ homeCareMonthly: v }) };
    const report = validatePack(files, { now: NOW });
    expectError(report, 'ltc.json', /^\/homeCareMonthly(\/n){11}$/, 'deeper than 12');
  });
  it('rejects a source title that reads as an instruction to an assistant', () => {
    expectError(validatePack(bad('instruction-text'), { now: NOW }), 'prices.json', '/groceries/source', /instruction to an assistant/);
    expectError(validatePack(bad('role-prefix'), { now: NOW }), 'pack.json', '/name', /instruction to an assistant/);
  });
  it('rejects a file over 2 MB', () => {
    const files = { ...good('fx'), 'ltc.json': JSON.stringify({ homeCareMonthly: { value: 1, source: 'x'.repeat(2 * 1024 * 1024 + 10), sourceUrl: 'https://fixture.invalid/a', asOf: NOW, licence: 'CC0-1.0' } }) };
    expectError(validatePack(files, { now: NOW }), 'ltc.json', '', /exceeds the 2097152 byte limit/);
  });
  it('rejects a file that is not valid JSON', () => {
    expectError(validatePack(bad('invalid-json'), { now: NOW }), 'prices.json', '', /invalid JSON/);
  });
  it('rejects a file name that is not one of the nine pack files', () => {
    expectError(validatePack({ ...good('fx'), 'extra.json': '{}' }, { now: NOW }), 'extra.json', '', /not a pack file/);
  });
  it('rejects a taxes.json jurisdiction that disagrees with pack.json', () => {
    const files = good('fx');
    files['taxes.json'] = JSON.stringify({ ...JSON.parse(files['taxes.json'] as string), jurisdiction: 'fy' });
    expectError(validatePack(files, { now: NOW }), 'taxes.json', '/jurisdiction', 'does not match pack.json taxJurisdiction "fx"');
  });
  it('accepts the shipped Additional Medicare Tax field and refuses an unknown key inside it (#21)', () => {
    const files = readPackFiles(fileURLToPath(new URL('../../../packs/us/', import.meta.url)));
    const taxes = JSON.parse(files['taxes.json'] as string) as { years: Array<{ year: number; additionalMedicareTax?: Record<string, unknown> }> };
    const y2026 = taxes.years.find((y) => y.year === 2026)!;
    expect(y2026.additionalMedicareTax).toEqual({ rate: 0.9, threshold: { single: 200_000, marriedJoint: 250_000, marriedSeparate: 125_000, headOfHousehold: 200_000 } });
    expect(validatePack(files, { now: NOW, expectedId: 'us' }).errors).toEqual([]);
    y2026.additionalMedicareTax = { ...y2026.additionalMedicareTax, indexed: true };
    const i = taxes.years.indexOf(y2026);
    expectError(validatePack({ ...files, 'taxes.json': JSON.stringify(taxes) }, { now: NOW, expectedId: 'us' }), 'taxes.json', `/years/${i}/additionalMedicareTax/indexed`, 'unknown field');
  });
});

describe('validatePack: staleness (Decision 14)', () => {
  it('warns, without failing, when an asOf is older than 24 months relative to now', () => {
    const report = validatePack(bad('stale'), { now: NOW });
    expect(report.ok).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([expect.objectContaining({ file: 'prices.json', path: '/groceries/asOf', message: expect.stringMatching(/older than 24 months as of 2026-11-02/) })]);
  });
  it('does not warn at exactly 24 months and honours a custom threshold', () => {
    const files = bad('stale'); // groceries asOf 2023-01-15
    expect(validatePack(files, { now: '2025-01-15' }).warnings).toEqual([]); // exactly 24 whole months
    expect(validatePack(files, { now: '2025-02-15' }).warnings).toHaveLength(1); // 25 months
    expect(validatePack(files, { now: NOW, staleAfterMonths: 60 }).warnings).toEqual([]);
  });
  it('never reads the clock: the same input gives the same answer for any now', () => {
    expect(validatePack(good('fx'), { now: '2090-01-01' }).warnings.length).toBeGreaterThan(0);
    expect(validatePack(good('fx'), { now: '2026-06-01' }).warnings).toEqual([]);
  });
});

describe('packs/_template', () => {
  it('is rejected, and only because of its placeholders', () => {
    const template = readPackFiles(fileURLToPath(new URL('../../../packs/_template/', import.meta.url)));
    expect(Object.keys(template).sort()).toEqual(FILE_KINDS.map((k) => FILE_NAMES[k]).sort());
    const report = validatePack(template, { now: NOW });
    expect(report.ok).toBe(false);
    const notPlaceholder = report.errors.filter((e) => !/placeholder/i.test(e.message));
    expect(notPlaceholder, `template errors other than placeholders:\n${notPlaceholder.map((e) => `${e.file}#${e.path}: ${e.message}`).join('\n')}`).toEqual([]);
    expect(report.errors.some((e) => e.path === '/groceries/source')).toBe(true);
  });

  it('matches the template README file list', () => {
    const readme = readFileSync(fileURLToPath(new URL('../../../packs/_template/README.md', import.meta.url)), 'utf8');
    for (const kind of FILE_KINDS) expect(readme).toContain(FILE_NAMES[kind]);
  });
});

describe('payroll tax section (Decision 101)', () => {
  const shipped = () => readPackFiles(fileURLToPath(new URL('../../../packs/us/', import.meta.url)));
  it('the shipped national pack validates with it', () => {
    expect(validatePack(shipped(), { now: NOW }).errors).toEqual([]);
  });
  it('refuses a rate given as text, naming the path', () => {
    const files = shipped();
    files['taxes.json'] = (files['taxes.json'] as string).replace('"socialSecurityRatePct": 6.2,', '"socialSecurityRatePct": "6.2",');
    expectError(validatePack(files, { now: NOW }), 'taxes.json', /payrollTax\/socialSecurityRatePct$/, /number/);
  });
});
