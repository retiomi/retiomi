// Issue 227: a failed hosted run keeps the browser evidence (screenshot, video, trace) as a run artifact.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const wf = readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
// Comment lines are dropped, so a commented-out step does not count.
const live = wf
  .split('\n')
  .filter((l) => !l.trimStart().startsWith('#'))
  .join('\n');
const E2E = '- name: End-to-end';
const NEXT = '- name: Proxy build and conformance';

describe('the CI workflow keeps the browser evidence on failure (issue 227)', () => {
  it('uploads the test results straight after the browser tests, only when the job has failed', () => {
    expect(live.indexOf(E2E)).toBeGreaterThan(-1);
    expect(live.indexOf(NEXT)).toBeGreaterThan(live.indexOf(E2E));
    const between = live.slice(live.indexOf(E2E) + E2E.length, live.indexOf(NEXT));
    const steps = between.split(/\n\s*- name: /).slice(1);
    expect(steps).toHaveLength(1);
    const step = steps[0];
    expect(step).toMatch(/^\s*if: failure\(\)\s*$/m);
    expect(step).toMatch(/^\s*uses: actions\/upload-artifact@v4\s*$/m);
    expect(step).toMatch(/^\s*name: e2e-test-results\s*$/m);
    expect(step).toMatch(/^\s*path: apps\/web\/test-results\s*$/m);
    expect(step).toMatch(/^\s*retention-days: 7\s*$/m);
    expect(step).toMatch(/^\s*if-no-files-found: ignore\s*$/m);
  });

  it('uploads the folder the browser test runner writes to', () => {
    const config = readFileSync(path.join(root, 'apps/web/playwright.config.ts'), 'utf8');
    // No outputDir: the runner writes to test-results beside its configuration file.
    expect(config).not.toMatch(/outputDir/);
    expect(live).toContain('path: apps/web/test-results');
  });
});
