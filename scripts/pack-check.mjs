// Pack check: validates every location pack under packs/ with the package validator (packages/packs), the same
// code the application runs at start-up (Decision 40). Run through `pnpm pack:check`, which builds the package first.
//
//   - every directory with a pack.json under packs/ (except packs/_template) must pass with no errors;
//   - packs/_template must FAIL, and only on its placeholder provenance, so a copied template cannot merge unfilled;
//   - staleness warnings (asOf older than 24 months) and expiry warnings (a table switched off, or due within 60 days,
//     Decision 62) are printed but do not fail the check.
//
// Prints each problem as `file#path: message` and exits 1 on any failure.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../packs/', import.meta.url));
const templateDir = fileURLToPath(new URL('../packs/_template/', import.meta.url));
const dist = new URL('../packages/packs/dist/src/', import.meta.url);
if (!existsSync(new URL('node.js', dist))) {
  console.error('pack-check: packages/packs is not built; run `pnpm -F @planner/packs build` (or `pnpm pack:check`)');
  process.exit(1);
}
const { validatePack, formatIssue, PackLoadError } = await import(new URL('index.js', dist).href);
const { loadPackDir, readPackFiles } = await import(new URL('node.js', dist).href);

// The only place the clock is read: the validator itself takes `now` as an input.
const now = process.argv[2] ?? new Date().toISOString().slice(0, 10);
let failed = false;
const fail = (line) => { failed = true; console.error(`pack-check: ${line}`); };

// 1. Every real pack must load. loadPackDir skips directories starting with "_" (the template).
try {
  const { packs, report } = loadPackDir(root, { now });
  for (const w of report.warnings) console.warn(`pack-check: warning: ${formatIssue(w)}`);
  console.log(`pack-check: ${Object.keys(packs).length} pack(s) valid${Object.keys(packs).length ? `: ${Object.keys(packs).sort().join(', ')}` : ''}`);
} catch (e) {
  if (e instanceof PackLoadError) for (const err of e.report.errors) fail(formatIssue(err));
  else fail(e.message);
}

// 2. The template must be rejected, and only for its placeholders.
if (existsSync(templateDir)) {
  try {
    const report = validatePack(readPackFiles(templateDir), { now });
    if (report.ok) fail('_template: expected the template to be rejected (placeholder provenance), but it passed');
    const other = report.errors.filter((e) => !/placeholder/i.test(e.message));
    for (const e of other) fail(`_template/${formatIssue(e)} (the template must only fail on placeholders)`);
    if (!report.ok && other.length === 0) console.log(`pack-check: _template rejected as designed (${report.errors.length} placeholder(s))`);
  } catch (e) {
    fail(`_template: ${e.message}`);
  }
} else {
  fail('packs/_template is missing');
}

if (failed) process.exit(1);
console.log('pack-check: ok');
