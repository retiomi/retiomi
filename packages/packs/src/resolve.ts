// Fallback resolver: walks a location's pack chain (city -> region -> country) and reports which level answered.
// Spec: docs/retirement-planner-spec.md D2 ("The engine resolves a value by walking the chain and records which
// level answered"), criterion 3. Plan-level overrides take precedence and show as basis level "override".
// There are no global defaults in phase 1: when nothing in the chain has the value, resolve() returns undefined and
// require() throws PackValueMissingError naming the location and path. Callers never substitute a silent default.

import type {
  Basis,
  HealthcareFile,
  HousingFile,
  InflationCategory,
  LtcFile,
  Pack,
  PriceCategory,
  Resolved,
  ResolvedRegionFact,
  ReturnsFile,
  SocialInsuranceRules,
  Sourced,
  TaxesFile,
} from './types.js';

export interface PackOverride {
  locationId: string;
  path: string;
  value: number;
}

export class PackValueMissingError extends Error {
  readonly locationId: string;
  readonly path: string;
  readonly chain: readonly string[];
  constructor(locationId: string, path: string, chain: readonly string[]) {
    super(`pack value missing: "${path}" not found for location "${locationId}" (searched ${chain.join(' -> ')})`);
    this.name = 'PackValueMissingError';
    this.locationId = locationId;
    this.path = path;
    this.chain = chain;
  }
}

export class UnknownLocationError extends Error {
  readonly locationId: string;
  constructor(locationId: string, context: string) {
    super(`unknown location "${locationId}": ${context}`);
    this.name = 'UnknownLocationError';
    this.locationId = locationId;
  }
}

export interface Resolver {
  /** Pack ids from the location itself up to its country pack. Throws UnknownLocationError on a broken chain. */
  chain(locationId: string): string[];
  /** Raw node at a dotted/bracket path, Sourced leaves unwrapped to their value. undefined when no level has it. */
  resolve<T>(locationId: string, path: string): Resolved<T> | undefined;
  /** resolve() that throws PackValueMissingError instead of returning undefined. */
  require<T>(locationId: string, path: string): Resolved<T>;
  /** Tax table by jurisdiction id ("us", "us-ca"); searches every loaded pack. undefined when none carries it. */
  taxes(jurisdiction: string): Resolved<TaxesFile> | undefined;
  socialInsurance(locationId: string): Resolved<SocialInsuranceRules> | undefined;
  priceIndex(locationId: string, category: PriceCategory): Resolved<number> | undefined;
  inflationLived(locationId: string): Resolved<Partial<Record<InflationCategory, number>>> | undefined;
  inflationOfficial(locationId: string): Resolved<number> | undefined;
  healthcare(locationId: string): Resolved<HealthcareFile> | undefined;
  housing(locationId: string): Resolved<HousingFile> | undefined;
  ltc(locationId: string): Resolved<LtcFile> | undefined;
  returns(locationId: string): Resolved<ReturnsFile> | undefined;
  /** The pack's own metadata (county, currency, taxJurisdiction) walking the chain for inherited fields. */
  meta(locationId: string): Pack['meta'];
  /** Nearest declared tax jurisdiction in the chain (city inherits from region, region from country). */
  taxJurisdiction(locationId: string): string | undefined;
  /** The country pack's tax jurisdiction for this location (the national layer). */
  nationalTaxJurisdiction(locationId: string): string | undefined;
  /** Facts switched on by any pack in the chain of any of these locations, one entry per key; the nearest pack's why wins. */
  factsFor(locationIds: readonly string[]): ResolvedRegionFact[];
}

const PATH_TOKEN = /[^.[\]]+/g;

export function splitPath(path: string): string[] {
  const tokens = path.match(PATH_TOKEN)?.map((t) => t.replace(/^["']|["']$/g, ''));
  if (!tokens || tokens.length === 0) throw new Error(`empty pack path "${path}"`);
  return tokens;
}

function readPath(root: unknown, tokens: string[]): unknown {
  let node: unknown = root;
  for (const token of tokens) {
    if (node === null || node === undefined || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[token];
  }
  return node;
}

function isSourced(node: unknown): node is Sourced<unknown> {
  if (node === null || typeof node !== 'object') return false;
  const o = node as Record<string, unknown>;
  return 'value' in o && typeof o['source'] === 'string' && typeof o['asOf'] === 'string' && typeof o['licence'] === 'string';
}

type Level = Basis['level'];

export function createResolver(packs: Record<string, Pack>, overrides: PackOverride[] = []): Resolver {
  const chainCache = new Map<string, string[]>();

  function chain(locationId: string): string[] {
    const cached = chainCache.get(locationId);
    if (cached) return cached;
    const ids: string[] = [];
    let current: string | null = locationId;
    while (current !== null) {
      if (ids.includes(current)) throw new UnknownLocationError(locationId, `parentId cycle through "${current}"`);
      const pack: Pack | undefined = packs[current];
      if (!pack) {
        const context = current === locationId ? 'no pack loaded with that id' : `parentId "${current}" of "${ids[ids.length - 1]}" does not resolve`;
        throw new UnknownLocationError(locationId, context);
      }
      ids.push(current);
      current = pack.meta.parentId;
    }
    chainCache.set(locationId, ids);
    return ids;
  }

  function levelOf(chainIds: string[], index: number): Level {
    const fromEnd = chainIds.length - 1 - index;
    if (fromEnd === 0) return 'country';
    if (fromEnd === 1) return 'region';
    return 'city';
  }

  function resolve<T>(locationId: string, path: string): Resolved<T> | undefined {
    const ids = chain(locationId);
    const tokens = splitPath(path);
    for (const id of ids) {
      const override = overrides.find((o) => o.locationId === id && o.path === path);
      if (override) {
        return {
          value: override.value as unknown as T,
          basis: { packId: id, level: 'override', asOf: '', path, source: 'plan override' },
        };
      }
    }
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i] as string;
      const pack = packs[id] as Pack;
      const node = readPath(pack, tokens);
      if (node === undefined) continue;
      if (isSourced(node)) {
        return {
          value: node.value as T,
          basis: { packId: id, level: levelOf(ids, i), asOf: node.asOf, path, source: node.source, sourceUrl: node.sourceUrl },
        };
      }
      return { value: node as T, basis: { packId: id, level: levelOf(ids, i), asOf: pack.meta.asOf, path } };
    }
    return undefined;
  }

  function require<T>(locationId: string, path: string): Resolved<T> {
    const found = resolve<T>(locationId, path);
    if (found === undefined) throw new PackValueMissingError(locationId, path, chain(locationId));
    return found;
  }

  function taxes(jurisdiction: string): Resolved<TaxesFile> | undefined {
    for (const [id, pack] of Object.entries(packs)) {
      if (pack.taxes && pack.taxes.jurisdiction === jurisdiction) {
        const ids = chain(id);
        return { value: pack.taxes, basis: { packId: id, level: levelOf(ids, 0), asOf: pack.meta.asOf, path: 'taxes' } };
      }
    }
    return undefined;
  }

  function inflationLived(locationId: string): Resolved<Partial<Record<InflationCategory, number>>> | undefined {
    const found = resolve<Partial<Record<InflationCategory, Sourced>>>(locationId, 'inflation.livedPreset');
    if (!found) return undefined;
    const rates: Partial<Record<InflationCategory, number>> = {};
    for (const [category, sourced] of Object.entries(found.value) as [InflationCategory, Sourced][]) {
      rates[category] = sourced.value;
    }
    return { value: rates, basis: found.basis };
  }

  function meta(locationId: string): Pack['meta'] {
    const ids = chain(locationId);
    const own = (packs[ids[0] as string] as Pack).meta;
    if (own.taxJurisdiction !== undefined) return own;
    const inherited = taxJurisdiction(locationId);
    return inherited === undefined ? own : { ...own, taxJurisdiction: inherited };
  }

  function taxJurisdiction(locationId: string): string | undefined {
    for (const id of chain(locationId)) {
      const pack = packs[id] as Pack;
      if (pack.meta.taxJurisdiction !== undefined) return pack.meta.taxJurisdiction;
      if (pack.taxes) return pack.taxes.jurisdiction;
    }
    return undefined;
  }

  function nationalTaxJurisdiction(locationId: string): string | undefined {
    const ids = chain(locationId);
    const country = packs[ids[ids.length - 1] as string] as Pack;
    return country.meta.taxJurisdiction ?? country.taxes?.jurisdiction;
  }

  function factsFor(locationIds: readonly string[]): ResolvedRegionFact[] {
    const out: ResolvedRegionFact[] = [];
    const seen = new Set<string>();
    for (const locationId of locationIds) {
      for (const id of chain(locationId)) {
        for (const fact of (packs[id] as Pack).facts?.facts ?? []) {
          if (seen.has(fact.key)) continue;
          seen.add(fact.key);
          out.push({ key: fact.key, why: fact.why, packId: id });
        }
      }
    }
    return out;
  }

  return {
    chain,
    resolve,
    require,
    taxes,
    socialInsurance: (loc) => resolve<SocialInsuranceRules>(loc, 'socialInsurance'),
    priceIndex: (loc, category) => resolve<number>(loc, `prices.${category}`),
    inflationLived,
    inflationOfficial: (loc) => resolve<number>(loc, 'inflation.official'),
    healthcare: (loc) => resolve<HealthcareFile>(loc, 'healthcare'),
    housing: (loc) => resolve<HousingFile>(loc, 'housing'),
    ltc: (loc) => resolve<LtcFile>(loc, 'ltc'),
    returns: (loc) => resolve<ReturnsFile>(loc, 'returns'),
    meta,
    taxJurisdiction,
    nationalTaxJurisdiction,
    factsFor,
  };
}
