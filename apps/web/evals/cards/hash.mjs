// The cards eval record's key: a hash of everything that shapes what the assistant proposes and how it is scored.
// A release needs a passing record for the current hash; changing the prompt, the tools, the loop, the example
// household, the cases, the scorer or the runner means the suite must run again. Plain Node so the release script
// can call it without a build.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
export const HASHED = [
  'apps/web/src/assistant/prompt.ts',
  'apps/web/src/assistant/tools.ts',
  'apps/web/src/assistant/loop.ts',
  'apps/web/src/example/household.ts',
  'apps/web/evals/cards/cases.json',
  'apps/web/evals/cards/score.ts',
  'apps/web/evals/cards/cards.eval.ts',
  'apps/web/evals/engine.ts',
];

export function cardsEvalHash() {
  const h = createHash('sha256');
  for (const f of HASHED) h.update(f).update('\0').update(readFileSync(ROOT + f)).update('\0');
  return h.digest('hex').slice(0, 16);
}

export function resultPath(hash = cardsEvalHash()) {
  return fileURLToPath(new URL(`../results/cards-${hash}.json`, import.meta.url));
}
