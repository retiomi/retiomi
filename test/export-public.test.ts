// Issue 175: one release tag becomes one commit in a second, public checkout, after the hygiene gate and the
// secret scan have passed on the exported files; and the CI hygiene step's decision lives in a script.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const exportScript = path.join(root, 'scripts/export-public.sh');
const ciScript = path.join(root, 'scripts/ci-hygiene.sh');
const NOREPLY = '1+someone@users.noreply.github.com';
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const tmp = (name: string): string => {
  const d = realpathSync(mkdtempSync(path.join(tmpdir(), `export-${name}-`)));
  dirs.push(d);
  return d;
};
const git = (cwd: string, ...a: string[]): string =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (dir: string, file: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
// the five files the hygiene gate requires of any tree it checks
const required = ['LICENSE', 'NOTICE', 'TRADEMARKS.md', 'CONTRIBUTING.md', 'SECURITY.md'];
// what every exportable tag holds: those five, and the CI script a public repository's workflow needs
const base = [...required, 'scripts/ci-hygiene.sh'];

// a throwaway source repository; each entry is a tag and the files that tag holds (the tree is replaced per tag)
function source(tags: Array<[string, Record<string, string>]>): string {
  const d = tmp('src');
  git(d, 'init', '-q', '-b', 'main');
  git(d, 'config', 'user.name', 'Source Person');
  git(d, 'config', 'user.email', 'source@example.invalid');
  for (const [tag, files] of tags) {
    if (git(d, 'ls-files')) git(d, 'rm', '-rqf', '.');
    for (const f of base) write(d, f, `${f}\n`);
    for (const [f, text] of Object.entries(files)) write(d, f, text);
    git(d, 'add', '-A');
    git(d, 'commit', '-q', '--no-verify', '-m', `work for ${tag}`);
    git(d, 'tag', tag);
  }
  return d;
}
// a public checkout: a clone of an empty bare repository, with one first commit pushed so there is a history
function publicCheckout(email = NOREPLY): { pub: string; bare: string } {
  const bare = tmp('bare');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  const pub = tmp('pub');
  git(pub, 'clone', '-q', bare, '.');
  git(pub, 'config', 'user.name', 'Public Person');
  git(pub, 'config', 'user.email', email);
  write(pub, 'README.md', 'first\n');
  git(pub, 'add', '-A');
  git(pub, 'commit', '-q', '--no-verify', '-m', 'first');
  git(pub, 'push', '-q', 'origin', 'HEAD:main');
  return { pub, bare };
}
function standIn(exit: number): string {
  const d = tmp('bin');
  const f = path.join(d, 'scanner');
  writeFileSync(f, `#!/bin/sh\nexit ${exit}\n`);
  chmodSync(f, 0o755);
  return f;
}
function denylist(...terms: string[]): string {
  const f = path.join(tmp('deny'), 'denylist.txt');
  writeFileSync(f, terms.join('\n') + '\n');
  return f;
}
type Opts = { scanner?: string; deny?: string; env?: NodeJS.ProcessEnv };
function run(src: string, tag: string, pub: string, o: Opts = {}) {
  return spawnSync('bash', [exportScript, tag, pub], {
    cwd: src,
    encoding: 'utf8',
    env: { ...process.env, GITLEAKS_BIN: o.scanner ?? standIn(0), PLANNER_DENYLIST: o.deny ?? denylist('zebra'), ...o.env },
  });
}
const head = (d: string): string => git(d, 'rev-parse', 'HEAD');
const files = (d: string): string[] => git(d, 'ls-files').split('\n').filter(Boolean).sort();
const count = (d: string): number => Number(git(d, 'rev-list', '--count', 'HEAD'));
const status = (d: string): string => git(d, 'status', '--porcelain', '--ignored');

const V1: Record<string, string> = { 'a.txt': 'a\n', 'src/b.txt': 'b\n', 'docs/briefs/1.md': 'a working note\n', 'old.txt': 'old\n' };
const V2: Record<string, string> = { 'a.txt': 'a2\n', 'src/b.txt': 'b\n', 'docs/briefs/2.md': 'another note\n' };

describe('exporting a release tag to the public checkout (issue 175)', () => {
  it('leaves one new commit, "Release" and the tag, holding the tag\'s files without docs/briefs', () => {
    const src = source([['v1.0.0', V1]]);
    const { pub } = publicCheckout();
    const r = run(src, 'v1.0.0', pub);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(count(pub)).toBe(2);
    expect(git(pub, 'log', '-1', '--format=%s')).toBe('Release v1.0.0');
    expect(files(pub)).toEqual([...base, 'a.txt', 'old.txt', 'src/b.txt'].sort());
    expect(existsSync(path.join(pub, 'docs/briefs'))).toBe(false);
    expect(status(pub)).toBe('');
  });

  it('works on a public checkout that has no commit yet', () => {
    const src = source([['v1.0.0', V1]]);
    const pub = tmp('fresh');
    git(pub, 'init', '-q', '-b', 'main');
    git(pub, 'config', 'user.name', 'Public Person');
    git(pub, 'config', 'user.email', NOREPLY);
    const r = run(src, 'v1.0.0', pub);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(count(pub)).toBe(1);
    expect(files(pub)).not.toContain('docs/briefs/1.md');
  });

  it('a later release replaces the tree, so a file the new tag no longer has is gone', () => {
    const src = source([['v1.0.0', V1], ['v1.1.0', V2]]);
    const { pub } = publicCheckout();
    expect(run(src, 'v1.0.0', pub).status).toBe(0);
    const r = run(src, 'v1.1.0', pub);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(count(pub)).toBe(3);
    expect(files(pub)).toEqual([...base, 'a.txt', 'src/b.txt'].sort());
    expect(existsSync(path.join(pub, 'old.txt'))).toBe(false);
    expect(readFileSync(path.join(pub, 'a.txt'), 'utf8')).toBe('a2\n');
  });

  it('a release that changed only docs/briefs still gets its own commit', () => {
    const src = source([['v1.0.0', V1], ['v1.0.1', { ...V1, 'docs/briefs/9.md': 'only a note changed\n' }]]);
    const { pub } = publicCheckout();
    expect(run(src, 'v1.0.0', pub).status).toBe(0);
    const r = run(src, 'v1.0.1', pub);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(count(pub)).toBe(3);
    expect(git(pub, 'log', '-1', '--format=%s')).toBe('Release v1.0.1');
    expect(git(pub, 'diff', '--stat', 'HEAD~1', 'HEAD')).toBe('');
  });

  it('refuses a tag that is already exported, so a release never gets two commits', () => {
    const src = source([['v1.0.0', V1]]);
    const { pub } = publicCheckout();
    // a long history under the release: the match is the newest subject, with far more of the log still to be read
    for (let i = 0; i < 40; i++) git(pub, 'commit', '-q', '--allow-empty', '--no-verify', '-m', `earlier ${i} ${'x'.repeat(60_000)}`);
    expect(run(src, 'v1.0.0', pub).status).toBe(0);
    const before = head(pub);
    const r = run(src, 'v1.0.0', pub);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/already exported/);
    expect(head(pub)).toBe(before);
    expect(status(pub)).toBe('');
  });

  it('commits nothing and leaves the public checkout untouched when the hygiene gate fails on the exported files', () => {
    const src = source([['v1.0.0', { ...V1, 'notes.txt': 'a zebra crossing\n' }]]);
    const { pub } = publicCheckout();
    const before = head(pub);
    const r = run(src, 'v1.0.0', pub, { deny: denylist('zebra') });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/deny-listed term/);
    expect(head(pub)).toBe(before);
    expect(status(pub)).toBe('');
    expect(files(pub)).toEqual(['README.md']);
    expect(readFileSync(path.join(pub, 'README.md'), 'utf8')).toBe('first\n');
  });

  it('commits nothing and leaves the public checkout untouched when the secret scanner fails', () => {
    const src = source([['v1.0.0', V1]]);
    const { pub } = publicCheckout();
    const before = head(pub);
    const r = run(src, 'v1.0.0', pub, { scanner: standIn(1) });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/secret scan/);
    expect(head(pub)).toBe(before);
    expect(status(pub)).toBe('');
    expect(files(pub)).toEqual(['README.md']);
  });

  it('refuses before writing anything when the secret scanner cannot be found', () => {
    const src = source([['v1.0.0', V1]]);
    const { pub } = publicCheckout();
    const before = head(pub);
    const r = run(src, 'v1.0.0', pub, { scanner: path.join(tmp('none'), 'no-such-scanner') });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/secret scanner/);
    expect(head(pub)).toBe(before);
    expect(status(pub)).toBe('');
  });

  it('refuses before writing anything when the deny-list cannot be read', () => {
    const src = source([['v1.0.0', V1]]);
    const { pub } = publicCheckout();
    const before = head(pub);
    // a missing file, and a folder (which is readable, and which the gate would read as an empty list)
    for (const deny of [path.join(tmp('nodeny'), 'missing.txt'), tmp('denydir')]) {
      const r = run(src, 'v1.0.0', pub, { deny });
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/deny-list is not a readable file/);
      expect(head(pub)).toBe(before);
      expect(status(pub)).toBe('');
    }
  });

  it('scans every file of the release, not only what changed since the last one, and finds a scanner given by a relative path', () => {
    const src = source([['v1.0.0', V1], ['v1.1.0', V2]]);
    const { pub } = publicCheckout();
    const bin = tmp('rel');
    const log = path.join(tmp('log'), 'scanned.txt');
    writeFileSync(path.join(bin, 'scanner'), `#!/bin/sh\nfind . -type f | sort > "${log}"\nexit 0\n`);
    chmodSync(path.join(bin, 'scanner'), 0o755);
    expect(run(src, 'v1.0.0', pub, { scanner: path.join(bin, 'scanner') }).status).toBe(0);
    // from the source repository's folder, by a relative path
    const r = run(src, 'v1.1.0', pub, { scanner: path.relative(src, path.join(bin, 'scanner')) });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const scanned = readFileSync(log, 'utf8').split('\n').filter(Boolean);
    expect(scanned).toContain('./src/b.txt'); // unchanged between the two releases
    expect(scanned).toContain('./a.txt');
    expect(scanned.some((f) => f.startsWith('./.git/') || f.startsWith('./docs/briefs/'))).toBe(false);
  });

  it('runs no hook of the public checkout, so nothing can be added after the checks', () => {
    const src = source([['v1.0.0', V1]]);
    const { pub } = publicCheckout();
    for (const hook of ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'reference-transaction']) {
      const f = path.join(pub, '.git/hooks', hook);
      writeFileSync(f, '#!/bin/sh\necho generated > "$(git rev-parse --show-toplevel)/generated.txt"\ngit add generated.txt 2>/dev/null\nexit 0\n');
      chmodSync(f, 0o755);
    }
    git(pub, 'config', 'core.hooksPath', path.join(pub, '.git/hooks'));
    const r = run(src, 'v1.0.0', pub);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(files(pub)).toEqual([...base, 'a.txt', 'old.txt', 'src/b.txt'].sort());
    expect(git(pub, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n').sort()).toEqual([...base, 'a.txt', 'old.txt', 'src/b.txt'].sort());
    expect(existsSync(path.join(pub, 'generated.txt'))).toBe(false);
    expect(git(pub, 'log', '-1', '--format=%s')).toBe('Release v1.0.0');
  });

  it('refuses a tag cut before the CI hygiene script existed', () => {
    const src = source([['v1.0.0', V1]]);
    git(src, 'rm', '-q', 'scripts/ci-hygiene.sh');
    git(src, 'commit', '-q', '--no-verify', '-m', 'an older tree');
    git(src, 'tag', 'v0.9.0');
    const { pub } = publicCheckout();
    const before = head(pub);
    const r = run(src, 'v0.9.0', pub);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/does not carry scripts\/ci-hygiene\.sh/);
    expect(head(pub)).toBe(before);
    expect(status(pub)).toBe('');
  });

  it('refuses a first argument that is not a tag of this repository, naming it', () => {
    const src = source([['v1.0.0', V1], ['v1.1.0', V2]]);
    const { pub } = publicCheckout();
    const before = head(pub);
    for (const arg of ['main', head(src), 'v9.9.9', 'v1.0.0~0', 'v1.0.0^{commit}', 'v1.1.0~1']) {
      const r = run(src, arg, pub);
      expect(r.status, arg).not.toBe(0);
      expect(r.stderr).toContain(arg);
      expect(r.stderr).toMatch(/not a tag/);
      expect(head(pub)).toBe(before);
      expect(status(pub)).toBe('');
    }
  });

  it('refuses an unsafe public checkout, with its reason, changing no file in either repository', () => {
    const src = source([['v1.0.0', V1]]);
    const srcHead = head(src);
    const plain = tmp('plain');
    mkdirSync(path.join(src, 'inside'));
    const { pub: dirty } = publicCheckout();
    write(dirty, 'stray.txt', 'stray\n');
    const dirtyHead = head(dirty);
    const cases: Array<[string, RegExp]> = [
      [path.join(plain, 'missing'), /does not exist/],
      [plain, /not a git repository/],
      [src, /this repository/],
      [path.join(src, 'inside'), /inside this repository/],
      [dirty, /uncommitted, untracked or ignored/],
    ];
    for (const [p, reason] of cases) {
      const r = run(src, 'v1.0.0', p);
      expect(r.status, p).not.toBe(0);
      expect(r.stderr, p).toMatch(reason);
    }
    expect(head(src)).toBe(srcHead);
    expect(git(src, 'status', '--porcelain')).toBe(''); // the empty folder made for the test is not listed
    expect(head(dirty)).toBe(dirtyHead);
    expect(status(dirty)).toBe('?? stray.txt');

    // a checkout set to hide untracked files from status is still refused, so its untracked file is never deleted
    const hidden = publicCheckout().pub;
    git(hidden, 'config', 'status.showUntrackedFiles', 'no');
    write(hidden, 'kept.txt', 'keep\n');
    const r = run(src, 'v1.0.0', hidden);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/uncommitted, untracked or ignored/);
    expect(readFileSync(path.join(hidden, 'kept.txt'), 'utf8')).toBe('keep\n');
    expect(existsSync(path.join(plain, 'a.txt'))).toBe(false);
  });

  it('refuses a checkout with a flagged file, so hidden local edits are never lost and no stale file is committed', () => {
    const src = source([['v1.0.0', V1], ['v1.1.0', V2]]);
    // assume-unchanged hides an edit from status; a failing scan must not cost the edit
    const assumed = publicCheckout().pub;
    git(assumed, 'update-index', '--assume-unchanged', 'README.md');
    write(assumed, 'README.md', 'uncommitted local work\n');
    const a = run(src, 'v1.0.0', assumed, { scanner: standIn(1) });
    expect(a.status).not.toBe(0);
    expect(a.stderr).toMatch(/flagged assume-unchanged or skip-worktree/);
    expect(readFileSync(path.join(assumed, 'README.md'), 'utf8')).toBe('uncommitted local work\n');
    // skip-worktree would keep a file the next tag no longer has
    const skipped = publicCheckout().pub;
    expect(run(src, 'v1.0.0', skipped).status).toBe(0);
    git(skipped, 'update-index', '--skip-worktree', 'old.txt');
    const before = head(skipped);
    const b = run(src, 'v1.1.0', skipped);
    expect(b.status).not.toBe(0);
    expect(b.stderr).toMatch(/flagged assume-unchanged or skip-worktree/);
    expect(head(skipped)).toBe(before);
  });

  it('refuses a worktree of this repository as the public checkout', () => {
    const src = source([['v1.0.0', V1]]);
    const sibling = path.join(tmp('wt'), 'sibling');
    git(src, 'worktree', 'add', '-q', '-b', 'sibling', sibling);
    git(sibling, 'config', 'user.email', NOREPLY);
    const before = git(src, 'rev-parse', 'sibling');
    const r = run(src, 'v1.0.0', sibling);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/is a worktree of this repository/);
    expect(git(src, 'rev-parse', 'sibling')).toBe(before);
  });

  it("carries the public checkout's configured author, and refuses an address that is not a GitHub no-reply address", () => {
    const src = source([['v1.0.0', V1]]);
    const { pub } = publicCheckout();
    // an address in the shell's environment would otherwise win over the checkout's configuration
    const shell = { GIT_AUTHOR_EMAIL: 'me@example.com', GIT_COMMITTER_EMAIL: 'me@example.com', EMAIL: 'me@example.com', GIT_AUTHOR_NAME: 'Me', GIT_COMMITTER_NAME: 'Me' };
    expect(run(src, 'v1.0.0', pub, { env: shell }).status).toBe(0);
    expect(git(pub, 'log', '-1', '--format=%an <%ae> | %cn <%ce>')).toBe(`Public Person <${NOREPLY}> | Public Person <${NOREPLY}>`);

    // refused: a plain address as user.email (also when the two role addresses are no-reply ones), and one in
    // the settings git reads ahead of user.email
    const plain = publicCheckout('someone@example.com').pub;
    const roles = publicCheckout('someone@example.com').pub;
    git(roles, 'config', 'author.email', NOREPLY);
    git(roles, 'config', 'committer.email', NOREPLY);
    const author = publicCheckout().pub;
    git(author, 'config', 'author.email', 'someone@example.com');
    const committer = publicCheckout().pub;
    git(committer, 'config', 'committer.email', 'someone@example.com');
    for (const other of [plain, roles, author, committer]) {
      const before = head(other);
      const r = run(src, 'v1.0.0', other);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/users\.noreply\.github\.com/);
      expect(head(other)).toBe(before);
      expect(status(other)).toBe('');
    }
  });

  it("never pushes and never changes this repository's remotes", () => {
    const src = source([['v1.0.0', V1]]);
    git(src, 'remote', 'add', 'origin', 'https://example.invalid/private.git');
    const remotes = git(src, 'remote', '-v');
    const { pub, bare } = publicCheckout();
    const bareHead = git(bare, 'rev-parse', 'main');
    // every git command the export runs, as git itself logs them
    const trace = path.join(tmp('trace'), 'git.log');
    expect(run(src, 'v1.0.0', pub, { env: { GIT_TRACE: trace } }).status).toBe(0);
    expect(git(bare, 'rev-parse', 'main')).toBe(bareHead);
    expect(git(bare, 'rev-list', '--count', '--all')).toBe('1');
    expect(git(src, 'remote', '-v')).toBe(remotes);
    const ran = readFileSync(trace, 'utf8').split('\n').filter((l) => /trace: (built-in|exec|run_command):/.test(l));
    expect(ran.some((l) => /git archive/.test(l))).toBe(true); // the trace is being written
    expect(ran.filter((l) => /\bgit(-|\s+)(push|fetch|pull|remote|send-pack|ls-remote|clone)\b/.test(l))).toEqual([]);
  });
});

describe('the CI hygiene step (issue 175)', () => {
  // a repository the gate can check: the five required files and one tracked file
  function tree(text: string): string {
    const d = tmp('ci');
    git(d, 'init', '-q', '-b', 'main');
    for (const f of required) write(d, f, `${f}\n`);
    write(d, 'notes.txt', text);
    git(d, 'add', '-A');
    return d;
  }
  const ci = (cwd: string, deny: string | undefined, priv: string | undefined) => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.HYGIENE_DENYLIST;
    delete env.REPO_PRIVATE;
    delete env.PLANNER_DENYLIST;
    if (deny !== undefined) env.HYGIENE_DENYLIST = deny;
    if (priv !== undefined) env.REPO_PRIVATE = priv;
    return spawnSync('bash', [ciScript], { cwd, encoding: 'utf8', env });
  };

  it('runs the gate when given a deny-list', () => {
    const bad = ci(tree('a zebra crossing\n'), 'zebra', 'true');
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/deny-listed term/);
    const good = ci(tree('a pelican crossing\n'), 'zebra', 'false');
    expect(good.status, good.stdout + good.stderr).toBe(0);
    expect(good.stderr).toMatch(/hygiene: clean/);
  });
  it('fails without a deny-list in a private repository, saying the secret is not set', () => {
    const r = ci(tree('a zebra crossing\n'), undefined, 'true');
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).toMatch(/HYGIENE_DENYLIST secret is not set/);
  });
  it('skips with a notice without a deny-list in a public repository', () => {
    const r = ci(tree('a zebra crossing\n'), '', 'false');
    expect(r.status).toBe(0);
    expect(r.stdout + r.stderr).toMatch(/hygiene.*skipped/i);
  });
  it('fails without a deny-list when not told whether the repository is private', () => {
    for (const priv of [undefined, '', 'False', 'no']) {
      const r = ci(tree('a pelican crossing\n'), undefined, priv);
      expect(r.status, String(priv)).toBe(1);
      expect(r.stdout + r.stderr).not.toMatch(/skipped/i);
    }
  });
  it("the workflow's Hygiene step calls the script with the secret and the private flag, and no longer decides inline", () => {
    const wf = readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
    const step = wf.slice(wf.indexOf('- name: Hygiene'), wf.indexOf('- name: Tests'));
    expect(step).toContain('scripts/ci-hygiene.sh');
    expect(step).toContain('github.event.repository.private');
    expect(step).toContain('secrets.HYGIENE_DENYLIST');
    expect(wf).not.toContain('the hygiene gate fails closed');
    expect(wf).not.toContain('test -n "$HYGIENE_DENYLIST"');
  });
});
