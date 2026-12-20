import { defineConfig } from 'vitest/config';
// The replay suite alone (`pnpm eval:replay`). See evals/replay/replay.eval.ts.
export default defineConfig({ test: { include: ['evals/replay/**/*.eval.ts'], testTimeout: 60 * 60_000, root: '.' } });
