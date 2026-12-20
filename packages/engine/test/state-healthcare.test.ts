// Decision 57: every shipped state prices marketplace cover. The fixture household with its own marketplace segments
// (no employer stand-in, no typed premium) projects in each shipped state: the eight HealthCare.gov states price on
// their own statewide area, Nevada and Washington (state exchanges with no public-domain averages) and a state-level
// California location fall back to the national HealthCare.gov average, and the basis says which.
import { describe, expect, it } from 'vitest';
import { shippedPacks } from './fixtures/shipped.js';
import { runProjection, type Plan, usPlan } from '../src/index.js';
import { fixtureHousehold } from './fixtures/household.js';

const packs = shippedPacks('2026-11-07');

function livingIn(loc: string, jurisdiction: string): Plan {
  const plan = fixtureHousehold();
  plan.household.homeLocationId = loc;
  plan.household.taxResidence = jurisdiction;
  // retire early so the pre-65 marketplace years are in the projection
  for (const p of plan.household.people) p.retirement = { year: 2027, month: 1 };
  return plan;
}

function marketplaceRows(plan: Plan) {
  return runProjection(plan, packs, { band: 'expected', startYear: 2026 }).healthcare.filter((h) => h.coverage === 'marketplace');
}

const OWN = ['ak', 'fl', 'nh', 'sd', 'tn', 'tx', 'wy'] as const;

describe('marketplace cover in every shipped state (Decision 57)', () => {
  it.each(OWN)('us/%s prices pre-65 marketplace years on its own statewide area', (st) => {
    const rows = marketplaceRows(livingIn(`us/${st}`, `us-${st}`));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.grossPremium > 0)).toBe(true);
    expect(rows[0]!.basis.some((b) => b.packId === `us/${st}` && b.path.includes(`us-${st}-statewide`))).toBe(true);
  });

  it.each([
    ['us/nv', 'us-nv'],
    ['us/wa', 'us-wa'],
    ['us/ca', 'us-ca'],
  ])('%s falls back to the national HealthCare.gov average', (loc, j) => {
    const rows = marketplaceRows(livingIn(loc, j));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.grossPremium > 0)).toBe(true);
    expect(rows[0]!.basis.some((b) => b.packId === 'us' && b.path.includes('us-statewide'))).toBe(true);
  });

  it('a California city still prices on its own county rating area', () => {
    const rows = marketplaceRows(livingIn('us/ca/san-jose', 'us-ca'));
    expect(rows[0]!.basis.some((b) => b.packId === 'us/ca')).toBe(true);
    expect(rows[0]!.basis.some((b) => b.path.includes('us-statewide'))).toBe(false);
  });

  it('a more expensive state costs more before credits: Wyoming above New Hampshire in 2027', () => {
    const gross = (st: string) => marketplaceRows(livingIn(`us/${st}`, `us-${st}`)).filter((r) => r.year === 2027).reduce((n, r) => n + r.grossPremium, 0);
    expect(gross('wy')).toBeGreaterThan(gross('nh') * 2);
  });
});

// Decision 58: every shipped state prices Medicare-with-supplement years from a pack, with no typed premium. The six
// states with a readable insurance-department rate guide price on their own rates; the four without one fall back to
// the national median of those guides, and the basis names which.
const OWN_SUPPLEMENT = ['ak', 'ca', 'fl', 'nv', 'wa', 'wy'] as const;
const NATIONAL_SUPPLEMENT = ['nh', 'sd', 'tn', 'tx'] as const;

function supplementRows(st: string) {
  const plan = livingIn(`us/${st}`, `us-${st}`);
  return runProjection(plan, packs, { band: 'expected', startYear: 2026 }).healthcare.filter((h) => h.coverage === 'medicare');
}

describe('supplemental rates in every shipped state (Decision 58)', () => {
  it.each(OWN_SUPPLEMENT)('us/%s prices the first supplement year on its own state guide', (st) => {
    const rows = supplementRows(st);
    expect(rows.length).toBeGreaterThan(0);
    const first = rows[0]!;
    const b = first.basis.find((x) => x.path.startsWith('healthcare.supplemental'));
    expect(b?.packId).toBe(`us/${st}`);
    expect(b?.sourceUrl).toMatch(/^https:\/\//);
  });

  it.each(NATIONAL_SUPPLEMENT)('us/%s falls back to the national median of the state guides', (st) => {
    const rows = supplementRows(st);
    const b = rows[0]!.basis.find((x) => x.path.startsWith('healthcare.supplemental'));
    expect(b?.packId).toBe('us');
    expect(b?.source).toContain('Median of the state insurance department');
  });

  it('Nevada past 74 has no state figure and reads the national median instead', () => {
    const rows = supplementRows('nv');
    const born = fixtureHousehold().household.people[0]!.birth.year;
    const late = rows.find((r) => r.personId === 'person-1' && r.year - born >= 80);
    expect(late?.basis.find((x) => x.path.startsWith('healthcare.supplemental'))?.packId).toBe('us');
  });

  it('a supplement costs more in Florida than in Alaska at the same age', () => {
    const first = (st: string) => supplementRows(st).find((r) => r.personId === 'person-1')!;
    const fl = first('fl');
    const ak = first('ak');
    expect(fl.year).toBe(ak.year);
    expect(fl.grossPremium).toBeGreaterThan(ak.grossPremium);
  });
});

// Decision 61: supplemental rates by pricing area. California and Florida price by groups of counties; a location's
// county picks its area, and a location that names no county prices on the area marked rest.
describe('supplemental rates by pricing area (Decision 61)', () => {
  const areaOf = (rows: ReturnType<typeof supplementRows>) => rows[0]!.basis.find((x) => x.path.startsWith('healthcare.supplemental'))!.path.match(/\[([a-z-]+)\]$/)?.[1];

  it('every rate names an area its pack defines, and each pack with areas has exactly one rest area', () => {
    for (const pack of Object.values(packs)) {
      const sup = pack.healthcare?.supplemental;
      if (!sup?.areas) continue;
      const ids = new Set(sup.areas.map((a) => a.id));
      expect(sup.areas.filter((a) => a.rest).length, pack.meta.id).toBe(1);
      for (const r of sup.rates) if (r.areaId !== undefined) expect(ids.has(r.areaId), `${pack.meta.id} ${r.areaId}`).toBe(true);
    }
  });

  it('a state-level California or Florida location prices on the rest of the state', () => {
    expect(areaOf(supplementRows('ca'))).toBe('ca-rest');
    expect(areaOf(supplementRows('fl'))).toBe('fl-rest');
  });

  it('a California city prices on its county\'s area, and Los Angeles County costs more than San Jose', () => {
    // the pack prices marketplace cover for a few California rating areas only; hold the pre-65 years on employer cover
    const employerBefore65 = (plan: Plan) => {
      for (const seg of usPlan(plan).coverage.segments) if (seg.fromAge < 65) Object.assign(seg, { coverage: 'employer', employerPremiumMonthly: 600, tier: undefined });
      return plan;
    };
    const sj = employerBefore65(livingIn('us/ca/san-jose', 'us-ca'));
    const sjRow = runProjection(sj, packs, { band: 'expected', startYear: 2026 }).healthcare.find((h) => h.coverage === 'medicare')!;
    expect(sjRow.basis.some((b) => b.path.endsWith('[ca-rest]'))).toBe(true);
    const base = packs['us/ca/san-jose']!;
    const withLa = { ...packs, 'us/ca/la-test': { ...base, meta: { ...base.meta, id: 'us/ca/la-test', name: 'LA test', county: 'los angeles' } } };
    const la = employerBefore65(livingIn('us/ca/la-test', 'us-ca'));
    const laRow = runProjection(la, withLa, { band: 'expected', startYear: 2026 }).healthcare.find((h) => h.coverage === 'medicare' && h.year === sjRow.year && h.personId === sjRow.personId)!;
    expect(laRow.basis.some((b) => b.path.endsWith('[ca-los-angeles]'))).toBe(true);
    expect(laRow.grossPremium).toBeGreaterThan(sjRow.grossPremium);
  });
});

describe('Florida city packs price on their county (Decision 61)', () => {
  it.each([
    ['us/fl/miami', 'fl-miami-broward'],
    ['us/fl/orlando', 'fl-rest'],
    ['us/fl/tampa', 'fl-rest'],
  ])('%s prices supplements on %s and marketplace years on the Florida statewide area', (loc, area) => {
    const rows = runProjection(livingIn(loc, 'us-fl'), packs, { band: 'expected', startYear: 2026 }).healthcare;
    const med = rows.find((r) => r.coverage === 'medicare')!;
    expect(med.basis.some((b) => b.path.endsWith(`[${area}]`))).toBe(true);
    const mp = rows.find((r) => r.coverage === 'marketplace')!;
    expect(mp.basis.some((b) => b.path.includes('us-fl-statewide'))).toBe(true);
  });

  it('a Miami supplement costs more than an Orlando one at the same age', () => {
    const first = (loc: string) => runProjection(livingIn(loc, 'us-fl'), packs, { band: 'expected', startYear: 2026 }).healthcare.find((r) => r.coverage === 'medicare' && r.personId === 'person-1')!;
    // gross includes Part B and Part D, the same in both; the supplement alone differs by about $133 a month at 65
    expect(first('us/fl/miami').grossPremium - first('us/fl/orlando').grossPremium).toBeGreaterThan(1000);
  });
});
