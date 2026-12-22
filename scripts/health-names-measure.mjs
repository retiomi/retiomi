#!/usr/bin/env node
// The shared measure of docs/healthcare-expense-spec.md (acceptance criterion 1): how many tracked files still carry
// a health name the spec removes. It only moves down: the run fails when the count is above the number in
// scripts/health-names-measure.ceiling, and also when it is below it, until the ceiling is lowered in the same change.
//
//   node scripts/health-names-measure.mjs            prints the count; exit 0 when it equals the ceiling
//   node scripts/health-names-measure.mjs --list     also prints each counted file
//   node scripts/health-names-measure.mjs --root D   measures the repository at D (the tests use this)
//
// It lists tracked files with git and tests each for a fixed list of names. Nothing is parsed.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where the names are counted: folders, and one file. */
export const COUNTED_PATHS = ['packages', 'packs', 'apps/web/src', 'apps/web/test', 'apps/web/e2e', 'apps/web/evals/cards/cases.json', 'apps/web/evals/advice'];
/** Folders left out wherever they sit: built and generated output repeats its source. */
export const SKIPPED_FOLDERS = ['dist', 'generated'];
/** Names counted anywhere in a counted file. */
export const NAMES = /healthBand|HealthBand|careLevel|capYears|healthProfile|HealthProfile|healthcare-utilisation|ltcRisk/;
/** Whole words counted outside `packs`: pack source notes cite published non-tobacco rates and keep their wording. */
export const WORDS_OUTSIDE_PACKS = /\b(?:tobacco|smoker)\b/;
export const CEILING_FILE = 'scripts/health-names-measure.ceiling';

/** The counted files of the repository at `root`, sorted. */
export function countedFiles(root) {
  const listed = execFileSync('git', ['ls-files', '-z', '--', ...COUNTED_PATHS], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return listed
    .split('\0')
    .filter((file) => file !== '' && !file.split('/').some((part) => SKIPPED_FOLDERS.includes(part)))
    .filter((file) => {
      let text;
      try {
        text = readFileSync(path.join(root, file), 'utf8');
      } catch (error) {
        if (error && error.code === 'ENOENT') return false; // tracked, deleted in the working tree: it holds nothing
        throw error;
      }
      return NAMES.test(text) || (!file.startsWith('packs/') && WORDS_OUTSIDE_PACKS.test(text));
    })
    .sort();
}

/** The ceiling recorded at `root`: one whole number, nothing else. */
export function readCeiling(root) {
  const raw = readFileSync(path.join(root, CEILING_FILE), 'utf8').trim();
  if (!/^\d+$/.test(raw)) throw new Error(`${CEILING_FILE} must hold one whole number, found "${raw}"`);
  return Number(raw);
}

function main(argv) {
  const at = argv.indexOf('--root');
  const root = at >= 0 && argv[at + 1] ? path.resolve(argv[at + 1]) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const files = countedFiles(root);
  const ceiling = readCeiling(root);
  if (argv.includes('--list')) for (const file of files) console.log(file);
  console.log(String(files.length));
  if (files.length > ceiling) {
    console.error(`health names: ${files.length} files carry a removed health name, over the ceiling of ${ceiling} in ${CEILING_FILE}. Take the name out of the file this change added it to (run with --list to see the files).`);
    return 1;
  }
  if (files.length < ceiling) {
    console.error(`health names: ${files.length} files carry a removed health name, under the ceiling of ${ceiling}. Lower ${CEILING_FILE} to ${files.length} in this change, so the count cannot go back up.`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`health names: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  }
}
