// Release gate: exits 0 only when a passing advice eval record exists for the current hash.
// Usage: node apps/web/evals/advice/check.mjs
import { existsSync, readFileSync } from 'node:fs';
import { adviceEvalHash, resultPath } from './hash.mjs';

const hash = adviceEvalHash();
const path = resultPath(hash);
if (!existsSync(path)) {
  console.error(`advice evals: no record for ${hash}; the prompt, tools, loop, rules or cases changed since the last run.`);
  console.error('Run: PLANNER_EVAL_KEY=... pnpm eval:advice   (then commit apps/web/evals/results)');
  process.exit(1);
}
const record = JSON.parse(readFileSync(path, 'utf8'));
if (!/^https:\/\//.test(record.url ?? '')) {
  console.error(`advice evals: the record for ${hash} was run against ${record.url}, not a real deployment; run it again against one.`);
  process.exit(1);
}
if (record.passed !== true) {
  const failed = record.cases.filter((c) => !c.pass).map((c) => c.id);
  console.error(`advice evals: the record for ${hash} failed: ${failed.join(', ')}`);
  process.exit(1);
}
console.log(`advice evals: ${record.cases.length} cases passed for ${hash} (${record.at}, models ${record.models.join(', ')})`);
