// Fetch /guide/overlay.json at boot; 404 means the shipped guide. An overlay that is present but invalid is rejected
// with every problem named and the shipped guide used, with a banner the deployer sees, the way a bad theme is handled:
// the household never gets a half-applied guide and the problem is never silent.
import { DEFAULT_GUIDE, type IntakeGuide } from './guide.js';
import { applyOverlay, overlayProblems } from './overlay.js';

export interface LoadedGuide {
  guide: IntakeGuide;
  source: 'deployment' | 'shipped';
  /** Why a supplied overlay was rejected; the banner shows it. */
  rejected?: string;
  /** The problems found in a rejected overlay, one per line. */
  problems: string[];
}

export async function loadGuide(baseUrl: string, fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis), base: IntakeGuide = DEFAULT_GUIDE): Promise<LoadedGuide> {
  const url = `${baseUrl}/overlay.json`;
  const shipped: LoadedGuide = { guide: base, source: 'shipped', problems: [] };
  let res: Response;
  try {
    res = await fetchImpl(url);
  } catch (error) {
    return { ...shipped, rejected: `${url}: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (res.status === 404) return shipped;
  if (!res.ok) return { ...shipped, rejected: `${url} returned ${res.status}` };
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return { ...shipped, rejected: `${url} is not valid JSON` };
  }
  return evaluateOverlay(json, url, base);
}

export function evaluateOverlay(json: unknown, url: string, base: IntakeGuide = DEFAULT_GUIDE): LoadedGuide {
  const problems = overlayProblems(json, base);
  if (problems.length > 0) {
    return { guide: base, source: 'shipped', rejected: `${url} has ${problems.length} problem${problems.length === 1 ? '' : 's'}`, problems };
  }
  return { guide: applyOverlay(base, json), source: 'deployment', problems: [] };
}
