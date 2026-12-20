// Release gate: exits 0 only when a passing cards eval record exists for the current hash.
// Usage: node apps/web/evals/cards/check.mjs
import { existsSync, readFileSync } from 'node:fs';
import { cardsEvalHash, resultPath } from './hash.mjs';

const hash = cardsEvalHash();
const path = resultPath(hash);
if (!existsSync(path)) {
  console.error(`cards evals: no record for ${hash}; the prompt, tools, loop, example household, cases or scorer changed since the last run.`);
  console.error('Run: PLANNER_EVAL_KEY=... pnpm eval:cards   (then commit apps/web/evals/results)');
  process.exit(1);
}
const record = JSON.parse(readFileSync(path, 'utf8'));
if (!/^https:\/\//.test(record.url ?? '')) {
  console.error(`cards evals: the record for ${hash} was run against ${record.url}, not a real deployment; run it again against one.`);
  process.exit(1);
}
if (record.passed !== true) {
  const failed = record.cases.filter((c) => !c.pass).map((c) => c.id);
  console.error(`cards evals: the record for ${hash} failed: ${failed.join(', ')}`);
  process.exit(1);
}
console.log(`cards evals: ${record.cases.length} cases passed for ${hash} (${record.at}, models ${record.models.join(', ')})`);
