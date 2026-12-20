// Criterion 3: a value missing from the city pack resolves from region, then country; the basis names the level
// used; a broken parentId fails; plan overrides win and show as level "override".

import { describe, expect, it } from 'vitest';
import { createResolver, PackValueMissingError, UnknownLocationError, type Pack, type Sourced } from '../src/index.js';

function s(value: number, asOf = '2026-01-01'): Sourced {
  return { value, source: 'Synthetic fixture', sourceUrl: 'https://example.invalid/x', asOf, licence: 'CC0-1.0' };
}

function packs(): Record<string, Pack> {
  return {
    cc: {
      meta: { id: 'cc', name: 'Country', country: 'cc', parentId: null, currency: 'USD', asOf: '2026-01-01', maintainers: ['fx'], licence: 'CC0-1.0', taxJurisdiction: 'cc' },
      prices: { groceries: s(1), dining: s(1), utilities: s(1), overall: s(1) },
      taxes: { jurisdiction: 'cc', level: 'national', indexBracketsAfterLastYear: true, years: [] },
      inflation: { livedPreset: { general: s(4), food: s(4.5) }, official: s(3) },
    },
    'cc/rr': {
      meta: { id: 'cc/rr', name: 'Region', country: 'cc', region: 'rr', parentId: 'cc', currency: 'USD', asOf: '2026-02-01', maintainers: ['fx'], licence: 'CC0-1.0', taxJurisdiction: 'cc-rr' },
      prices: { groceries: s(1.2, '2026-02-01'), dining: s(1.25, '2026-02-01') },
      taxes: { jurisdiction: 'cc-rr', level: 'subnational', indexBracketsAfterLastYear: true, years: [] },
    },
    'cc/rr/city': {
      meta: { id: 'cc/rr/city', name: 'City', country: 'cc', region: 'rr', parentId: 'cc/rr', currency: 'USD', asOf: '2026-03-01', maintainers: ['fx'], licence: 'CC0-1.0', county: 'somewhere' },
      prices: { groceries: s(1.3, '2026-03-01') },
    },
    'cc/broken': {
      meta: { id: 'cc/broken', name: 'Broken', country: 'cc', parentId: 'cc/missing', currency: 'USD', asOf: '2026-01-01', maintainers: ['fx'], licence: 'CC0-1.0' },
    },
  };
}

describe('createResolver', () => {
  it('walks city -> region -> country and names the level that answered', () => {
    const r = createResolver(packs());
    expect(r.chain('cc/rr/city')).toEqual(['cc/rr/city', 'cc/rr', 'cc']);
    const groceries = r.priceIndex('cc/rr/city', 'groceries');
    expect(groceries?.value).toBe(1.3);
    expect(groceries?.basis).toMatchObject({ packId: 'cc/rr/city', level: 'city', asOf: '2026-03-01', path: 'prices.groceries' });
    const dining = r.priceIndex('cc/rr/city', 'dining');
    expect(dining?.value).toBe(1.25);
    expect(dining?.basis.level).toBe('region');
    expect(dining?.basis.packId).toBe('cc/rr');
    const utilities = r.priceIndex('cc/rr/city', 'utilities');
    expect(utilities?.value).toBe(1);
    expect(utilities?.basis.level).toBe('country');
    expect(utilities?.basis.asOf).toBe('2026-01-01');
    expect(utilities?.basis.source).toBe('Synthetic fixture');
  });

  it('returns undefined when no level has the value and require() throws naming location and path', () => {
    const r = createResolver(packs());
    expect(r.priceIndex('cc/rr/city', 'leisure')).toBeUndefined();
    expect(() => r.require('cc/rr/city', 'prices.leisure')).toThrow(PackValueMissingError);
    try {
      r.require('cc/rr/city', 'prices.leisure');
    } catch (e) {
      const err = e as PackValueMissingError;
      expect(err.name).toBe('PackValueMissingError');
      expect(err.message).toContain('prices.leisure');
      expect(err.message).toContain('cc/rr/city');
      expect(err.chain).toEqual(['cc/rr/city', 'cc/rr', 'cc']);
    }
  });

  it('fails loudly on a broken parentId and on an unknown location', () => {
    const r = createResolver(packs());
    expect(() => r.chain('cc/broken')).toThrow(UnknownLocationError);
    expect(() => r.chain('cc/broken')).toThrow(/cc\/missing/);
    expect(() => r.resolve('nowhere', 'prices.groceries')).toThrow(/unknown location "nowhere"/);
  });

  it('plan overrides take precedence and show as level "override"', () => {
    const r = createResolver(packs(), [{ locationId: 'cc/rr/city', path: 'prices.groceries', value: 0.9 }]);
    const g = r.priceIndex('cc/rr/city', 'groceries');
    expect(g?.value).toBe(0.9);
    expect(g?.basis.level).toBe('override');
    // An override on a parent in the chain also applies to the child.
    const r2 = createResolver(packs(), [{ locationId: 'cc', path: 'prices.utilities', value: 2 }]);
    expect(r2.priceIndex('cc/rr/city', 'utilities')?.value).toBe(2);
    expect(r2.priceIndex('cc/rr/city', 'utilities')?.basis.packId).toBe('cc');
  });

  it('reads dotted and bracket paths, unwraps Sourced leaves, and resolves whole sections', () => {
    const r = createResolver(packs());
    expect(r.resolve<number>('cc/rr/city', 'inflation.livedPreset.food')?.value).toBe(4.5);
    expect(r.resolve<number>('cc/rr/city', 'inflation["livedPreset"]["food"]')?.value).toBe(4.5);
    expect(r.inflationLived('cc/rr/city')?.value).toEqual({ general: 4, food: 4.5 });
    expect(r.inflationOfficial('cc/rr/city')?.value).toBe(3);
    expect(r.taxes('cc-rr')?.basis.level).toBe('region');
    expect(r.taxes('cc')?.basis.level).toBe('country');
    expect(r.taxes('nope')).toBeUndefined();
    expect(r.taxJurisdiction('cc/rr/city')).toBe('cc-rr');
    expect(r.nationalTaxJurisdiction('cc/rr/city')).toBe('cc');
    expect(r.meta('cc/rr/city').county).toBe('somewhere');
    expect(r.meta('cc/rr/city').taxJurisdiction).toBe('cc-rr');
  });
});
