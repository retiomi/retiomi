// The shipped no-income-tax state packs load through the node loader like any other pack, declare their own tax
// jurisdiction, and the resolver finds a subnational table for each one: the engine's taxRulesFor and the web app's
// Taxed-in control (every pack.meta.taxJurisdiction) both read exactly this.
import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { createResolver, type FilingStatus } from '../src/index.js';
import { loadPackDir } from '../src/node.js';

const PACKS_ROOT = fileURLToPath(new URL('../../../packs/', import.meta.url));
const NOW = '2026-11-06';
const STATES = ['ak', 'fl', 'nv', 'nh', 'sd', 'tn', 'tx', 'wy'] as const;
const FILING: FilingStatus[] = ['single', 'marriedJoint', 'marriedSeparate', 'headOfHousehold'];

const { packs, report } = loadPackDir(PACKS_ROOT, { now: NOW });
const resolver = createResolver(packs);

describe('shipped state packs with no income tax', () => {
  it('load with no errors alongside the existing packs', () => {
    expect(report.ok).toBe(true);
    expect(Object.keys(packs).sort()).toEqual(['us', ...STATES.map((s) => `us/${s}`), 'us/ca', 'us/ca/fremont', 'us/ca/san-jose', 'us/ca/sf-bay-area', 'us/fl/miami', 'us/fl/orlando', 'us/fl/tampa', 'us/wa'].sort());
  });

  it.each(STATES)('us/%s declares us-%s, inherits the national layer from us, and the resolver finds its table', (st) => {
    const pack = packs[`us/${st}`]!;
    expect(pack.meta.parentId).toBe('us');
    expect(pack.meta.region).toBe(st);
    expect(pack.meta.taxJurisdiction).toBe(`us-${st}`);
    expect(resolver.chain(`us/${st}`)).toEqual([`us/${st}`, 'us']);
    expect(resolver.taxJurisdiction(`us/${st}`)).toBe(`us-${st}`);
    expect(resolver.nationalTaxJurisdiction(`us/${st}`)).toBe('us');
    const found = resolver.taxes(`us-${st}`);
    expect(found).toBeDefined();
    expect(found!.basis.packId).toBe(`us/${st}`);
    expect(found!.basis.level).toBe('region');
    const file = found!.value;
    expect(file.level).toBe('subnational');
    expect(file.indexBracketsAfterLastYear).toBe(false);
    expect(file.years.map((y) => y.year)).toEqual([2026]);
    const year = file.years[0]!;
    for (const f of FILING) {
      expect(year.brackets[f]).toEqual([{ upTo: null, rate: 0 }]);
      expect(year.standardDeduction[f]).toBe(0);
    }
    expect(year.socialSecurityBenefits).toBe('exempt');
    expect(year.retirementIncome).toBe('exempt');
    expect(year.capitalGainsBrackets).toBeUndefined();
    expect(year.earlyWithdrawalPenaltyPct).toBeUndefined();
    expect(year.sourceUrl.startsWith('https://')).toBe(true);
  });

  it('every pack that declares a tax jurisdiction also carries the table for it, so the Taxed-in list never names a jurisdiction the engine cannot find', () => {
    const declared = [...new Set(Object.values(packs).map((p) => p.meta.taxJurisdiction).filter((j): j is string => typeof j === 'string'))];
    expect(declared.sort()).toEqual(['us', 'us-ca', 'us-wa', ...STATES.map((s) => `us-${s}`)].sort());
    for (const j of declared) expect(resolver.taxes(j)?.value.jurisdiction).toBe(j);
  });
});
