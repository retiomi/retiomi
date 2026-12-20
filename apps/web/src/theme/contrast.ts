// WCAG contrast for the theme validator (criterion 20b, D7 accessibility). Every text/background pair the app
// draws must reach 4.5:1 in both variants or the theme is rejected naming the token.
import { fullPalette } from './palette.js';
import type { Palette, PaletteToken, Theme, Variant } from './schema.js';

export const MIN_CONTRAST = 4.5;

/** Text token on background token, as the stylesheet uses them. */
export const TEXT_ON_BACKGROUND: readonly [PaletteToken, PaletteToken][] = [
  ['ink', 'bg'],
  ['ink', 'bg-tint'],
  ['muted', 'bg'],
  ['muted', 'bg-tint'],
  ['primary-700', 'bg'],
  ['primary-700', 'bg-tint'],
  ['primary-50', 'primary-700'],
  ['primary-50', 'primary-900'],
  ['ink', 'warm'],
  ['muted', 'warm'],
  ['primary-700', 'warm'],
  ['accent-700', 'bg'],
  ['accent-700', 'bg-tint'],
  ['accent-700', 'warm'],
  ['accent-700', 'accent-50'],
  ['bg', 'accent-700'],
  ['hero-ink', 'hero'],
  ['hero-text', 'hero'],
  ['positive', 'bg'],
  ['positive', 'positive-50'],
  ['caution', 'bg'],
  ['caution', 'caution-50'],
  ['negative', 'bg'],
  ['negative', 'negative-50'],
];

/** Non-text marks (chart series, the accent fill) against the surfaces they sit on: 3:1 (WCAG 1.4.11). */
export const MIN_GRAPHIC_CONTRAST = 3;
export const GRAPHIC_ON_BACKGROUND: readonly [PaletteToken, PaletteToken][] = (['accent-500', 'chart-1', 'chart-2', 'chart-3', 'chart-4'] as const).flatMap((g) => [
  [g, 'bg'] as [PaletteToken, PaletteToken],
  [g, 'warm'] as [PaletteToken, PaletteToken],
]);

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`contrast: "${hex}" is not a six-digit hex colour`);
  return [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)];
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

export interface ContrastFailure {
  variant: Variant;
  text: PaletteToken;
  background: PaletteToken;
  ratio: number;
  /** "palette.dark.muted on palette.dark.bg" */
  token: string;
}

export function checkPalette(palette: Palette, variant: Variant): ContrastFailure[] {
  const failures: ContrastFailure[] = [];
  for (const [text, background] of TEXT_ON_BACKGROUND) {
    const ratio = contrastRatio(palette[text], palette[background]);
    if (ratio < MIN_CONTRAST) failures.push({ variant, text, background, ratio, token: `palette.${variant}.${text} on palette.${variant}.${background}` });
  }
  for (const [mark, background] of GRAPHIC_ON_BACKGROUND) {
    const ratio = contrastRatio(palette[mark], palette[background]);
    if (ratio < MIN_GRAPHIC_CONTRAST) failures.push({ variant, text: mark, background, ratio, token: `palette.${variant}.${mark} on palette.${variant}.${background}` });
  }
  return failures;
}

export function validateContrast(theme: Theme): { ok: true } | { ok: false; failures: ContrastFailure[]; message: string } {
  const failures = [...checkPalette(fullPalette(theme, 'light'), 'light'), ...checkPalette(fullPalette(theme, 'dark'), 'dark')];
  if (failures.length === 0) return { ok: true };
  const first = failures[0]!;
  return {
    ok: false,
    failures,
    message: `theme rejected: ${first.token} is ${first.ratio.toFixed(2)}:1, below ${GRAPHIC_ON_BACKGROUND.some(([m, b]) => m === first.text && b === first.background) ? MIN_GRAPHIC_CONTRAST : MIN_CONTRAST}:1${failures.length > 1 ? ` (${failures.length - 1} more)` : ''}`,
  };
}
