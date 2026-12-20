// theme.json shape (D7, Decision 31). Closed schema: unknown keys are errors. Both variants are required.
import { z } from 'zod';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a six-digit hex colour like #1a2b3c');

export const BASE_TOKENS = ['primary-900', 'primary-700', 'primary-500', 'primary-50', 'ink', 'muted', 'line', 'bg', 'bg-tint'] as const;
/** Accent, surfaces, status and chart colours. Optional in theme.json: a theme that leaves one out gets the
 *  placeholder's value for that variant, and the whole palette is contrast-checked either way. */
export const EXTRA_TOKENS = [
  'accent-700', 'accent-500', 'accent-50',
  'warm', 'hero', 'hero-ink', 'hero-text',
  'positive', 'positive-50', 'caution', 'caution-50', 'negative', 'negative-50',
  'chart-1', 'chart-2', 'chart-3', 'chart-4',
] as const;
export const PALETTE_TOKENS = [...BASE_TOKENS, ...EXTRA_TOKENS] as const;
export type PaletteToken = (typeof PALETTE_TOKENS)[number];

const PaletteSchema = z
  .object({
    'primary-900': hex,
    'primary-700': hex,
    'primary-500': hex,
    'primary-50': hex,
    ink: hex,
    muted: hex,
    line: hex,
    bg: hex,
    'bg-tint': hex,
    'accent-700': hex.optional(),
    'accent-500': hex.optional(),
    'accent-50': hex.optional(),
    'warm': hex.optional(),
    'hero': hex.optional(),
    'hero-ink': hex.optional(),
    'hero-text': hex.optional(),
    'positive': hex.optional(),
    'positive-50': hex.optional(),
    'caution': hex.optional(),
    'caution-50': hex.optional(),
    'negative': hex.optional(),
    'negative-50': hex.optional(),
    'chart-1': hex.optional(),
    'chart-2': hex.optional(),
    'chart-3': hex.optional(),
    'chart-4': hex.optional(),
  })
  .strict();

export const ThemeSchema = z
  .object({
    $comment: z.string().optional(),
    productName: z.string().min(1).max(60),
    footerLine: z.string().min(1).max(200),
    /** File name inside the theme directory, served at /theme/<logo>. */
    logo: z.string().regex(/^[a-zA-Z0-9_.-]+\.(svg|png|webp)$/).optional(),
    /** The logo drawn on the dark variant, for artwork that does not read on a dark background; `logo` otherwise. */
    logoDark: z.string().regex(/^[a-zA-Z0-9_.-]+\.(svg|png|webp)$/).optional(),
    icon: z.string().regex(/^[a-zA-Z0-9_.-]+\.(svg|png|ico)$/).optional(),
    palette: z.object({ light: PaletteSchema, dark: PaletteSchema }).strict(),
    type: z
      .object({
        family: z.string().min(1).max(200),
        googleFont: z.string().regex(/^[A-Za-z0-9 +]+$/).optional(),
        weights: z.object({ regular: z.number().int(), medium: z.number().int(), semibold: z.number().int(), bold: z.number().int() }).strict(),
      })
      .strict(),
    radii: z.object({ button: z.number().min(0).max(64), card: z.number().min(0).max(64), pill: z.number().min(0).max(999) }).strict(),
    shadow: z.object({ card: z.string().max(200) }).strict(),
  })
  .strict();

export type Theme = z.infer<typeof ThemeSchema>;
/** A palette as written in theme.json: the base tokens required, the extra ones optional. */
/** A palette with every token, after the placeholder fills what the theme left out. */
export type Palette = Record<PaletteToken, string>;
export type Variant = 'light' | 'dark';

export function parseTheme(value: unknown): { ok: true; theme: Theme } | { ok: false; message: string } {
  const r = ThemeSchema.safeParse(value);
  if (r.success) return { ok: true, theme: r.data };
  const first = r.error.issues[0]!;
  return { ok: false, message: `theme.json ${first.path.join('.') || '(root)'}: ${first.message}` };
}
