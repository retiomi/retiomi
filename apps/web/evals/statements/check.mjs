// Release gate: exits 0 only when a passing statement eval record exists for the current hash, run against a real
// deployment with the reference provider.
// Usage: node apps/web/evals/statements/check.mjs
import { existsSync, readFileSync } from 'node:fs';
import { resultPath, statementsEvalHash } from './hash.mjs';

const REFERENCE_PROVIDER = 'anthropic';
const hash = statementsEvalHash();
const path = resultPath(hash);
if (!existsSync(path)) {
  console.error(`statement evals: no record for ${hash}; the statement instruction, route, reader, synthetic statements or scorer changed since the last run.`);
  console.error('Run: PLANNER_EVAL_KEY=... pnpm eval:statements   (then commit apps/web/evals/results)');
  process.exit(1);
}
const record = JSON.parse(readFileSync(path, 'utf8'));
if (!/^https:\/\//.test(record.url ?? '')) {
  console.error(`statement evals: the record for ${hash} was run against ${record.url}, not a real deployment; run it again against one.`);
  process.exit(1);
}
if (record.provider !== REFERENCE_PROVIDER) {
  console.error(`statement evals: the record for ${hash} is for ${record.provider}; a release needs one for the reference provider, ${REFERENCE_PROVIDER}.`);
  process.exit(1);
}
if (record.passed !== true) {
  const failed = record.cases.filter((c) => !c.pass).map((c) => c.file);
  console.error(`statement evals: the record for ${hash} failed: ${failed.join(', ')}`);
  process.exit(1);
}
console.log(`statement evals: ${record.cases.length} statements read correctly for ${hash} (${record.at}, model ${record.model})`);
