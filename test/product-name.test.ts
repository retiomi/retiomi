import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PLACEHOLDER_THEME } from '../apps/web/src/theme/placeholder.js';

// Criterion 20d (Decision 108): the project's documents name the product; the placeholder theme does not, so a
// deployment or fork with no theme of its own never presents itself as the product.
const NAME = 'Retiomi';
const firstLine = (path: string) => readFileSync(path, 'utf8').split('\n')[0];

describe('the product name (criterion 20d)', () => {
  it('is the title of README.md', () => {
    expect(firstLine('README.md')).toBe(`# ${NAME}`);
  });
  it('is the first line of NOTICE', () => {
    expect(firstLine('NOTICE')).toBe(NAME);
  });
  it('is the mark TRADEMARKS.md names, with no name still to be chosen', () => {
    const text = readFileSync('TRADEMARKS.md', 'utf8');
    expect(text).toContain(NAME);
    expect(text).not.toContain('once chosen');
  });
  it('is not what the placeholder theme calls the app', () => {
    for (const value of [PLACEHOLDER_THEME.productName, PLACEHOLDER_THEME.footerLine]) {
      expect(value.toLowerCase()).not.toContain(NAME.toLowerCase());
    }
  });
});
