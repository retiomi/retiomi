// Decision 62: every pack table expires, and an expired table is switched off before the engine sees it.
import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { applyExpiry, checkValidityDates, expiryWarnings, type Pack } from '../src/index.js';
import { loadPackDir } from '../src/node.js';

const pack = (): Pack =>
  ({
    meta: { id: 'x', name: 'X', country: 'us', parentId: null, currency: 'USD', asOf: '2026-01-01', maintainers: ['m'], licence: 'CC0-1.0' },
    prices: { validUntil: '2027-03-31', overall: { value: 1, source: 's', sourceUrl: 'https://a.b', asOf: '2026-01-01', licence: 'CC0-1.0' } },
    healthcare: { validUntil: '2028-01-31', sectionsValidUntil: { medicare: '2027-01-31' }, system: 'medicare', medicare: { premiums: [] }, utilisation: { rows: [] } },
  }) as unknown as Pack;

describe('applyExpiry', () => {
  it('keeps every table on its last day and switches off a section the day after', () => {
    expect(applyExpiry('x', pack(), '2027-01-31').expired).toEqual([]);
    const r = applyExpiry('x', pack(), '2027-02-01');
    expect(r.expired).toEqual([{ packId: 'x', file: 'healthcare.json', section: 'medicare', validUntil: '2027-01-31' }]);
    expect(r.pack.healthcare && 'medicare' in r.pack.healthcare).toBe(false);
    expect(r.pack.healthcare?.utilisation).toBeDefined();
    expect(r.pack.prices).toBeDefined();
  });

  it('switches off a whole file past its validUntil, and leaves the input untouched', () => {
    const p = pack();
    const r = applyExpiry('x', p, '2027-04-01');
    expect(r.pack.prices).toBeUndefined();
    expect(r.expired.map((e) => e.file)).toEqual(['prices.json', 'healthcare.json']);
    expect(p.prices).toBeDefined();
    expect(p.healthcare && 'medicare' in p.healthcare).toBe(true);
  });
});

describe('the dates themselves', () => {
  it('refuse a file valid more than 36 months past the pack asOf, a section outliving its file, and an unknown section', () => {
    const issues = checkValidityDates(
      { prices: { validUntil: '2029-02-01' }, healthcare: { validUntil: '2027-01-31', sectionsValidUntil: { medicare: '2027-06-30', marketplace: '2026-12-31' }, medicare: {} } },
      '2026-01-01',
    );
    expect(issues.map((i) => `${i.file}#${i.path}`)).toEqual(['prices.json#/validUntil', 'healthcare.json#/sectionsValidUntil/medicare', 'healthcare.json#/sectionsValidUntil/marketplace']);
  });

  it('warn 60 days ahead and once expired, never as errors', () => {
    expect(expiryWarnings('x', pack(), '2026-11-01')).toEqual([]);
    expect(expiryWarnings('x', pack(), '2026-12-02').map((w) => w.message)).toEqual(['expires on 2027-01-31: refresh it from the publisher\'s next edition']);
    expect(expiryWarnings('x', pack(), '2027-02-01').map((w) => w.message)).toEqual(['expires on 2027-03-31: refresh it from the publisher\'s next edition', 'expired on 2027-01-31: switched off; the chain is read instead']);
  });
});

describe('the shipped packs over time', () => {
  const ROOT = fileURLToPath(new URL('../../../packs/', import.meta.url));
  it('carry a validUntil on every data file and switch nothing off today', () => {
    const r = loadPackDir(ROOT, { now: '2026-11-07' });
    expect(r.expired).toEqual([]);
  });

  it('switch off national Medicare in February 2027 and the supplement rates in April, and load without error', () => {
    const feb = loadPackDir(ROOT, { now: '2027-02-15' });
    expect(feb.expired).toContainEqual({ packId: 'us', file: 'healthcare.json', section: 'medicare', validUntil: '2027-01-31' });
    expect(feb.packs['us']!.healthcare && 'medicare' in feb.packs['us']!.healthcare).toBe(false);
    const apr = loadPackDir(ROOT, { now: '2027-04-15' });
    expect(apr.expired.filter((e) => e.section === 'supplemental' || (e.file === 'healthcare.json' && e.section === undefined)).map((e) => e.packId).sort()).toEqual(['us', 'us/ak', 'us/ca', 'us/fl', 'us/nv', 'us/wa', 'us/wy']);
    expect(apr.report.warnings.some((w) => /expired on 2027-03-31/.test(w.message))).toBe(true);
  });
});
