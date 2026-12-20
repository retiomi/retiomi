// The statement eval record's key: a hash of everything that shapes how a PDF statement is read and how the reading
// is scored (Decision 93). A release needs a passing record for the current hash; changing the proxy's instruction,
// answer shape or route, the page's reader, the synthetic statements, their expected rows or the runner means the
// suite must run again. Plain Node so the release script can call it without a build.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
export const HASHED = [
  'apps/proxy/src/statement-schema.ts',
  'apps/proxy/src/statement.ts',
  'apps/web/src/assistant/statement-files.ts',
  'apps/web/evals/statements/cases.json',
  'apps/web/evals/statements/card-march.pdf',
  'apps/web/evals/statements/checking-quarter.pdf',
  'apps/web/evals/statements/card-new-year.pdf',
  'apps/web/evals/statements/score.ts',
  'apps/web/evals/statements/statements.eval.ts',
];

export function statementsEvalHash() {
  const h = createHash('sha256');
  for (const f of HASHED) h.update(f).update('\0').update(readFileSync(ROOT + f)).update('\0');
  return h.digest('hex').slice(0, 16);
}

export function resultPath(hash = statementsEvalHash()) {
  return fileURLToPath(new URL(`../results/statements-${hash}.json`, import.meta.url));
}
