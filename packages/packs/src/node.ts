// Node loader (CI, pack-check, the proxy at start-up). Separate entry point ("@planner/packs/node") so the browser
// bundle never imports node:fs.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { FILE_NAMES } from './schemas.js';
import { buildPackSet, type LoadOptions, type LoadResult } from './load.js';
import type { PackFiles } from './validate.js';

export { PackLoadError } from './load.js';

/**
 * Read one pack directory into { fileName: raw JSON text }. Reads .json files only, ignores .md, and throws naming
 * the path for any other extension (a pack is data: no scripts, no images, no archives). Subdirectories are ignored.
 */
export function readPackFiles(dir: string): PackFiles {
  const files: PackFiles = {};
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) continue;
    const ext = extname(name);
    if (ext === '.md') continue;
    if (ext !== '.json') throw new Error(`${full}: only .json and .md files are allowed in a pack directory`);
    files[name] = readFileSync(full, 'utf8');
  }
  return files;
}

/**
 * Walk rootDir (the packs/ root) for directories containing pack.json, validate each, assemble the Packs and check
 * the parent chain. A pack's id must equal its directory path relative to rootDir ("us/ca/fremont"). Directories
 * whose name starts with "_" (the template) are skipped. Throws PackLoadError naming every failing file and path.
 */
export function loadPackDir(rootDir: string, options: LoadOptions): LoadResult {
  const sets: { id: string; files: PackFiles }[] = [];
  walk(rootDir, rootDir, sets);
  return buildPackSet(sets, options);
}

function walk(root: string, dir: string, out: { id: string; files: PackFiles }[]): void {
  const entries = readdirSync(dir).sort();
  const hasPackJson = entries.includes(FILE_NAMES.pack);
  const jsonFiles = entries.filter((n) => extname(n) === '.json');
  if (hasPackJson) {
    const id = relative(root, dir).split(sep).join('/');
    if (id === '') throw new Error(`${dir}: pack.json found at the packs root; packs live in <country>/<region>/<city> directories`);
    out.push({ id, files: readPackFiles(dir) });
  } else if (jsonFiles.length > 0) {
    throw new Error(`${join(dir, jsonFiles[0]!)}: pack files found in a directory with no pack.json`);
  } else {
    readPackFiles(dir); // enforces the extension rule on non-pack directories too
  }
  for (const name of entries) {
    if (name.startsWith('_') || name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(root, full, out);
  }
}
