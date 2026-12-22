// docs/healthcare-expense-spec.md, acceptance criterion 1: the shared measure counts the tracked files that carry a
// removed health name, fails above its ceiling, and fails below it until the ceiling is lowered.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const script = path.join(root, 'scripts/health-names-measure.mjs');
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A throwaway repository holding `files` (path to text), all tracked, with the given ceiling. */
function repo(files: Record<string, string>, ceiling: string): string {
  const d = mkdtempSync(path.join(tmpdir(), 'health-names-'));
  dirs.push(d);
  for (const [file, text] of Object.entries({ ...files, 'scripts/health-names-measure.ceiling': ceiling })) {
    mkdirSync(path.dirname(path.join(d, file)), { recursive: true });
    writeFileSync(path.join(d, file), text);
  }
  execFileSync('git', ['init', '-q'], { cwd: d, stdio: 'ignore' });
  execFileSync('git', ['add', '-A'], { cwd: d, stdio: 'ignore' });
  return d;
}
function measure(at: string, ...args: string[]): { code: number | null; out: string; err: string } {
  const r = spawnSync('node', [script, '--root', at, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}

// three counted files, and beside them every kind of file that must not be counted
const THREE = {
  'packages/engine/src/a.ts': 'const x = plan.healthBand;\n',
  'apps/web/src/b.ts': '// asks about tobacco use\n',
  'packs/us/healthcare.json': '{ "ltcRisk": "low" }\n',
  'packages/engine/src/clean.ts': 'export const tobaccoFactor = 1.2;\n', // part of a longer name, not the whole word
  'packs/us/notes.json': '{ "note": "non-tobacco rates" }\n', // the whole word, inside packs
  'packages/packs/dist/a.js': 'healthBand\n', // built output
  'packages/engine/src/modules/us/generated/v.js': 'careLevel\n', // generated output
  'docs/spec.md': 'healthBand careLevel capYears\n', // outside the counted paths
  'apps/web/evals/cards/other.json': '{ "healthProfile": 1 }\n', // only cases.json is counted in that folder
};

describe('the health names measure', () => {
  it('counts the files that carry a name and passes when the count is the ceiling', () => {
    const r = measure(repo(THREE, '3\n'), '--list');
    expect(r.out.split('\n')).toEqual(['apps/web/src/b.ts', 'packages/engine/src/a.ts', 'packs/us/healthcare.json', '3']);
    expect(r.code).toBe(0);
  });

  it('fails when the count is over the ceiling', () => {
    const r = measure(repo(THREE, '2\n'));
    expect(r.out).toBe('3');
    expect(r.code).toBe(1);
    expect(r.err).toContain('over the ceiling of 2');
  });

  it('fails when the count is under the ceiling, until the ceiling is lowered', () => {
    const r = measure(repo(THREE, '4\n'));
    expect(r.out).toBe('3');
    expect(r.code).toBe(1);
    expect(r.err).toContain('Lower scripts/health-names-measure.ceiling to 3');
  });

  it('counts each name on the list, and the two whole words outside packs', () => {
    const names = ['healthBand', 'HealthBand', 'careLevel', 'capYears', 'healthProfile', 'HealthProfile', 'healthcare-utilisation', 'ltcRisk', 'a smoker', 'tobacco'];
    const files = Object.fromEntries(names.map((n, i) => [`packages/x/src/f${i}.ts`, `// ${n}\n`]));
    expect(measure(repo(files, `${names.length}\n`)).code).toBe(0);
  });

  it('counts the one cards file and the advice folder', () => {
    const files = { 'apps/web/evals/cards/cases.json': '{ "capYears": [] }\n', 'apps/web/evals/advice/cases/a.json': '{ "careLevel": "at-cap" }\n' };
    expect(measure(repo(files, '2\n')).code).toBe(0);
  });

  it('does not count a file git does not track', () => {
    const d = repo(THREE, '3\n');
    writeFileSync(path.join(d, 'packages/engine/src/untracked.ts'), 'healthBand\n');
    expect(measure(d).out).toBe('3');
  });

  it('refuses a ceiling that is not one whole number', () => {
    const r = measure(repo(THREE, 'about 3\n'));
    expect(r.code).toBe(2);
    expect(r.err).toContain('must hold one whole number');
  });

  it('this repository is at its ceiling', () => {
    const r = spawnSync('node', [script], { cwd: root, encoding: 'utf8' });
    expect(r.stderr.trim()).toBe('');
    expect(r.status).toBe(0);
  });
});
