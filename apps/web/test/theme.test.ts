import { describe, expect, it } from 'vitest';
import { cssVariables, googleFontHref, readThemeChoice, resolveVariant, writeThemeChoice } from '../src/theme/apply.js';
import { checkPalette, contrastRatio, validateContrast } from '../src/theme/contrast.js';
import { evaluateTheme, loadTheme } from '../src/theme/load.js';
import { fullPalette } from '../src/theme/palette.js';
import { PLACEHOLDER_THEME } from '../src/theme/placeholder.js';
import { parseTheme, type Theme } from '../src/theme/schema.js';

function clone(): Theme {
  return JSON.parse(JSON.stringify(PLACEHOLDER_THEME)) as Theme;
}

describe('theme schema', () => {
  it('accepts the placeholder and rejects unknown keys and bad colours naming the path', () => {
    expect(parseTheme(PLACEHOLDER_THEME).ok).toBe(true);
    const extra = { ...clone(), extra: 1 };
    const r1 = parseTheme(extra);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.message).toMatch(/Unrecognized key/);
    const bad = clone();
    bad.palette.dark.ink = 'blue';
    const r2 = parseTheme(bad);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.message).toContain('palette.dark.ink');
    const noDark = { ...clone(), palette: { light: PLACEHOLDER_THEME.palette.light } };
    expect(parseTheme(noDark).ok).toBe(false);
  });
});

describe('contrast', () => {
  it('computes WCAG ratios', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
  });

  it('the placeholder passes every text/background pair in both variants', () => {
    expect(checkPalette(fullPalette(PLACEHOLDER_THEME, 'light'), 'light')).toEqual([]);
    expect(checkPalette(fullPalette(PLACEHOLDER_THEME, 'dark'), 'dark')).toEqual([]);
    expect(validateContrast(PLACEHOLDER_THEME)).toEqual({ ok: true });
  });

  it('rejects a low-contrast pair naming the token and the variant', () => {
    const bad = clone();
    bad.palette.dark.muted = '#2a3340';
    const r = validateContrast(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.failures[0]!.token).toBe('palette.dark.muted on palette.dark.bg');
      expect(r.message).toMatch(/theme rejected: palette\.dark\.muted on palette\.dark\.bg is \d\.\d\d:1, below 4\.5:1/);
    }
  });
});

describe('evaluateTheme and loadTheme', () => {
  it('a 404 gives the placeholder with no rejection', async () => {
    const r = await loadTheme('/theme', (async () => new Response('', { status: 404 })) as typeof fetch);
    expect(r.source).toBe('placeholder');
    expect(r.rejected).toBeUndefined();
  });

  it('a valid deployment theme is used', async () => {
    const t = clone();
    t.productName = 'Fixture Planner';
    const r = await loadTheme('/theme', (async () => new Response(JSON.stringify(t), { status: 200 })) as typeof fetch);
    expect(r.source).toBe('deployment');
    expect(r.theme.productName).toBe('Fixture Planner');
  });

  it('a bad-contrast theme falls back to the placeholder and names the token', () => {
    const t = clone();
    t.palette.light.muted = '#dddddd';
    const r = evaluateTheme(t, '/theme');
    expect(r.source).toBe('placeholder');
    expect(r.rejected).toContain('palette.light.muted on palette.light.bg');
  });

  it('invalid JSON and a server error fall back with the reason', async () => {
    const r = await loadTheme('/theme', (async () => new Response('{not json', { status: 200 })) as typeof fetch);
    expect(r.rejected).toMatch(/not valid JSON/);
    const r2 = await loadTheme('/theme', (async () => new Response('', { status: 500 })) as typeof fetch);
    expect(r2.rejected).toMatch(/returned 500/);
  });
});

describe('apply', () => {
  it('maps tokens to custom properties per variant', () => {
    const light = cssVariables(PLACEHOLDER_THEME, 'light');
    const dark = cssVariables(PLACEHOLDER_THEME, 'dark');
    expect(light['--color-bg']).toBe(PLACEHOLDER_THEME.palette.light.bg);
    expect(dark['--color-bg']).toBe(PLACEHOLDER_THEME.palette.dark.bg);
    expect(light['--radius-card']).toBe('10px');
    expect(light['--font-family']).toContain('system-ui');
  });

  it('variant resolution honours the manual choice, then the system preference', () => {
    expect(resolveVariant('system', true)).toBe('dark');
    expect(resolveVariant('system', false)).toBe('light');
    expect(resolveVariant('light', true)).toBe('light');
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
    writeThemeChoice(storage, 'dark');
    expect(readThemeChoice(storage)).toBe('dark');
    writeThemeChoice(storage, 'system');
    expect(readThemeChoice(storage)).toBe('system');
  });

  it('asks for a Google font only when the theme names one', () => {
    expect(googleFontHref(PLACEHOLDER_THEME)).toBeNull();
    const t = clone();
    t.type.googleFont = 'Inter';
    expect(googleFontHref(t)).toBe('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');
  });
});
