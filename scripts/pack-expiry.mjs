// Pack expiry report (Decision 62): every table already switched off or whose last day falls within the warning window,
// one JSON object per line, for the scheduled job that opens an issue per table. Read-only; never fails on a date.
//
//   node scripts/pack-expiry.mjs [YYYY-MM-DD]        defaults to today
import { readdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../packs/', import.meta.url));
const dist = new URL('../packages/packs/dist/src/', import.meta.url);
if (!existsSync(new URL('node.js', dist))) {
  console.error('pack-expiry: packages/packs is not built; run `pnpm -F @planner/packs build`');
  process.exit(1);
}
const { assemblePack, tablesEndingBefore, EXPIRY_WARNING_DAYS } = await import(new URL('index.js', dist).href);
const { readPackFiles } = await import(new URL('node.js', dist).href);

// The only place the clock is read.
const now = process.argv[2] ?? new Date().toISOString().slice(0, 10);
const horizon = new Date(`${now}T00:00:00Z`);
horizon.setUTCDate(horizon.getUTCDate() + EXPIRY_WARNING_DAYS + 1);
const before = horizon.toISOString().slice(0, 10);

function walk(dir, id, out) {
  if (existsSync(join(dir, 'pack.json')) && id) out.push([id, dir]);
  for (const name of readdirSync(dir)) {
    if (name.startsWith('_') || name.startsWith('.')) continue;
    const sub = join(dir, name);
    if (statSync(sub).isDirectory()) walk(sub, id ? `${id}/${name}` : name, out);
  }
  return out;
}

for (const [id, dir] of walk(root, '', [])) {
  const pack = assemblePack(readPackFiles(dir));
  for (const t of tablesEndingBefore(id, pack, before)) console.log(JSON.stringify({ ...t, expired: t.validUntil < now }));
}
