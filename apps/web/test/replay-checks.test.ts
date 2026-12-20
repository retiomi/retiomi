// The replay suite's checker and guards (issue 37), on a synthetic plan.
import { afterAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plan } from '@planner/engine';
import { checkExpectation, guardFailures, guardKinds, outsideRepository, recordCommit, writeReplayRecord } from '../evals/replay/checks.js';
import { exampleHousehold } from '../src/example/household.js';

const plan = {
  household: { people: [{ birth: { year: 1975, month: 1 } }, { birth: { year: 1974, month: 6 } }] },
  accounts: [
    { label: 'Brokerage', balance: 600_000 },
    { label: 'Savings', balance: 390_000 },
  ],
  budget: [
    { label: 'School', amount: 40_000, end: { year: 2030, month: 6 } },
    { label: 'Food', amount: 1_000 },
  ],
  assumptions: { returnProfile: { perAccount: { equity: { expected: { nominalMeanPct: 7 } }, a1: { expected: { nominalMeanPct: 6 } } } } },
};

describe('checkExpectation', () => {
  it('passes each kind when met', () => {
    expect(checkExpectation(plan, { id: 'v', path: 'household.people[].birth.year', kind: 'value', expected: 1974, tolerance: 1 }).pass).toBe(true);
    expect(checkExpectation(plan, { id: 'c', path: 'household.people[]', kind: 'count', expected: 2 }).pass).toBe(true);
    expect(checkExpectation(plan, { id: 's', path: 'accounts[].balance', kind: 'sum', expected: 1_000_000, tolerance: 10_000 }).pass).toBe(true);
    expect(checkExpectation(plan, { id: 'b', path: 'budget[].amount', where: { label: 'school' }, kind: 'bound', min: 30_000, max: 50_000 }).pass).toBe(true);
    expect(checkExpectation(plan, { id: 'p', path: 'budget[].end', where: { label: 'school' }, kind: 'present' }).pass).toBe(true);
    expect(checkExpectation(plan, { id: 'a', path: 'assumptions.returnProfile.perAccount.*.expected.nominalMeanPct', kind: 'value', expected: 6, any: true }).pass).toBe(true);
  });

  it('fails each kind when not met, naming the path', () => {
    const sum = checkExpectation(plan, { id: 's', path: 'accounts[].balance', kind: 'sum', expected: 1_000_000, tolerance: 0 });
    expect(sum.pass).toBe(false);
    expect(sum.reason).toMatch(/^accounts\[\]\.balance: sum 990000/);
    expect(checkExpectation(plan, { id: 'v', path: 'household.people[].birth.year', kind: 'value', expected: 1975 }).pass).toBe(false);
    expect(checkExpectation(plan, { id: 'c', path: 'household.people[]', kind: 'count', expected: 1 }).pass).toBe(false);
    expect(checkExpectation(plan, { id: 'b', path: 'budget[].amount', kind: 'bound', min: 30_000 }).pass).toBe(false);
    expect(checkExpectation(plan, { id: 'p', path: 'budget[].end', where: { label: 'food' }, kind: 'present' }).pass).toBe(false);
    expect(checkExpectation(plan, { id: 'a', path: 'assumptions.returnProfile.perAccount.*.expected.nominalMeanPct', kind: 'value', expected: 6 }).pass).toBe(false);
    expect(checkExpectation(plan, { id: 'n', path: 'nothing[].here', kind: 'sum', expected: 0 }).pass).toBe(false);
  });

  it('passes anyOf when one option passes, and fails naming every option otherwise', () => {
    const rent = (n: number) => ({ id: 'r', anyOf: [{ id: 'r1', path: 'accounts[].balance', where: { label: 'brokerage' }, kind: 'value' as const, expected: n }, { id: 'r2', path: 'income[].amountPerYear', kind: 'value' as const, expected: n }] });
    expect(checkExpectation(plan, rent(600_000)).pass).toBe(true);
    const miss = checkExpectation(plan, rent(1));
    expect(miss.pass).toBe(false);
    expect(miss.reason).toMatch(/accounts\[\]\.balance: .* or income\[\]\.amountPerYear: nothing there/);
  });
});

describe('guardFailures', () => {
  it('fails a run on a card line in JSON, an engine error after an acceptance, and a failed turn', () => {
    expect(guardFailures({ cardLines: [{ path: 'accounts', text: '[{"id":"a"}]' }], engineErrors: [], turnFailures: [] })).toEqual(['a card line reads as JSON at accounts']);
    expect(guardFailures({ cardLines: [], engineErrors: ['ReturnProfileError'], turnFailures: [] })).toEqual(['the projection failed after an acceptance: ReturnProfileError']);
    expect(guardFailures({ cardLines: [], engineErrors: [], turnFailures: ['retryable'] })).toEqual(['a turn failed: retryable']);
    expect(guardFailures({ cardLines: [{ path: 'accounts', text: 'Brokerage, $1' }], engineErrors: [], turnFailures: [] })).toEqual([]);
  });
});

describe('review round 1 (issue 37)', () => {
  it('widens a bound by its tolerance at both edges', () => {
    const b = (amount: number) => checkExpectation({ budget: [{ amount }] }, { id: 'b', path: 'budget[].amount', kind: 'bound', min: 1000, max: 2000, tolerance: 1 });
    expect(b(999).pass).toBe(true);
    expect(b(2001).pass).toBe(true);
    expect(b(998).pass).toBe(false);
    expect(b(2002).pass).toBe(false);
  });

  it('collects only entries that have the field: present holds when any does, and a count requires one per entry', () => {
    const plan = { accounts: [{ returnKey: 'equity' }, {}] };
    expect(checkExpectation(plan, { id: 'p', path: 'accounts[].returnKey', kind: 'present' }).pass).toBe(true);
    expect(checkExpectation(plan, { id: 'c', path: 'accounts[].returnKey', kind: 'count', expected: 2 }).pass).toBe(false);
  });

  it('refuses an output inside the repository, through a symlink too, and allows one outside it', () => {
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'replay-repo-')));
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'replay-out-')));
    expect(() => outsideRepository(join(repo, 'record.json'), repo)).toThrow(/inside the repository/);
    expect(() => outsideRepository(join(repo, '..replay.run1.dump.json'), repo)).toThrow(/inside the repository/);
    symlinkSync(repo, join(outside, 'link'));
    expect(() => outsideRepository(join(outside, 'link', 'record.json'), repo)).toThrow(/inside the repository/);
    expect(outsideRepository(join(outside, 'record.json'), repo)).toBe(join(outside, 'record.json'));
  });
});

// Issue 207: the replay case can check what the plan side shows, and its record names the commit it ran on.
describe('the figure expectation and the per-commit record (issue 207)', () => {
  const today = { year: 2026, month: 12 };
  const startNextMonth = (): Plan => {
    const p = exampleHousehold();
    const next = { year: 2027, month: 1 };
    return { ...p, budget: p.budget.map((l) => ({ ...l, start: next })), income: p.income.map((s) => ({ ...s, from: next })) };
  };

  it('passes when the Expenses and Income rows show money, even if it starts next month', () => {
    const plan = startNextMonth();
    expect(checkExpectation(plan, { id: 'expenses-row', kind: 'figure', row: 'expenses' }, { today }).pass).toBe(true);
    expect(checkExpectation(plan, { id: 'income-row', kind: 'figure', row: 'income' }, { today }).pass).toBe(true);
  });

  it('fails a row that reads $0 or None yet, naming the row text', () => {
    const plan = { ...exampleHousehold(), budget: [], oneTime: [] };
    const r = checkExpectation(plan, { id: 'expenses-row', kind: 'figure', row: 'expenses' }, { today });
    expect(r.pass).toBe(false);
    expect(r.reason).toMatch(/expenses row reads/);
  });

  it('writes the record under records/<commit>.json outside the repository, with the commit in it', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'replay-records-')));
    const repo = realpathSync(join(import.meta.dirname, '../../..'));
    const path = writeReplayRecord(dir, 'abc1234def', { runs: [] }, repo);
    expect(path).toBe(join(dir, 'records', 'abc1234def.json'));
    const body = JSON.parse(readFileSync(path, 'utf8')) as { commit: string };
    expect(body.commit).toBe('abc1234def');
    expect(() => writeReplayRecord(join(repo, 'tmp-records'), 'x', {}, repo)).toThrow(/inside the repository/);
  });
});

describe('the record is only filed for a clean commit, and keeps no message text (review on the push, issue 207)', () => {
  // the developer's global git config (hooks, signing, default branch) stays out of these throwaway repositories
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env });
  const made: string[] = [];
  afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
  const repoWith = () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'replay-repo-')));
    made.push(dir);
    git(dir, 'init', '-q');
    writeFileSync(join(dir, 'a.txt'), 'one\n');
    git(dir, 'add', 'a.txt');
    git(dir, '-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-q', '-m', 'one');
    return dir;
  };

  it('names the commit of a clean tree, and refuses a tree with uncommitted changes to tracked files', () => {
    const dir = repoWith();
    expect(recordCommit(dir)).toBe(git(dir, 'rev-parse', 'HEAD').trim());
    writeFileSync(join(dir, 'untracked.txt'), 'x\n');
    expect(recordCommit(dir)).toBe(git(dir, 'rev-parse', 'HEAD').trim());
    writeFileSync(join(dir, 'a.txt'), 'two\n');
    expect(() => recordCommit(dir)).toThrow(/uncommitted changes/);
  });

  it('keeps only the kind of each guard, never its message, from the lines guardFailures really writes', () => {
    const guards = guardFailures({
      cardLines: [{ path: 'budget[0]', text: '{"amount":3200}' }],
      engineErrors: ['PlanError', 'at the end, RangeError'],
      turnFailures: ['refused: the card for $3,200 rent waits on a refused card', 'retryable: proxy 502'],
    });
    expect(guardKinds(guards)).toEqual(['card-line-json', 'projection-failed: PlanError', 'projection-failed-at-end: RangeError', 'turn-failed: refused', 'turn-failed: retryable']);
    expect(guardKinds(['something new with no known shape: $3,200'])).toEqual(['other']);
  });
});

describe('the record writer holds the repository boundary through symlinks (review round 1 on PR 213, issue 207)', () => {
  const repo = realpathSync(join(import.meta.dirname, '../../..'));
  const made: string[] = [];
  afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
  const outside = () => {
    const d = realpathSync(mkdtempSync(join(tmpdir(), 'replay-sym-')));
    made.push(d);
    return d;
  };

  it('refuses a dangling symlink at the record that points into the repository, and writes nothing there', () => {
    const dir = outside();
    mkdirSync(join(dir, 'records'));
    const inside = join(repo, 'replay-dangling-target.json');
    symlinkSync(inside, join(dir, 'records', 'abc.json'));
    expect(() => writeReplayRecord(dir, 'abc', { runs: [] }, repo)).toThrow();
    expect(existsSync(inside)).toBe(false);
  });

  it('refuses a folder symlink into the repository before creating any folder there', () => {
    const dir = outside();
    const insideDir = join(repo, 'replay-sym-target');
    symlinkSync(insideDir, join(dir, 'into-repo'));
    expect(() => writeReplayRecord(join(dir, 'into-repo'), 'abc', { runs: [] }, repo)).toThrow();
    expect(existsSync(insideDir)).toBe(false);
  });
});

describe('the output and dump paths hold the same boundary (push review, issue 207)', () => {
  it('refuses a dangling symlink at the output path that points into the repository', () => {
    const repo = realpathSync(join(import.meta.dirname, '../../..'));
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'replay-out-')));
    const inside = join(repo, 'replay-out-target.json');
    symlinkSync(inside, join(dir, 'out.json'));
    expect(() => outsideRepository(join(dir, 'out.json'), repo)).toThrow(/dangling symlink/);
    expect(existsSync(inside)).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });
});
