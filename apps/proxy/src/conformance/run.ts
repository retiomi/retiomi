// Runs the conformance suite for every adapter and writes apps/proxy/conformance.json, which the
// server reads at start-up to tell the web app which providers it may offer.
// Usage: node dist/conformance/run.js   (or: pnpm -F @planner/proxy exec tsx src/conformance/run.ts)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_MODELS, PACKAGE_ROOT } from '../config.js';
import { providers } from '../providers/index.js';
import { PROVIDER_NAMES } from '../providers/types.js';
import { runConformance, type FixtureSource } from './suite.js';

export const FIXTURE_DIR = path.join(PACKAGE_ROOT, 'test', 'conformance', 'fixtures');
export const CONFORMANCE_OUTPUT = path.join(PACKAGE_ROOT, 'conformance.json');

export function fileFixtures(dir: string): FixtureSource {
  return {
    load(provider, transcriptId) {
      const file = path.join(dir, provider, `${transcriptId}.json`);
      if (!existsSync(file)) throw new Error(`missing conformance fixture ${file}`);
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as { response?: unknown };
      if (parsed.response === undefined) throw new Error(`fixture ${file} has no "response" field`);
      return parsed.response;
    },
    loadRequest(provider, transcriptId) {
      const file = path.join(dir, provider, `${transcriptId}.json`);
      return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { request?: unknown }).request : undefined;
    },
  };
}

export async function runAll(fixtureDir = FIXTURE_DIR): Promise<Record<string, 'pass' | 'fail'>> {
  const fixtures = fileFixtures(fixtureDir);
  const summary: Record<string, 'pass' | 'fail'> = {};
  for (const name of PROVIDER_NAMES) {
    const result = await runConformance(providers[name], fixtures, DEFAULT_MODELS[name]);
    summary[name] = result.pass ? 'pass' : 'fail';
    for (const t of result.transcripts) {
      process.stdout.write(`${name} ${t.id}: ${t.pass ? 'pass' : 'FAIL'}\n`);
      for (const f of t.failures) process.stdout.write(`  - ${f}\n`);
    }
  }
  return summary;
}

async function main(): Promise<void> {
  const summary = await runAll();
  writeFileSync(CONFORMANCE_OUTPUT, JSON.stringify(summary, null, 2) + '\n');
  process.stdout.write(`wrote ${CONFORMANCE_OUTPUT}\n`);
}

const invokedDirectly = process.argv[1] !== undefined && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname;
if (invokedDirectly) {
  main().catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
