// The whole palette for a variant: the theme's own tokens, and the placeholder's for any extra token it left out.
import { PLACEHOLDER_THEME } from './placeholder.js';
import { EXTRA_TOKENS, type Palette, type Theme, type Variant } from './schema.js';

export function fullPalette(theme: Theme, variant: Variant): Palette {
  const own = theme.palette[variant];
  const fallback = PLACEHOLDER_THEME.palette[variant];
  const out = { ...own } as Record<string, string | undefined>;
  for (const t of EXTRA_TOKENS) if (out[t] === undefined) out[t] = fallback[t];
  return out as Palette;
}
