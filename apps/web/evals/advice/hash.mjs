// The eval record's key: a hash of everything that shapes what the assistant says and how it is checked. A release
// needs a passing record for the current hash; changing the prompt, the tools, the loop, the rules or the cases
// means the suite must run again. Plain Node so the release script can call it without a build.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
export const HASHED = [
  'packages/advice/rules/advice-rules.json',
  'apps/web/src/assistant/prompt.ts',
  'apps/web/src/assistant/tools.ts',
  'apps/web/src/assistant/loop.ts',
  // the typed-figure check the loop runs and the eval's pass rule both read (issue 194)
  'apps/web/src/assistant/money.ts',
  'apps/web/evals/advice/pass.ts',
  // what projection.run tells the model about a plan that cannot be judged yet (issue 206)
  'apps/web/src/state/verdict.ts',
  'apps/web/evals/advice/cases.json',
  'apps/web/evals/advice/judge.txt',
];

export function adviceEvalHash() {
  const h = createHash('sha256');
  for (const f of HASHED) h.update(f).update('\0').update(readFileSync(ROOT + f)).update('\0');
  return h.digest('hex').slice(0, 16);
}

export function resultPath(hash = adviceEvalHash()) {
  return fileURLToPath(new URL(`../results/advice-${hash}.json`, import.meta.url));
}
