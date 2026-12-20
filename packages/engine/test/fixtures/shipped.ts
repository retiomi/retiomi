// The real packs in packs/, loaded the way the app loads them, for tests that run against shipped data.

import { fileURLToPath } from 'node:url';
import type { Pack } from '@planner/packs';
import { loadPackDir } from '@planner/packs/node';

export const PACKS_ROOT = fileURLToPath(new URL('../../../../packs/', import.meta.url));

export function shippedPacks(now: string): Record<string, Pack> {
  return loadPackDir(PACKS_ROOT, { now }).packs;
}
