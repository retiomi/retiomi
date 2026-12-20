// Start-up pack loading (Decision 40): ask the host which packs it has, fetch and validate every file, and fail
// loudly naming the pack and path. The validator is the same one CI runs.

import type { ExpiredTable, Pack, ValidationIssue } from '@planner/packs';
import { z } from 'zod';
import { SHIPPED_PACK_IDS } from './shipped.js';

const IndexSchema = z.object({ ids: z.array(z.string().regex(/^[a-z0-9-]+(\/[a-z0-9-]+)*$/)).min(1) }).strict();

export interface LoadedPacks {
  packs: Record<string, Pack>;
  ids: string[];
  /** Staleness and other non-fatal notes, "<pack>/<file>#<path>: message". */
  warnings: string[];
  /** Tables switched off because their last day has passed (Decision 62); `packs` no longer carries them. */
  expired: ExpiredTable[];
  indexSource: 'host' | 'shipped-list';
}

export class PacksUnavailableError extends Error {
  constructor(
    message: string,
    readonly issues: ValidationIssue[],
  ) {
    super(message);
    this.name = 'PacksUnavailableError';
  }
}

export async function discoverPackIds(baseUrl: string, fetchImpl: typeof fetch): Promise<{ ids: string[]; source: LoadedPacks['indexSource'] }> {
  const res = await fetchImpl(`${baseUrl}/index.json`);
  if (res.status === 404) return { ids: [...SHIPPED_PACK_IDS], source: 'shipped-list' };
  if (!res.ok) throw new PacksUnavailableError(`${baseUrl}/index.json returned ${res.status}`, []);
  const parsed = IndexSchema.safeParse(await res.json());
  if (!parsed.success) throw new PacksUnavailableError(`${baseUrl}/index.json: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`, []);
  return { ids: parsed.data.ids, source: 'host' };
}

export async function loadPacks(baseUrl: string, now: string, fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)): Promise<LoadedPacks> {
  const { ids, source } = await discoverPackIds(baseUrl, fetchImpl);
  // The validators are their own bundle, fetched beside the pack index rather than with the app.
  const { fetchPacks, PackLoadError } = await import('@planner/packs/fetch').catch((e: unknown) => {
    throw new PacksUnavailableError(`the pack validator did not load: ${e instanceof Error ? e.message : String(e)}`, []);
  });
  try {
    const result = await fetchPacks(baseUrl, ids, { now, fetch: fetchImpl });
    return {
      packs: result.packs,
      ids,
      warnings: result.report.warnings.map((w) => `${w.file}#${w.path}: ${w.message}`),
      expired: result.expired,
      indexSource: source,
    };
  } catch (error) {
    if (error instanceof PackLoadError) throw new PacksUnavailableError(error.message, error.report.errors);
    throw new PacksUnavailableError(error instanceof Error ? error.message : String(error), []);
  }
}

export interface PackListing {
  id: string;
  name: string;
  /** "Alameda County, California" style detail from the pack's own metadata. */
  detail: string;
  level: 'city' | 'region' | 'country';
}

function titleCase(text: string): string {
  return text
    .split(/[\s-]+/)
    .map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(' ');
}

export function listPacks(packs: Record<string, Pack>): PackListing[] {
  return Object.values(packs)
    .map((p) => {
      const m = p.meta;
      const level: PackListing['level'] = m.parentId === null ? 'country' : m.county !== undefined || m.id.split('/').length >= 3 ? 'city' : 'region';
      const parts: string[] = [];
      if (m.county) parts.push(`${titleCase(m.county)} County`);
      const region = m.region ? packs[`${m.country}/${m.region}`]?.meta.name : undefined;
      if (region && level === 'city') parts.push(region);
      if (level === 'region') parts.push(packs[m.country]?.meta.name ?? m.country.toUpperCase());
      if (level === 'country') parts.push('Country pack');
      return { id: m.id, name: m.name, detail: parts.join(', '), level };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}
