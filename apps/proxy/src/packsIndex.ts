// The pack index the web app asks for at start-up (GET /packs/index.json): every directory under PACKS_DIR that holds
// a pack.json, as its id (the path relative to PACKS_DIR with "/" separators), discovered once when the server starts.
// Directories whose name starts with "_" (the template) or "." are skipped, as the Node pack loader skips them, so a
// copied template never reaches a browser. Validation of the packs themselves stays with @planner/packs in the browser.
import { readdirSync } from 'node:fs';
import path from 'node:path';

const PACK_META_FILE = 'pack.json';

export function discoverPackIds(packsDir: string): string[] {
  const ids: string[] = [];
  walk(packsDir, packsDir, ids);
  return ids.sort();
}

function walk(root: string, dir: string, out: string[]): void {
  const entries = readdirSync(dir, { withFileTypes: true });
  if (entries.some((e) => e.isFile() && e.name === PACK_META_FILE)) {
    const id = path.relative(root, dir).split(path.sep).join('/');
    if (id !== '') out.push(id);
  }
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('_') || e.name.startsWith('.')) continue;
    walk(root, path.join(dir, e.name), out);
  }
}
