// Applies a theme as CSS custom properties on :root. The variant follows prefers-color-scheme unless the
// household chose one; the choice lives in localStorage under THEME_CHOICE_KEY.
import { fullPalette } from './palette.js';
import { PALETTE_TOKENS, type Theme, type Variant } from './schema.js';

export const THEME_CHOICE_KEY = 'planner.theme';
export type ThemeChoice = Variant | 'system';

export function readThemeChoice(storage: Pick<Storage, 'getItem'> | null): ThemeChoice {
  try {
    const v = storage?.getItem(THEME_CHOICE_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function writeThemeChoice(storage: Pick<Storage, 'setItem' | 'removeItem'> | null, choice: ThemeChoice): void {
  try {
    if (choice === 'system') storage?.removeItem(THEME_CHOICE_KEY);
    else storage?.setItem(THEME_CHOICE_KEY, choice);
  } catch {
    // storage may be unavailable (private mode); the choice then lasts for the page only
  }
}

export function resolveVariant(choice: ThemeChoice, prefersDark: boolean): Variant {
  if (choice === 'system') return prefersDark ? 'dark' : 'light';
  return choice;
}

export function cssVariables(theme: Theme, variant: Variant): Record<string, string> {
  const vars: Record<string, string> = {};
  const palette = fullPalette(theme, variant);
  for (const token of PALETTE_TOKENS) vars[`--color-${token}`] = palette[token];
  vars['--font-family'] = theme.type.family;
  vars['--weight-regular'] = String(theme.type.weights.regular);
  vars['--weight-medium'] = String(theme.type.weights.medium);
  vars['--weight-semibold'] = String(theme.type.weights.semibold);
  vars['--weight-bold'] = String(theme.type.weights.bold);
  vars['--radius-button'] = `${theme.radii.button}px`;
  vars['--radius-card'] = `${theme.radii.card}px`;
  vars['--radius-pill'] = `${theme.radii.pill}px`;
  vars['--shadow-card'] = theme.shadow.card;
  return vars;
}

export function applyTheme(theme: Theme, variant: Variant, root: HTMLElement = document.documentElement): void {
  const vars = cssVariables(theme, variant);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.setAttribute('data-theme', variant);
  root.style.colorScheme = variant;
}

export function googleFontHref(theme: Theme): string | null {
  if (!theme.type.googleFont) return null;
  const w = theme.type.weights;
  const weights = [...new Set([w.regular, w.medium, w.semibold, w.bold])].sort((a, b) => a - b).join(';');
  return `https://fonts.googleapis.com/css2?family=${encodeURIComponent(theme.type.googleFont).replace(/%20/g, '+')}:wght@${weights}&display=swap`;
}

/** Adds the Google Fonts <link> once, only when the theme asks for a font (the placeholder does not). */
export function ensureFontLink(theme: Theme, doc: Document = document): void {
  const href = googleFontHref(theme);
  if (!href) return;
  if (doc.head.querySelector('link[data-theme-font]')) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.setAttribute('data-theme-font', '1');
  doc.head.appendChild(link);
}
