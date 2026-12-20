// Issue 54: the merge gate's test merge refuses a tree without passing advice and cards eval records;
// an ordinary commit is not checked.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

// a throwaway repository holding this tree's files without its eval records; with records, it holds a passing advice
// and cards record written for the copy's own hashes, so the test never depends on whether this checkout's records
// are current (an ordinary assistant edit changes the hashes, and must not fail this test)
function repo(withRecords: boolean, subject: string): string {
  const d = mkdtempSync(path.join(tmpdir(), 'eval-gate-'));
  dirs.push(d);
  const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  for (const f of files) {
    if (f.startsWith('apps/web/evals/results/')) continue;
    mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
    cpSync(path.join(root, f), path.join(d, f));
  }
  mkdirSync(path.join(d, 'apps/web/evals/results'), { recursive: true });
  if (withRecords) {
    const write = `
      import { writeFileSync } from 'node:fs';
      const rec = (hash) => JSON.stringify({ hash, at: '2026-01-01T00:00:00.000Z', url: 'https://fixture.example', models: ['m'], passed: true, cases: [] });
      for (const [mod, fn] of [['./apps/web/evals/advice/hash.mjs', 'adviceEvalHash'], ['./apps/web/evals/cards/hash.mjs', 'cardsEvalHash']]) {
        const m = await import(mod);
        const h = m[fn]();
        writeFileSync(m.resultPath(h), rec(h));
      }`;
    execFileSync('node', ['--input-type=module', '-e', write], { cwd: d });
  }
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: d, stdio: 'ignore' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '--no-verify', '-m', subject);
  return d;
}
const run = (d: string) => spawnSync('bash', ['scripts/check-eval-records.sh'], { cwd: d, encoding: 'utf8', env: { ...process.env, PLANNER_EVAL_RECORDS: '' } });

// The merge gate's own run: when this tree is the shared premerge gate's test merge, its records must pass. The
// gate runs the repository's declared test command (`pnpm test` and friends), never .githooks/lib/run-tests.sh,
// so the check lives here rather than in that script.
const isTestMerge = execFileSync('git', ['log', '-1', '--format=%s', 'HEAD'], { cwd: root, encoding: 'utf8' }).startsWith('premerge-gate: test merge of');
describe('this tree at merge (issue 54)', () => {
  it.runIf(isTestMerge)('carries passing advice and cards eval records for its hashes', () => {
    const r = spawnSync('bash', ['scripts/check-eval-records.sh'], { cwd: root, encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
  });
  it.runIf(!isTestMerge)('is not a test merge, so its records are not checked here', () => {
    expect(isTestMerge).toBe(false);
  });
});

describe('eval records at merge (issue 54)', () => {
  it('passes a test merge whose tree carries passing records for its hashes', () => {
    const r = run(repo(true, 'premerge-gate: test merge of abc into def'));
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toMatch(/eval records \(merge\)/);
  });
  it('refuses a test merge whose tree has no record, naming the fix', () => {
    const r = run(repo(false, 'premerge-gate: test merge of abc into def'));
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).toMatch(/advice evals: no record/);
    expect(r.stderr).toMatch(/run the advice and cards suites for the branch head/);
  });
  it('does nothing on an ordinary commit, records or not', () => {
    const r = run(repo(false, 'An ordinary change'));
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
  });
});
