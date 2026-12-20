// The code gate: no user-facing string in the tree reads as advice, except allowlisted lines with a reason.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { describeHits } from '../src/index.js';
import { ALLOWLIST, codeLines, isAllowed, scanTree } from '../src/scan.js';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

describe('no-advice code gate', () => {
  it('finds no advice in the app, engine, proxy, packs or guides', () => {
    const open = scanTree(ROOT).filter((h) => !isAllowed(h));
    const report = open.map((h) => `${h.file}:${h.line} ${describeHits([h])}`).join('\n');
    expect(report).toBe('');
  });

  it('every allowlist entry still matches a line and gives a reason', () => {
    const hits = scanTree(ROOT);
    for (const a of ALLOWLIST) {
      expect(a.reason.length, `${a.file} ${a.rule}`).toBeGreaterThan(15);
      expect(hits.some((h) => isAllowed(h, [a])), `stale allowlist entry ${a.file} ${a.rule} "${a.match}"`).toBe(true);
    }
  });

  it('reads code without its comments and keeps URLs', () => {
    expect(codeLines('const a = "x"; // you should not see this', true)[0]).not.toContain('you should');
    expect(codeLines('const u = "https://example.org/a";', true)[0]).toContain('https://example.org/a');
    expect(codeLines('/* I recommend\n this */ const b = 1;', true).join('\n')).not.toContain('recommend');
  });
});
