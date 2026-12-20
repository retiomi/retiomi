// Fetch /theme/theme.json; 404 means the placeholder. A theme that fails the schema or the contrast check is
// rejected with the token named and the placeholder shown with a banner (criterion 20b).
import { validateContrast } from './contrast.js';
import { PLACEHOLDER_THEME } from './placeholder.js';
import { parseTheme, type Theme } from './schema.js';

export interface LoadedTheme {
  theme: Theme;
  source: 'deployment' | 'placeholder';
  /** Why a supplied theme was rejected; the banner shows it. */
  rejected?: string;
  /** Where logo and icon files are served from. */
  assetBase: string;
}

export async function loadTheme(baseUrl: string, fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)): Promise<LoadedTheme> {
  const url = `${baseUrl}/theme.json`;
  let res: Response;
  try {
    res = await fetchImpl(url);
  } catch (error) {
    return { theme: PLACEHOLDER_THEME, source: 'placeholder', rejected: `${url}: ${error instanceof Error ? error.message : String(error)}`, assetBase: baseUrl };
  }
  if (res.status === 404) return { theme: PLACEHOLDER_THEME, source: 'placeholder', assetBase: baseUrl };
  if (!res.ok) return { theme: PLACEHOLDER_THEME, source: 'placeholder', rejected: `${url} returned ${res.status}`, assetBase: baseUrl };
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return { theme: PLACEHOLDER_THEME, source: 'placeholder', rejected: `${url} is not valid JSON`, assetBase: baseUrl };
  }
  return evaluateTheme(json, baseUrl);
}

export function evaluateTheme(json: unknown, assetBase: string): LoadedTheme {
  const parsed = parseTheme(json);
  if (!parsed.ok) return { theme: PLACEHOLDER_THEME, source: 'placeholder', rejected: parsed.message, assetBase };
  const contrast = validateContrast(parsed.theme);
  if (!contrast.ok) return { theme: PLACEHOLDER_THEME, source: 'placeholder', rejected: contrast.message, assetBase };
  return { theme: parsed.theme, source: 'deployment', assetBase };
}
