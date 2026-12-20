import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Each workspace and its entry point: a package's index, the proxy's server.
const workspaces: Record<string, string> = {
  'packages/engine': 'src/index.ts',
  'packages/packs': 'src/index.ts',
  'packages/estimators': 'src/index.ts',
  'packages/storage': 'src/index.ts',
  'packages/advice': 'src/index.ts',
  'apps/web': 'src/index.ts',
  'apps/proxy': 'src/server.ts',
};
const required = ['LICENSE', 'NOTICE', 'TRADEMARKS.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CONVENTIONS.md', 'AGENTS.md', 'CLAUDE.md', 'docs/README.md', 'docs/system-map.md', 'docs/gates.md', 'docs/deploy.md'];

describe('repository skeleton', () => {
  it('has every workspace with a package.json and an entry point', () => {
    for (const [w, entry] of Object.entries(workspaces)) {
      expect(existsSync(`${w}/package.json`), w).toBe(true);
      expect(existsSync(`${w}/${entry}`), w).toBe(true);
    }
  });
  it('has every required top-level file', () => {
    for (const f of required) expect(existsSync(f), f).toBe(true);
  });
  it('ships the Apache-2.0 licence text', () => {
    expect(readFileSync('LICENSE', 'utf8')).toContain('Apache License');
    expect(readFileSync('LICENSE', 'utf8')).toContain('Version 2.0, January 2004');
  });
});
