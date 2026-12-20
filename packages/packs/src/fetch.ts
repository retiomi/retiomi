// Browser loader: fetch each pack's files from a static host (apps/proxy serves packs/ as-is) and validate them
// before anything reads a value (Decision 40: the loader runs the same validator as CI).
import { FILE_KINDS, FILE_NAMES } from './schemas.js';
import { buildPackSet, type LoadOptions, type LoadResult } from './load.js';
import type { PackFiles } from './validate.js';

export interface FetchPacksOptions extends LoadOptions {
  /** Injectable for tests; defaults to the global fetch. */
  fetch?: typeof fetch;
}

/**
 * Fetch `${baseUrl}/${id}/${file}` for every pack id and file kind. pack.json must be 200; any other file may be 404
 * (the pack falls back to its parent for that kind). Any other status, or any invalid pack, throws naming the pack.
 */
export async function fetchPacks(baseUrl: string, ids: readonly string[], options: FetchPacksOptions): Promise<LoadResult> {
  const doFetch = options.fetch ?? globalThis.fetch;
  if (typeof doFetch !== 'function') throw new Error('fetchPacks: no fetch implementation available');
  const base = baseUrl.replace(/\/+$/, '');
  const sets = await Promise.all(
    ids.map(async (id) => {
      const files: PackFiles = {};
      await Promise.all(
        FILE_KINDS.map(async (kind) => {
          const name = FILE_NAMES[kind];
          const url = `${base}/${id}/${name}`;
          const res = await doFetch(url);
          if (res.status === 404) {
            if (kind === 'pack') throw new Error(`fetchPacks: ${url} returned 404; pack.json is required for pack "${id}"`);
            return;
          }
          if (!res.ok) throw new Error(`fetchPacks: ${url} returned ${res.status}`);
          files[name] = await res.text();
        }),
      );
      return { id, files };
    }),
  );
  return buildPackSet(sets, options);
}
